import { CaseApiError, type CaseScope, type ClassificationCode, type ReassignmentRequestItem } from "../../data/case-api"

export const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

export const SOURCE_KEY_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,79}$/

export function hasStatus(error: unknown, status: number): boolean {
  return error instanceof CaseApiError && error.status === status
}

export function describeApiError(error: unknown, fallback: string): string {
  if (!(error instanceof CaseApiError)) return fallback
  if (error.status === 400) {
    return error.serverMessage
      ? `Datos no válidos: ${error.serverMessage}`
      : "Revisa los datos ingresados antes de enviar la solicitud."
  }
  if (error.status === 403) {
    return "No tienes atribución habilitada para esta operación."
  }
  if (error.status === 404) {
    return "El recurso no está disponible o está fuera de ámbito."
  }
  if (error.status === 409) {
    return error.serverMessage ?? "Conflicto operativo: el estado actual impide completar la acción."
  }
  if (error.status === 501) {
    return "Tratamiento aún deshabilitado pendiente de registro en auditoría (501)."
  }
  if (error.status === 503) {
    return "La evidencia de auditoría obligatoria no estuvo disponible (503). No se guardaron cambios."
  }
  return fallback
}

export function formatIso(value: string | null | undefined): string {
  if (!value) return "—"
  const parsed = new Date(value)
  if (Number.isNaN(parsed.getTime())) return value
  return parsed.toLocaleString("es-PE", {
    dateStyle: "short",
    timeStyle: "medium",
  })
}

export function scopeLabel(scope: CaseScope): string {
  return scope === "analyst" ? "Analista" : "Vocal"
}

export function classificationLabel(code: ClassificationCode | null | "missing"): string {
  if (code === "ordinary") return "Circuito ordinario"
  if (code === "special_route") return "Ruta especial"
  return "Sin clasificar"
}

export function requestStatusLabel(item: ReassignmentRequestItem): {
  label: string
  tone: "blue" | "green" | "amber" | "neutral"
} {
  if (item.decisionOutcome === "approved") return { label: "Aprobada", tone: "green" }
  if (item.decisionOutcome === "rejected") return { label: "Rechazada", tone: "neutral" }
  if (item.treatmentStatus === "superseded") return { label: "Sustituida", tone: "blue" }
  if (item.treatmentStatus === "ineligible") return { label: "No elegible", tone: "neutral" }
  if (item.requiresTreatment) return { label: "Requiere tratamiento", tone: "amber" }
  return { label: "Pendiente de evaluación", tone: "amber" }
}
