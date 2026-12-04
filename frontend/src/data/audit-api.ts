import { CaseApiError } from "./case-api"

export type AuditKind = "success" | "failure" | "denied" | "read" | "correction"

export type AuditEvidence = {
  id: string
  correlationId: string
  actorId: string | null
  emitterCode: string
  action: string
  resourceType: string
  resourceId: string | null
  caseId: string | null
  scopeKey: string | null
  kind: AuditKind
  resultCode: string
  occurredAt: string
  recordedAt: string
  beforeData: Record<string, unknown> | null
  afterData: Record<string, unknown> | null
  correctsId: string | null
}

// Exact read only: the API offers no listing until the visibility matrix is ratified.
export async function readAuditEvent(id: string): Promise<AuditEvidence> {
  const result = await fetch(`/api/v1/audit/events/${encodeURIComponent(id)}`, {
    credentials: "same-origin",
    cache: "no-store",
    redirect: "error",
    headers: { Accept: "application/json" },
  })
  if (!result.ok) throw new CaseApiError(result.status)
  return result.json()
}
