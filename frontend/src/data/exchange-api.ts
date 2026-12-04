import { CaseApiError } from "./case-api"

export type ExchangeStatus = "registered" | "pending" | "confirmed" | "failed" | "unknown" | "retry_authorized" | "escalated"
export type AttemptOutcome = "pending" | "confirmed" | "timeout" | "error"
export type TreatmentDecision = "retry_authorized" | "escalated"

export type ExchangeAttempt = {
  id: string
  number: number
  startedAt: string
  outcome: AttemptOutcome
  completedAt: string | null
  confirmationReference: string | null
  failureClassification: string | null
}

export type ExchangeTreatment = {
  id: string
  attemptId: string
  decision: TreatmentDecision
  note: string
  decidedAt: string
}

export type Exchange = {
  id: string
  caseId: string
  subjectKind: "document_version"
  subjectId: string
  targetCode: string
  idempotencyKey: string
  registeredAt: string
  status: ExchangeStatus
  attempts: ExchangeAttempt[]
  treatments: ExchangeTreatment[]
}

export type Derivation = {
  id: string
  caseId: string
  destination: string
  reason: string
  registeredAt: string
}

async function request(path: string, method: "GET" | "POST" = "GET", body?: unknown): Promise<Response> {
  const result = await fetch(`/api/v1${path}`, {
    method,
    credentials: "same-origin",
    cache: "no-store",
    redirect: "error",
    headers: {
      Accept: "application/json",
      ...(method === "POST" ? { "X-TRASU-CSRF": "1" } : {}),
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  if (!result.ok) throw new CaseApiError(result.status)
  return result
}

const segment = (id: string) => `/${encodeURIComponent(id)}`

/** The same key with the same data returns the existing exchange instead of a duplicate. */
export async function registerExchange(input: {
  caseId: string
  subjectId: string
  targetCode: string
  idempotencyKey: string
}): Promise<Exchange> {
  return (await request("/exchanges", "POST", { ...input, subjectKind: "document_version" })).json()
}

export async function dispatchExchange(id: string): Promise<ExchangeAttempt> {
  return (await request(`/exchanges${segment(id)}/attempts`, "POST")).json()
}

export async function treatAttempt(id: string, attemptId: string, input: { decision: TreatmentDecision; note: string }): Promise<ExchangeTreatment> {
  return (await request(`/exchanges${segment(id)}/attempts${segment(attemptId)}/treatments`, "POST", input)).json()
}

export async function readExchange(id: string): Promise<Exchange> {
  return (await request(`/exchanges${segment(id)}`)).json()
}

export async function registerDerivation(input: { caseId: string; destination: string; reason: string }): Promise<Derivation> {
  return (await request("/exchange-derivations", "POST", input)).json()
}
