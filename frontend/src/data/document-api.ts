export type DocumentVersionSelection = {
  caseId: string
  projectId: string
  versionId: string
}

type VersionMetadata = {
  id: string
  projectId: string
  authorId: string
  versionNumber: number
  registeredAt: string
  submittedAt: string | null
  editRevision: number
  sha256: string
}

export class DocumentApiError extends Error {
  constructor(readonly status: number) {
    super(`Document API request failed (${status})`)
  }
}

function projectsPath(caseId: string) {
  return `/api/v1/cases/${encodeURIComponent(caseId)}/document-projects`
}

function versionPath({
  caseId,
  projectId,
  versionId,
}: DocumentVersionSelection) {
  return `${projectsPath(caseId)}/${encodeURIComponent(projectId)}/versions/${encodeURIComponent(versionId)}`
}

const uuid = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i

async function request(path: string, status: number, init: RequestInit) {
  const response = await fetch(path, {
    ...init,
    credentials: "same-origin",
    cache: "no-store",
    redirect: "error",
    headers: {
      Accept: "application/json",
      ...(init.method ? { "X-TRASU-CSRF": "1" } : {}),
    },
  })
  if (!response.ok) throw new DocumentApiError(response.status)
  if (
    response.status !== status ||
    !response.headers.get("Content-Type")?.startsWith("application/json")
  ) {
    throw new DocumentApiError(502)
  }
  let data: unknown
  try {
    data = await response.json()
  } catch {
    throw new DocumentApiError(502)
  }
  if (!data || typeof data !== "object") throw new DocumentApiError(502)
  const version = data as Partial<VersionMetadata> & { pdfBase64?: unknown }
  if (
    typeof version.id !== "string" ||
    !uuid.test(version.id) ||
    typeof version.projectId !== "string" ||
    !uuid.test(version.projectId) ||
    typeof version.authorId !== "string" ||
    !uuid.test(version.authorId) ||
    typeof version.versionNumber !== "number" ||
    !Number.isSafeInteger(version.versionNumber) ||
    version.versionNumber < 1 ||
    typeof version.editRevision !== "number" ||
    !Number.isSafeInteger(version.editRevision) ||
    version.editRevision < 0 ||
    typeof version.sha256 !== "string" ||
    !/^[0-9a-f]{64}$/.test(version.sha256) ||
    typeof version.registeredAt !== "string" ||
    !Number.isFinite(Date.parse(version.registeredAt)) ||
    (version.submittedAt !== null &&
      (typeof version.submittedAt !== "string" ||
        !Number.isFinite(Date.parse(version.submittedAt))))
  )
    throw new DocumentApiError(502)
  return version as VersionMetadata & { pdfBase64?: unknown }
}

function assertExact(
  version: VersionMetadata,
  selection: DocumentVersionSelection,
) {
  if (
    version.id.toLowerCase() !== selection.versionId.toLowerCase() ||
    version.projectId.toLowerCase() !== selection.projectId.toLowerCase()
  ) {
    throw new DocumentApiError(502)
  }
}

export async function readDocumentVersion(
  selection: DocumentVersionSelection,
  signal?: AbortSignal,
) {
  const version = await request(versionPath(selection), 200, { signal })
  assertExact(version, selection)
  if (
    typeof version.pdfBase64 !== "string" ||
    !version.pdfBase64.startsWith("JVBERi0") ||
    version.pdfBase64.length > 13_981_016
  ) {
    throw new DocumentApiError(502)
  }
  let binary: string
  try {
    binary = atob(version.pdfBase64)
  } catch {
    throw new DocumentApiError(502)
  }
  if (binary.length > 10_485_760) throw new DocumentApiError(502)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < bytes.length; i++) bytes[i] = binary.charCodeAt(i)
  return { ...version, pdf: new Blob([bytes], { type: "application/pdf" }) }
}

export async function createDocumentProject(caseId: string, pdf: File) {
  const body = new FormData()
  body.set("pdf", pdf)
  const version = await request(projectsPath(caseId), 201, {
    method: "POST",
    body,
  })
  if (
    version.versionNumber !== 1 ||
    version.editRevision !== 0 ||
    version.submittedAt !== null
  )
    throw new DocumentApiError(502)
  return version
}

export async function editDocumentVersion(
  selection: DocumentVersionSelection,
  expectedRevision: number,
  pdf: File,
) {
  const body = new FormData()
  body.set("pdf", pdf)
  body.set("expectedRevision", String(expectedRevision))
  const version = await request(`${versionPath(selection)}/content`, 200, {
    method: "PUT",
    body,
  })
  assertExact(version, selection)
  if (
    version.editRevision !== expectedRevision + 1 ||
    version.submittedAt !== null
  )
    throw new DocumentApiError(502)
  return version
}
