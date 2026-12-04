import { CaseApiError } from "./case-api"

export const operationalModes = ["normal", "degraded", "maintenance", "unknown"] as const
export type OperationalMode = (typeof operationalModes)[number]
export type InterventionOutcome = "no_impact" | "partial" | "unverified"

export type MaintenanceIntervention = {
  id: string
  reason: string
  scope: string
  observedMode: OperationalMode
  status: "open" | "closed"
  openedAt: string
  closedAt: string | null
  outcome: InterventionOutcome | null
}

export type MaintenanceVerification = {
  id: string
  recordedAt: string
  foundationVisible: boolean
  auditVisible: boolean
}

export type MaintenanceRecord = {
  intervention: MaintenanceIntervention
  verifications: MaintenanceVerification[]
}

const base = "/operations/interventions"

async function request(path: string, method: "GET" | "POST" = "GET", body?: unknown): Promise<Response> {
  const result = await fetch(`/api/v1${base}${path}`, {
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

export async function openIntervention(input: {
  reason: string
  scope: string
  observedMode: OperationalMode
}): Promise<MaintenanceIntervention> {
  return (await request("", "POST", input)).json()
}

export async function verifyIntervention(id: string): Promise<MaintenanceVerification> {
  return (await request(`${segment(id)}/verifications`, "POST")).json()
}

export async function closeIntervention(id: string): Promise<MaintenanceIntervention> {
  return (await request(`${segment(id)}/close`, "POST")).json()
}

export async function readIntervention(id: string): Promise<MaintenanceRecord> {
  return (await request(segment(id))).json()
}
