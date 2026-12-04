export type CaseScope = "analyst" | "vocal"
export type ClassificationCode = "ordinary" | "special_route"
export type SourceKind = "manual_entry" | "test_fixture"

export type CaseReadiness = {
  classificationStatus: ClassificationCode | "missing"
  missingScopes: CaseScope[]
  ordinaryAnalysisReady: boolean
}

export type CaseHolder = {
  participantId?: string
  displayName: string
  scope: CaseScope
  startedAt?: string
}

export type CaseReferenceItem = {
  id: string
  spaceCode?: string
  originalReference: string
  isPrimary?: boolean
  confirmedAt?: string
}

export type CaseResponsibilityHistoryItem = {
  id: string
  scope?: CaseScope
  holderId?: string
  holderName: string
  startedAt: string
  endedAt?: string | null
}

export type CaseIncidenceItem = {
  id: string
  incidenceKind?: string
  summary: string
  status?: "open" | "resolved"
  recordedAt?: string
  resolvedAt?: string | null
  resolutionNote?: string | null
}

export type CaseInstitutionalDocItem = {
  id: string
  spaceCode?: string
  externalReference: string
  documentKind?: string
  summary?: string | null
  receivedAt?: string
}

export type CaseReadItem = {
  id: string
  classificationCode: ClassificationCode | null
  operationalSummary: string | null
  incorporatedAt?: string
  updatedAt: string
  primaryReference?: {
    id?: string
    spaceCode?: string
    originalReference: string
    isPrimary?: boolean
    confirmedAt?: string
  }
  currentHolders: CaseHolder[]
  readiness?: CaseReadiness
}

export type CaseReadDetail = CaseReadItem & {
  references: CaseReferenceItem[]
  responsibilityHistory: CaseResponsibilityHistoryItem[]
  incidences: CaseIncidenceItem[]
  institutionalDocuments: CaseInstitutionalDocItem[]
}

export type CaseSearchFilters = {
  spaceCode?: string
  holderId?: string
  unassigned?: boolean
  classificationCode?: ClassificationCode | "unclassified"
}

export type IncorporateInstitutionalDocInput = {
  externalReference: string
  documentKind: string
  summary?: string
}

export type IncorporateCaseInput = {
  spaceCode: string
  originalReference: string
  classificationCode?: ClassificationCode
  operationalSummary?: string
  concordanceKey?: string
  sourceKind: SourceKind
  sourceKey: string
  institutionalDocuments?: IncorporateInstitutionalDocInput[]
}

export type IncorporateCaseResult = {
  outcome: "confirmed" | "unresolved"
  intakeId: string
  caseId?: string
  referenceId?: string
  incidenceId?: string
  reason?: string
}

export type IntakeStatus = "confirmed" | "duplicate" | "collision" | "unresolved"

export type IntakeListItem = {
  id: string
  status: IntakeStatus
  spaceCode: string
  originalReference: string
  detail: string | null
  caseId: string | null
  receivedAt: string
}

export type AssignInitialInput = {
  holderId: string
  scope: CaseScope
  sourceKind: SourceKind
  sourceKey: string
}

export type AssignInitialResult = {
  responsibilityId: string
  caseId: string
  scope: CaseScope
  holderId: string
  startedAt: string
}

export type RequestReassignmentInput = {
  scope: CaseScope
  reason: string
  sourceKind: SourceKind
  sourceKey: string
}

export type StaleAttempt = {
  id: string
  expectedResponsibilityId: string
  observedResponsibilityId: string | null
  attemptedById: string
  attemptedAt: string
}

export type ReassignmentRequestItem = {
  id: string
  caseId: string
  scope: CaseScope
  expectedResponsibilityId: string
  requesterId: string
  requesterName: string
  reason: string
  requestedAt: string
  requiresTreatment: boolean
  treatmentStatus: "superseded" | "ineligible" | null
  predecessorId: string | null
  decisionOutcome: "approved" | "rejected" | null
  decidedById: string | null
  decidedAt: string | null
  justification: string | null
  successorResponsibilityId: string | null
}

export type ReassignmentRequestDetail = ReassignmentRequestItem & {
  staleAttempts: StaleAttempt[]
}

export type ReassignmentFilterStatus =
  | "pending"
  | "requires_treatment"
  | "approved"
  | "rejected"
  | "superseded"
  | "ineligible"

export type ReassignmentListQuery = {
  page?: number
  limit?: number
  status?: ReassignmentFilterStatus
  caseId?: string
  scope?: CaseScope
}

export type DecideReassignmentInput = {
  outcome: "approved" | "rejected"
  newHolderId?: string
  justification: string
  sourceKind: SourceKind
  sourceKey: string
}

export type TreatReassignmentInput = {
  outcome: "superseded" | "ineligible"
  treatmentNote: string
  newReason?: string
  sourceKind: SourceKind
  sourceKey: string
}

