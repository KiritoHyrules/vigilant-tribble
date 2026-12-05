export type CaseReadItem = {
  id: string
  classificationCode: "ordinary" | "special_route" | null
  operationalSummary: string | null
  updatedAt: string
  primaryReference?: { originalReference: string }
  currentHolders: { displayName: string; scope: "analyst" | "vocal" }[]
}

export type CaseReadDetail = CaseReadItem & {
  references: { id: string; originalReference: string }[]
  responsibilityHistory: { id: string; holderName: string; startedAt: string }[]
  incidences: { id: string; summary: string }[]
  institutionalDocuments: { id: string; externalReference: string }[]
}

type CasePage = { data: CaseReadItem[]; total: number; page: number; limit: number }

export class CaseApiError extends Error {
  constructor(readonly status: number) {
    super(`Case API request failed (${status})`)
  }
}

async function request(path: string, options: RequestInit = {}): Promise<Response> {
  const result = await fetch(`/api/v1${path}`, {
    ...options,
    credentials: "same-origin",
    cache: "no-store",
    redirect: "error",
    headers: {
      Accept: "application/json",
      ...(options.method === "POST" ? { "X-TRASU-CSRF": "1" } : {}),
      ...options.headers,
    },
  })
  if (!result.ok) throw new CaseApiError(result.status)
  return result
}

export async function loginCaseSession(login: string, password: string) {
  await request("/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ login, password }),
  })
  return getCaseSession()
}

export async function getCaseSession(signal?: AbortSignal) {
  const result = await request("/auth/session", { signal })
  const actor = (await result.json()) as { id?: string; roles?: string[] }
  if (typeof actor.id !== "string" || !Array.isArray(actor.roles)) {
    throw new CaseApiError(502)
  }
  return { id: actor.id, roles: actor.roles }
}

export async function logoutCaseSession() {
  await request("/auth/logout", { method: "POST" })
}

export async function findCases(reference: string, page: number): Promise<CasePage> {
  const params = new URLSearchParams({ page: String(page), limit: "25" })
  if (reference) params.set("reference", reference)
  return (await request(`/cases?${params}`)).json()
}

export async function readCase(id: string): Promise<CaseReadDetail> {
  return (await request(`/cases/${encodeURIComponent(id)}`)).json()
}
