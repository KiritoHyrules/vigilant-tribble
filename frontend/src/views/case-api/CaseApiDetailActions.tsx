import { useState } from "react"
import { RefreshCw, Send, UserPlus } from "lucide-react"
import {
  Alert,
  Button,
  Dialog,
  Panel,
  PanelHeader,
  SelectField,
  TextField,
  TextareaField,
} from "../../components/system"
import {
  assignInitialHolder,
  requestCaseReassignment,
  type CaseReadDetail,
  type CaseScope,
} from "../../data/case-api"
import {
  SOURCE_KEY_PATTERN,
  UUID_PATTERN,
  describeApiError,
  hasStatus,
  scopeLabel,
} from "./formatters"

type ActionMode = "none" | "assign" | "request"

export function CaseApiDetailActions({
  detail,
  busy,
  onBusyChange,
  onSignedOut,
  onCaseUpdated,
}: {
  detail: CaseReadDetail
  busy: boolean
  onBusyChange: (next: boolean) => void
  onSignedOut: () => void
  onCaseUpdated: () => Promise<void>
}) {
  const [mode, setMode] = useState<ActionMode>("none")
  const [scope, setScope] = useState<CaseScope>("analyst")
  const [holderId, setHolderId] = useState("")
  const [reason, setReason] = useState("")
  const [sourceKey, setSourceKey] = useState("ui-manual")
  const [formError, setFormError] = useState("")
  const [statusMessage, setStatusMessage] = useState("")
  const [confirmAssignOpen, setConfirmAssignOpen] = useState(false)

  const currentScopeHolder = detail.currentHolders.find((holder) => holder.scope === scope)

  function openMode(next: ActionMode) {
    setFormError("")
    setStatusMessage("")
    setConfirmAssignOpen(false)
    setMode((current) => (current === next ? "none" : next))
  }

  function validateAssign(): boolean {
    if (!UUID_PATTERN.test(holderId.trim())) {
      setFormError("Ingresa un UUID válido para el participante titular.")
      return false
    }
    if (!SOURCE_KEY_PATTERN.test(sourceKey.trim())) {
      setFormError("Ingresa una clave de origen válida (letras, números, punto, guion).")
      return false
    }
    setFormError("")
    return true
  }

  async function submitAssign() {
    setConfirmAssignOpen(false)
    onBusyChange(true)
    setFormError("")
    setStatusMessage("")
    try {
      const res = await assignInitialHolder(detail.id, {
        holderId: holderId.trim(),
        scope,
        sourceKind: "manual_entry",
        sourceKey: sourceKey.trim(),
      })
      setHolderId("")
      setMode("none")
      await onCaseUpdated()
      setStatusMessage(
        `Asignación inicial registrada en ámbito ${scopeLabel(res.scope)} (${res.responsibilityId}).`,
      )
    } catch (error) {
      if (hasStatus(error, 401)) {
        onSignedOut()
        return
      }
      setFormError(
        describeApiError(error, "No fue posible registrar la asignación inicial."),
      )
    } finally {
      onBusyChange(false)
    }
  }

  async function submitReassignmentRequest() {
    if (!reason.trim()) {
      setFormError("Describe el motivo operativo de la solicitud.")
      return
    }
    if (!SOURCE_KEY_PATTERN.test(sourceKey.trim())) {
      setFormError("Ingresa una clave de origen válida.")
      return
    }
    onBusyChange(true)
    setFormError("")
    setStatusMessage("")
    try {
      const created = await requestCaseReassignment(detail.id, {
        scope,
        reason: reason.trim(),
        sourceKind: "manual_entry",
        sourceKey: sourceKey.trim(),
      })
      setReason("")
      setMode("none")
      setStatusMessage(
        `Solicitud ${created.id} registrada en ámbito ${scopeLabel(created.scope)}. La responsabilidad vigente no cambia hasta la decisión.`,
      )
    } catch (error) {
      if (hasStatus(error, 401)) {
        onSignedOut()
        return
      }
      setFormError(
        describeApiError(error, "No fue posible registrar la solicitud de reasignación."),
      )
    } finally {
      onBusyChange(false)
    }
  }

  return (
    <Panel className="detail-section">
      <PanelHeader
        eyebrow="Operaciones de responsabilidad"
        title="Gestión de asignación y reasignación"
        description="Cada acción se valida en el servidor según atribución vigente, sin modificar titularidad hasta su confirmación."
        action={
          <div className="page-actions">
            <Button
              variant={mode === "assign" ? "primary" : "secondary"}
              icon={<UserPlus size={16} />}
              disabled={busy}
              onClick={() => openMode("assign")}
            >
              Asignar responsable inicial
            </Button>
            <Button
              variant={mode === "request" ? "primary" : "secondary"}
              icon={<RefreshCw size={16} />}
              disabled={busy}
              onClick={() => openMode("request")}
            >
              Solicitar reasignación
            </Button>
          </div>
        }
      />

      {statusMessage && (
        <div className="form-body">
          <Alert tone="success" title="Operación registrada">
            {statusMessage}
          </Alert>
        </div>
      )}

      {mode === "assign" && (
        <div className="form-body">
          <SelectField
            label="Ámbito a asignar"
            value={scope}
            onChange={(event) => {
              setScope(event.target.value as CaseScope)
              setFormError("")
            }}
            options={[
              { value: "analyst", label: "Analista" },
              { value: "vocal", label: "Vocal" },
            ]}
          />
          {currentScopeHolder && (
            <Alert tone="info" title="Ámbito ya ocupado">
              El ámbito {scopeLabel(scope)} ya tiene titular vigente ({currentScopeHolder.displayName}). El servidor rechazará una segunda asignación inicial.
            </Alert>
          )}
          <TextField
            label="UUID del participante titular"
            placeholder="00000000-0000-4000-8000-000000000000"
            value={holderId}
            onChange={(event) => {
              setHolderId(event.target.value)
              setFormError("")
            }}
            disabled={busy}
          />
          <TextField
            label="Clave de origen operativo"
            value={sourceKey}
            maxLength={80}
            onChange={(event) => {
              setSourceKey(event.target.value)
              setFormError("")
            }}
            disabled={busy}
          />
          {formError && (
            <Alert tone="error" title="No se completó la asignación">
              {formError}
            </Alert>
          )}
          <div className="form-footer">
            <Button variant="secondary" disabled={busy} onClick={() => setMode("none")}>
              Cancelar
            </Button>
            <Button
              disabled={busy}
              onClick={() => {
                if (validateAssign()) setConfirmAssignOpen(true)
              }}
            >
              Revisar asignación
            </Button>
          </div>
        </div>
      )}

      {mode === "request" && (
        <div className="form-body">
          <SelectField
            label="Ámbito de la solicitud"
            value={scope}
            onChange={(event) => {
              setScope(event.target.value as CaseScope)
              setFormError("")
            }}
            options={[
              { value: "analyst", label: "Analista" },
              { value: "vocal", label: "Vocal" },
            ]}
          />
          <TextareaField
            label="Motivo de reasignación"
            rows={4}
            maxLength={2000}
            placeholder="Describe el sustento operativo de la solicitud"
            value={reason}
            onChange={(event) => {
              setReason(event.target.value)
              setFormError("")
            }}
            disabled={busy}
          />
          <TextField
            label="Clave de origen operativo"
            value={sourceKey}
            maxLength={80}
            onChange={(event) => {
              setSourceKey(event.target.value)
              setFormError("")
            }}
            disabled={busy}
          />
          {formError && (
            <Alert tone="error" title="No se registró la solicitud">
              {formError}
            </Alert>
          )}
          <div className="form-footer">
            <Button variant="secondary" disabled={busy} onClick={() => setMode("none")}>
              Cancelar
            </Button>
            <Button
              icon={<Send size={16} />}
              disabled={busy}
              onClick={() => void submitReassignmentRequest()}
            >
              Enviar solicitud
            </Button>
          </div>
        </div>
      )}

      <Dialog
        open={confirmAssignOpen}
        onClose={() => setConfirmAssignOpen(false)}
        title="Confirmar asignación inicial"
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirmAssignOpen(false)}>
              Volver
            </Button>
            <Button
              icon={<UserPlus size={16} />}
              disabled={busy}
              onClick={() => void submitAssign()}
            >
              Confirmar asignación
            </Button>
          </>
        }
      >
        <div className="confirmation-copy">
          <p>
            Se solicitará al servidor registrar la asignación inicial en el ámbito{" "}
            <strong>{scopeLabel(scope)}</strong> para el participante{" "}
            <strong>{holderId.trim()}</strong>.
          </p>
        </div>
      </Dialog>
    </Panel>
  )
}