export type TreatReassignmentResult = {
  treatedRequestId: string
  treatmentStatus: "superseded" | "ineligible"
  newRequestId?: string
}

type CasePage = { data: CaseReadItem[]; total: number; page: number; limit: number }
type IntakePage = { data: IntakeListItem[]; total: number; page: number; limit: number }
type ReassignmentPage = { data: ReassignmentRequestItem[]; total: number; page: number; limit: number }

export class CaseApiError extends Error {
  constructor(
    readonly status: number,
    readonly serverMessage?: string,
  ) {
    super(`Case API request failed (${status})`)
  }
}

async function readErrorMessage(response: Response): Promise<string | undefined> {
  try {
    const body = (await response.json()) as { message?: unknown }
    if (typeof body.message === "string" && body.message.trim()) {
      return body.message
    }
    if (Array.isArray(body.message)) {
      const joined = body.message
        .filter((item): item is string => typeof item === "string" && item.trim().length > 0)
        .join("; ")
      if (joined) return joined
    }
  } catch {
    return undefined
  }
  return undefined
}

function isMutating(method: string | undefined): boolean {
  return Boolean(method && !["GET", "HEAD", "OPTIONS"].includes(method.toUpperCase()))
}

async function request(path: string, options: RequestInit = {}): Promise<Response> {
  const result = await fetch(`/api/v1${path}`, {
    ...options,
    credentials: "same-origin",
    cache: "no-store",
    redirect: "error",
    headers: {
      Accept: "application/json",
      ...(isMutating(options.method) ? { "X-TRASU-CSRF": "1" } : {}),
      ...options.headers,
    },
  })
  if (!result.ok) {
    throw new CaseApiError(result.status, await readErrorMessage(result))
  }
  return result
}

async function postJson<T>(path: string, body: unknown): Promise<T> {
  const response = await request(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  })
  return response.json() as Promise<T>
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

export async function findCases(
  reference: string,
  page: number,
  filters?: CaseSearchFilters,
): Promise<CasePage> {
  const params = new URLSearchParams({ page: String(page), limit: "25" })
  if (reference) params.set("reference", reference)
  if (filters?.spaceCode) params.set("spaceCode", filters.spaceCode)
  if (filters?.holderId) params.set("holderId", filters.holderId)
  if (filters?.unassigned !== undefined) params.set("unassigned", String(filters.unassigned))
  if (filters?.classificationCode) params.set("classificationCode", filters.classificationCode)
  return (await request(`/cases?${params}`)).json()
}

export async function readCase(id: string): Promise<CaseReadDetail> {
  return (await request(`/cases/${encodeURIComponent(id)}`)).json()
}

export function incorporateCase(payload: IncorporateCaseInput): Promise<IncorporateCaseResult> {
  return postJson<IncorporateCaseResult>("/cases/incorporate", payload)
}

export async function listCaseIntake(
  page = 1,
  status?: IntakeStatus,
): Promise<IntakePage> {
  const params = new URLSearchParams({ page: String(page), limit: "20" })
  if (status) params.set("status", status)
  return (await request(`/cases/intake?${params}`)).json()
}

export function assignInitialHolder(
  caseId: string,
  payload: AssignInitialInput,
): Promise<AssignInitialResult> {
  return postJson<AssignInitialResult>(
    `/cases/${encodeURIComponent(caseId)}/assignments`,
    payload,
  )
}

export function requestCaseReassignment(
  caseId: string,
  payload: RequestReassignmentInput,
): Promise<ReassignmentRequestItem> {
  return postJson<ReassignmentRequestItem>(
    `/cases/${encodeURIComponent(caseId)}/reassignment-requests`,
    payload,
  )
}

export async function listReassignmentRequests(
  query: ReassignmentListQuery = {},
): Promise<ReassignmentPage> {
  const params = new URLSearchParams({
    page: String(query.page ?? 1),
    limit: String(query.limit ?? 20),
  })
  if (query.status) params.set("status", query.status)
  if (query.caseId) params.set("caseId", query.caseId)
  if (query.scope) params.set("scope", query.scope)
  return (await request(`/reassignment-requests?${params}`)).json()
}

export async function readReassignmentRequest(
  requestId: string,
): Promise<ReassignmentRequestDetail> {
  return (await request(`/reassignment-requests/${encodeURIComponent(requestId)}`)).json()
}

export function decideReassignmentRequest(
  requestId: string,
  payload: DecideReassignmentInput,
): Promise<ReassignmentRequestDetail> {
  return postJson<ReassignmentRequestDetail>(
    `/reassignment-requests/${encodeURIComponent(requestId)}/decision`,
    payload,
  )
}

export function treatReassignmentRequest(
  requestId: string,
  payload: TreatReassignmentInput,
): Promise<TreatReassignmentResult> {
  return postJson<TreatReassignmentResult>(
    `/reassignment-requests/${encodeURIComponent(requestId)}/treatment`,
    payload,
  )
}
