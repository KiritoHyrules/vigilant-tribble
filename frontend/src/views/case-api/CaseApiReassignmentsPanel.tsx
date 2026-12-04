import { useEffect, useState } from "react"
import { ArrowLeft, ArrowRight, Check, History, RefreshCw, X } from "lucide-react"
import {
  Alert,
  Badge,
  Button,
  DataTable,
  Dialog,
  EmptyState,
  Heading,
  Panel,
  PanelHeader,
  SelectField,
  TextField,
  TextareaField,
} from "../../components/system"
import {
  decideReassignmentRequest,
  listReassignmentRequests,
  readReassignmentRequest,
  treatReassignmentRequest,
  type CaseScope,
  type ReassignmentFilterStatus,
  type ReassignmentRequestDetail,
  type ReassignmentRequestItem,
} from "../../data/case-api"
import {
  SOURCE_KEY_PATTERN,
  UUID_PATTERN,
  describeApiError,
  formatIso,
  hasStatus,
  requestStatusLabel,
  scopeLabel,
} from "./formatters"

type PageResult = Awaited<ReturnType<typeof listReassignmentRequests>>

export function CaseApiReassignmentsPanel({
  busy,
  onBusyChange,
  onSignedOut,
  onOpenCase,
}: {
  busy: boolean
  onBusyChange: (next: boolean) => void
  onSignedOut: () => void
  onOpenCase: (caseId: string) => Promise<void>
}) {
  const [statusFilter, setStatusFilter] = useState<"all" | ReassignmentFilterStatus>("all")
  const [scopeFilter, setScopeFilter] = useState<"all" | CaseScope>("all")
  const [caseFilter, setCaseFilter] = useState("")
  const [listError, setListError] = useState("")
  const [requestsPage, setRequestsPage] = useState<PageResult | null>(null)

  const [detail, setDetail] = useState<ReassignmentRequestDetail | null>(null)
  const [actionError, setActionError] = useState("")
  const [actionNotice, setActionNotice] = useState("")

  const [newHolderId, setNewHolderId] = useState("")
  const [justification, setJustification] = useState("")
  const [decisionSourceKey, setDecisionSourceKey] = useState("ui-decision")
  const [pendingDecision, setPendingDecision] = useState<"approved" | "rejected" | null>(null)

  const [treatmentNote, setTreatmentNote] = useState("")
  const [newReason, setNewReason] = useState("")
  const [treatmentSourceKey, setTreatmentSourceKey] = useState("ui-treatment")

  async function loadQueue(page: number) {
    if (caseFilter.trim() && !UUID_PATTERN.test(caseFilter.trim())) {
      setListError("El filtro de expediente debe ser un UUID válido.")
      return
    }
    onBusyChange(true)
    setListError("")
    try {
      const result = await listReassignmentRequests({
        page,
        limit: 20,
        ...(statusFilter !== "all" ? { status: statusFilter } : {}),
        ...(scopeFilter !== "all" ? { scope: scopeFilter } : {}),
        ...(caseFilter.trim() ? { caseId: caseFilter.trim() } : {}),
      })
      setRequestsPage(result)
    } catch (reason) {
      if (hasStatus(reason, 401)) {
        onSignedOut()
        return
      }
      setRequestsPage(null)
      setListError(
        describeApiError(reason, "No fue posible consultar las solicitudes de reasignación."),
      )
    } finally {
      onBusyChange(false)
    }
  }

  useEffect(() => {
    void loadQueue(1)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  async function openRequest(id: string) {
    onBusyChange(true)
    setActionError("")
    setActionNotice("")
    try {
      const loaded = await readReassignmentRequest(id)
      setDetail(loaded)
    } catch (reason) {
      if (hasStatus(reason, 401)) {
        onSignedOut()
        return
      }
      setActionError(describeApiError(reason, "No fue posible abrir la solicitud."))
    } finally {
      onBusyChange(false)
    }
  }

  function prepareDecision(outcome: "approved" | "rejected") {
    setActionError("")
    setActionNotice("")
    if (outcome === "approved" && !UUID_PATTERN.test(newHolderId.trim())) {
      setActionError("Ingresa el UUID válido del nuevo titular antes de aprobar.")
      return
    }
    if (!justification.trim()) {
      setActionError("Registra la justificación de la decisión.")
      return
    }
    if (!SOURCE_KEY_PATTERN.test(decisionSourceKey.trim())) {
      setActionError("Ingresa una clave de origen válida.")
      return
    }
    setPendingDecision(outcome)
  }

  async function confirmDecision() {
    if (!detail || !pendingDecision) return
    const outcome = pendingDecision
    setPendingDecision(null)
    onBusyChange(true)
    setActionError("")
    setActionNotice("")
    try {
      const updated = await decideReassignmentRequest(detail.id, {
        outcome,
        ...(outcome === "approved" ? { newHolderId: newHolderId.trim() } : {}),
        justification: justification.trim(),
        sourceKind: "manual_entry",
        sourceKey: decisionSourceKey.trim(),
      })
      setDetail(updated)
      setJustification("")
      setNewHolderId("")
      setActionNotice(
        outcome === "approved"
          ? "Reasignación aprobada y registrada con historial de responsabilidad."
          : "Solicitud rechazada; la responsabilidad vigente se conserva sin cambios.",
      )
    } catch (reason) {
      if (hasStatus(reason, 401)) {
        onSignedOut()
        return
      }
      setActionError(describeApiError(reason, "No fue posible registrar la decisión."))
      if (hasStatus(reason, 409)) {
        try {
          setDetail(await readReassignmentRequest(detail.id))
        } catch {
          // Keep the original conflict error visible if refreshing fails.
        }
      }
    } finally {
      onBusyChange(false)
    }
  }

  async function submitSupersededTreatment() {
    if (!detail) return
    setActionError("")
    setActionNotice("")
    if (!treatmentNote.trim() || !newReason.trim()) {
      setActionError("Completa la nota de tratamiento y el motivo de la nueva solicitud.")
      return
    }
    if (!SOURCE_KEY_PATTERN.test(treatmentSourceKey.trim())) {
      setActionError("Ingresa una clave de origen válida.")
      return
    }
    onBusyChange(true)
    try {
      const result = await treatReassignmentRequest(detail.id, {
        outcome: "superseded",
        treatmentNote: treatmentNote.trim(),
        newReason: newReason.trim(),
        sourceKind: "manual_entry",
        sourceKey: treatmentSourceKey.trim(),
      })
      setTreatmentNote("")
      setNewReason("")
      setActionNotice(
        `Solicitud marcada como sustituida. Se creó la solicitud vinculada ${result.newRequestId ?? ""}.`,
      )
      if (result.newRequestId) {
        setDetail(await readReassignmentRequest(result.newRequestId))
      } else {
        setDetail(await readReassignmentRequest(detail.id))
      }
    } catch (reason) {
      if (hasStatus(reason, 401)) {
        onSignedOut()
        return
      }
      setActionError(
        describeApiError(reason, "No fue posible aplicar el tratamiento de contexto obsoleto."),
      )
    } finally {
      onBusyChange(false)
    }
  }

  if (detail) {
    const status = requestStatusLabel(detail)
    const canDecide =
      detail.decisionOutcome === null &&
      detail.treatmentStatus === null &&
      !detail.requiresTreatment
    const canTreat =
      detail.requiresTreatment &&
      detail.treatmentStatus === null &&
      detail.decisionOutcome === null

    return (
      <>
        <Button
          className="back-button"
          variant="quiet"
          icon={<ArrowLeft size={16} />}
          disabled={busy}
          onClick={() => {
            setDetail(null)
            void loadQueue(requestsPage?.page ?? 1)
          }}
        >
          Volver a solicitudes
        </Button>

        <div className="detail-heading">
          <div>
            <span className="eyebrow">BE-011 · Evaluación de reasignación</span>
            <Heading level={1}>{detail.id}</Heading>
            <p>
              Expediente {detail.caseId} · Ámbito {scopeLabel(detail.scope)}. La
              titularidad cambia únicamente al aprobar sin contexto obsoleto.
            </p>
          </div>
          <Badge tone={status.tone}>{status.label}</Badge>
        </div>

        {actionNotice && (
          <Alert tone="success" title="Resultado registrado">
            {actionNotice}
          </Alert>
        )}
        {actionError && (
          <Alert tone="error" title="No se completó la acción">
            {actionError}
          </Alert>
        )}

        <div className="evaluation-layout">
          <div className="detail-main">
            <Panel className="detail-section">
              <PanelHeader
                eyebrow="Solicitud"
                title="Motivo y contexto esperado"
                action={
                  <Button
                    variant="quiet"
                    icon={<ArrowRight size={15} />}
                    disabled={busy}
                    onClick={() => void onOpenCase(detail.caseId)}
                  >
                    Abrir expediente
                  </Button>
                }
              />
              <div className="detail-section__body">
                <dl className="read-grid">
                  <div>
                    <dt>Solicitante</dt>
                    <dd>{detail.requesterName}</dd>
                  </div>
                  <div>
                    <dt>Responsabilidad esperada</dt>
                    <dd>{detail.expectedResponsibilityId}</dd>
                  </div>
                  <div>
                    <dt>Fecha de solicitud</dt>
                    <dd>{formatIso(detail.requestedAt)}</dd>
                  </div>
                  <div>
                    <dt>Predecesora</dt>
                    <dd>{detail.predecessorId ?? "Ninguna"}</dd>
                  </div>
                  <div className="read-grid__wide">
                    <dt>Motivo presentado</dt>
                    <dd>{detail.reason}</dd>
                  </div>
                </dl>
              </div>
            </Panel>

            <Panel className="detail-section">
              <PanelHeader
                eyebrow="Contexto obsoleto"
                title={`Intentos bloqueados (${detail.staleAttempts.length})`}
              />
              <div className="assignment-list">
                {detail.staleAttempts.length > 0 ? (
                  detail.staleAttempts.map((attempt) => (
                    <div key={attempt.id}>
                      <span className="timeline-marker">
                        <History size={15} />
                      </span>
                      <div>
                        <strong>Esperada: {attempt.expectedResponsibilityId}</strong>
                        <p>
                          Observada: {attempt.observedResponsibilityId ?? "Sin titular vigente"}
                        </p>
                      </div>
                      <time>{formatIso(attempt.attemptedAt)}</time>
                    </div>
                  ))
                ) : (
                  <div className="assignment-empty">
                    <span className="timeline-marker">
                      <History size={15} />
                    </span>
                    <div>
                      <strong>Sin intentos obsoletos</strong>
                      <p>No se han detectado cambios intermedios de titularidad.</p>
                    </div>
                  </div>
                )}
              </div>
            </Panel>
          </div>

          <Panel className="decision-panel">
            <PanelHeader
              eyebrow="Resolución"
              title={
                canDecide
                  ? "Decidir solicitud"
                  : canTreat
                    ? "Tratar contexto obsoleto"
                    : "Estado registrado"
              }
            />
            <div className="form-body">
              {canDecide && (
                <>
                  <TextField
                    label="UUID del nuevo titular (solo para aprobar)"
                    placeholder="00000000-0000-4000-8000-000000000000"
                    value={newHolderId}
                    onChange={(event) => {
                      setNewHolderId(event.target.value)
                      setActionError("")
                    }}
                    disabled={busy}
                  />
                  <TextareaField
                    label="Justificación de la decisión"
                    rows={4}
                    maxLength={2000}
                    value={justification}
                    onChange={(event) => {
                      setJustification(event.target.value)
                      setActionError("")
                    }}
                    disabled={busy}
                  />
                  <TextField
                    label="Clave de origen"
                    value={decisionSourceKey}
                    maxLength={80}
                    onChange={(event) => setDecisionSourceKey(event.target.value)}
                    disabled={busy}
                  />
                  <div className="decision-actions">
                    <Button
                      variant="danger"
                      icon={<X size={16} />}
                      disabled={busy}
                      onClick={() => prepareDecision("rejected")}
                    >
                      Rechazar
                    </Button>
                    <Button
                      icon={<Check size={16} />}
                      disabled={busy}
                      onClick={() => prepareDecision("approved")}
                    >
                      Aprobar
                    </Button>
                  </div>
                </>
              )}

              {canTreat && (
                <>
                  <Alert tone="info" title="Contexto obsoleto detectado">
                    La titularidad vigente cambió después de registrar la solicitud. No se puede decidir ni reintentar directamente; puedes emitir una nueva solicitud vinculada (sustituida).
                  </Alert>
                  <TextareaField
                    label="Nota de tratamiento"
                    rows={3}
                    maxLength={2000}
                    value={treatmentNote}
                    onChange={(event) => {
                      setTreatmentNote(event.target.value)
                      setActionError("")
                    }}
                    disabled={busy}
                  />
                  <TextareaField
                    label="Motivo de la nueva solicitud vinculada"
                    rows={3}
                    maxLength={2000}
                    value={newReason}
                    onChange={(event) => {
                      setNewReason(event.target.value)
                      setActionError("")
                    }}
                    disabled={busy}
                  />
                  <TextField
                    label="Clave de origen"
                    value={treatmentSourceKey}
                    maxLength={80}
                    onChange={(event) => setTreatmentSourceKey(event.target.value)}
                    disabled={busy}
                  />
                  <Button
                    icon={<RefreshCw size={16} />}
                    disabled={busy}
                    onClick={() => void submitSupersededTreatment()}
                  >
                    Registrar tratamiento (sustituida)
                  </Button>
                  <Button
                    variant="restricted"
                    disabled
                    note="El tratamiento como no elegible (sin nueva solicitud) queda deshabilitado (501) hasta registrar reassignment:treat en auditoría."
                  >
                    Marcar no elegible (501)
                  </Button>
                </>
              )}

              {!canDecide && !canTreat && (
                <dl className="compact-details">
                  <div>
                    <dt>Resultado</dt>
                    <dd>{status.label}</dd>
                  </div>
                  {detail.justification && (
                    <div>
                      <dt>Justificación</dt>
                      <dd>{detail.justification}</dd>
                    </div>
                  )}
                  {detail.decidedAt && (
                    <div>
                      <dt>Fecha de decisión</dt>
                      <dd>{formatIso(detail.decidedAt)}</dd>
                    </div>
                  )}
                  {detail.successorResponsibilityId && (
                    <div>
                      <dt>Responsabilidad sucesora</dt>
                      <dd>{detail.successorResponsibilityId}</dd>
                    </div>
                  )}
                </dl>
              )}
            </div>
          </Panel>
        </div>

        <Dialog
          open={Boolean(pendingDecision)}
          onClose={() => setPendingDecision(null)}
          title={`Confirmar ${pendingDecision === "approved" ? "aprobación" : "rechazo"}`}
          footer={
            <>
              <Button variant="secondary" onClick={() => setPendingDecision(null)}>
                Cancelar
              </Button>
              <Button
                variant={pendingDecision === "rejected" ? "danger" : "primary"}
                disabled={busy}
                onClick={() => void confirmDecision()}
              >
                Confirmar {pendingDecision === "approved" ? "aprobación" : "rechazo"}
              </Button>
            </>
          }
        >
          <div className="confirmation-copy">
            <p>
              {pendingDecision === "approved"
                ? `Se aprobará la reasignación hacia el participante ${newHolderId.trim()} en el ámbito ${scopeLabel(detail.scope)}.`
                : "Se rechazará la solicitud y se conservará al titular vigente."}
            </p>
          </div>
        </Dialog>
      </>
    )
  }

  const rows =
    requestsPage?.data.map((item: ReassignmentRequestItem) => {
      const badge = requestStatusLabel(item)
      return [
        <strong key={`${item.id}-id`}>{item.id}</strong>,
        item.caseId,
        scopeLabel(item.scope),
        item.requesterName,
        formatIso(item.requestedAt),
        <Badge key={`${item.id}-status`} tone={badge.tone}>
          {badge.label}
        </Badge>,
        <Button
          key={`${item.id}-open`}
          variant="quiet"
          icon={<ArrowRight size={15} />}
          disabled={busy}
          onClick={() => void openRequest(item.id)}
        >
          Ver solicitud
        </Button>,
      ]
    }) ?? []

  return (
    <>
      <Heading level={1}>Solicitudes de reasignación</Heading>
      <Panel className="worklist-panel">
        <PanelHeader
          eyebrow="BE-011 · Bandeja"
          title="Solicitudes registradas"
          action={
            requestsPage && (
              <span className="result-count">{requestsPage.total} solicitudes</span>
            )
          }
        />
        <div className="filters" role="search">
          <SelectField
            label="Situación"
            value={statusFilter}
            onChange={(event) =>
              setStatusFilter(event.target.value as "all" | ReassignmentFilterStatus)
            }
            options={[
              { value: "all", label: "Todas las situaciones" },
              { value: "pending", label: "Pendiente de evaluación" },
              { value: "requires_treatment", label: "Requiere tratamiento" },
              { value: "approved", label: "Aprobada" },
              { value: "rejected", label: "Rechazada" },
              { value: "superseded", label: "Sustituida" },
              { value: "ineligible", label: "No elegible" },
            ]}
          />
          <SelectField
            label="Ámbito"
            value={scopeFilter}
            onChange={(event) => setScopeFilter(event.target.value as "all" | CaseScope)}
            options={[
              { value: "all", label: "Todos los ámbitos" },
              { value: "analyst", label: "Analista" },
              { value: "vocal", label: "Vocal" },
            ]}
          />
          <TextField
            label="Expediente UUID (opcional)"
            placeholder="Filtrar por UUID"
            value={caseFilter}
            onChange={(event) => setCaseFilter(event.target.value)}
            disabled={busy}
          />
          <Button disabled={busy} onClick={() => void loadQueue(1)}>
            Filtrar solicitudes
          </Button>
        </div>

        {listError && (
          <div className="form-body">
            <Alert tone="error" title="Consulta no disponible">
              {listError}
            </Alert>
          </div>
        )}
        {actionError && (
          <div className="form-body">
            <Alert tone="error" title="Solicitud no disponible">
              {actionError}
            </Alert>
          </div>
        )}

        {requestsPage && rows.length > 0 ? (
          <div className="request-table">
            <DataTable
              columns={[
                "Solicitud",
                "Expediente",
                "Ámbito",
                "Solicitante",
                "Fecha",
                "Situación",
                "Acción",
              ]}
              rows={rows}
            />
            <div className="page-actions">
              {requestsPage.page > 1 && (
                <Button
                  variant="secondary"
                  disabled={busy}
                  onClick={() => void loadQueue(requestsPage.page - 1)}
                >
                  Anterior solicitudes
                </Button>
              )}
              {requestsPage.page * requestsPage.limit < requestsPage.total && (
                <Button
                  variant="secondary"
                  disabled={busy}
                  onClick={() => void loadQueue(requestsPage.page + 1)}
                >
                  Siguiente solicitudes
                </Button>
              )}
            </div>
          </div>
        ) : requestsPage ? (
          <EmptyState
            title="Sin solicitudes visibles"
            description="No se encontraron solicitudes dentro de tu alcance con estos criterios."
          />
        ) : null}
      </Panel>
    </>
  )
}
