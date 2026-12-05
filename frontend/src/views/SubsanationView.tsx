import { ArrowLeft, FilePlus2, Link2, Upload } from "lucide-react"
import { useMemo, useState } from "react"
import type { DocumentVersion, ExpedientDocument } from "../data/documents"
import type { ExactDocumentVersion } from "../data/document-api"
import {
  Alert,
  Badge,
  Breadcrumbs,
  Button,
  Dialog,
  Heading,
  Panel,
  PanelHeader,
  SelectField,
  TextareaField,
} from "../components/system"
import {
  DocumentVersionApiPanel,
  type SubmittedDocumentVersionProps,
} from "./DocumentVersionApiPanel"
import { PdfField, useCandidateSubmission } from "./DocumentCandidateForm"

export type ObservationAttention = {
  observationId: string
  status: string
  note: string
}

type DemoSubsanationProps = {
  document: ExpedientDocument
  version: DocumentVersion
  onCancel: () => void
  onConfirm: (fileName: string, attention: ObservationAttention[]) => void
}

type AttentionDraft = {
  observationId: string
  status: "full" | "partial"
  foundation: string
}

export type SubsanationDraft = {
  sourceVersion: ExactDocumentVersion
  pdf: File
  attention: AttentionDraft[]
}

type SubsanationCandidate = {
  /** Referencias proporcionadas para la versión de origen exacta. */
  observations: readonly { id: string; text: string }[]
  /** Entrega un borrador; no registra una sucesora ni acredita los cambios. */
  onPrepare?: (draft: SubsanationDraft) => Promise<void>
}

export type SubsanationApiProps = SubmittedDocumentVersionProps & {
  subsanationCandidate?: SubsanationCandidate
}

export function SubsanationView(
  props: DemoSubsanationProps | SubsanationApiProps,
) {
  if ("apiSelection" in props) {
    const { subsanationCandidate } = props
    return (
      <DocumentVersionApiPanel
        {...props}
        workflow={{
          activity: "subsanation",
          sha256: props.sha256,
          editRevision: props.editRevision,
          renderCandidate: subsanationCandidate && ((sourceVersion) => (
            <SubsanationCandidateForm
              key={JSON.stringify([sourceVersion, subsanationCandidate.observations.map(({ id }) => id)])}
              sourceVersion={sourceVersion}
              {...subsanationCandidate}
            />
          )),
        }}
      />
    )
  }
  return (
    <DemoSubsanationView
      key={`${props.document.id}/${props.version.id}`}
      {...props}
    />
  )
}

type AttentionField = Omit<AttentionDraft, "observationId" | "status"> & {
  status: AttentionDraft["status"] | ""
}

function SubsanationCandidateForm({
  sourceVersion,
  observations,
  onPrepare,
}: SubsanationCandidate & { sourceVersion: ExactDocumentVersion }) {
  const [pdf, setPdf] = useState<File | null>(null)
  const [attention, setAttention] = useState<Record<string, AttentionField>>(() =>
    Object.fromEntries(observations.map(({ id }) => [id, { status: "", foundation: "" }])),
  )
  const [fieldError, setFieldError] = useState<string>()
  const { status, error, run } = useCandidateSubmission()
  const partialCount = observations.filter(({ id }) => attention[id].status === "partial").length

  function update(id: string, patch: Partial<AttentionField>) {
    setFieldError(undefined)
    setAttention((current) => ({ ...current, [id]: { ...current[id], ...patch } }))
  }

  return (
    <form
      className="form-layout subsanation-layout"
      aria-busy={status === "pending"}
      onSubmit={(event) => {
        event.preventDefault()
        if (!onPrepare || !pdf) return
        const selected = observations.flatMap<AttentionDraft>(({ id }) => {
          const { status, foundation } = attention[id]
          return status ? [{ observationId: id, status, foundation: foundation.trim() }] : []
        })
        if (!selected.length || selected.some(({ foundation }) => !foundation)) {
          setFieldError("Selecciona al menos una observación y fundamenta cada atención declarada.")
          return
        }
        void run(() => onPrepare({ sourceVersion, pdf, attention: selected }))
      }}
    >
      <Panel className="form-panel">
        <PanelHeader eyebrow={sourceVersion.versionId} title="Atención de observaciones" />
        <fieldset aria-label="Atención de observaciones" className="attention-list min-w-0" disabled={status !== "idle"}>
          {observations.length === 0 && <p>No hay observaciones referenciadas para esta versión.</p>}
          {observations.map(({ id, text }) => (
            <div key={id}>
              <div className="attention-heading">
                <Badge tone="amber">{id}</Badge>
                <p>{text}</p>
              </div>
              <SelectField
                label={`Tipo de atención · ${id}`}
                value={attention[id].status}
                options={[
                  { value: "", label: "Sin atención declarada" },
                  { value: "full", label: "Atención total declarada" },
                  { value: "partial", label: "Atención parcial" },
                ]}
                onChange={({ target: { value } }) => update(id, {
                  status: value === "full" || value === "partial" ? value : "",
                })}
              />
              {attention[id].status && (
                <TextareaField
                  label={`Fundamentación · ${id}`}
                  value={attention[id].foundation}
                  onChange={(event) => update(id, { foundation: event.target.value })}
                  placeholder={attention[id].status === "partial"
                    ? "Describe qué se atendió y qué queda pendiente"
                    : "Describe la atención declarada"}
                  rows={3}
                />
              )}
            </div>
          ))}
        </fieldset>
      </Panel>
      <Panel className="form-context">
        <PanelHeader eyebrow="PDF de subsanación" title="Nueva versión sin numerar" />
        <div className="form-body">
          {!onPrepare && (
            <Alert tone="info" title="Escritura deshabilitada">No se enviará el borrador al servidor.</Alert>
          )}
          <PdfField onSelect={setPdf} disabled={status !== "idle"} />
          {partialCount > 0 && (
            <p role="status">Atención parcial: {partialCount}. Quedan aspectos pendientes.</p>
          )}
          {(fieldError || error) && (
            <Alert tone="error" title="Preparación no confirmada">{fieldError || error}</Alert>
          )}
          {status === "done" && <p role="status">Borrador de subsanación preparado.</p>}
        </div>
        <div className="form-footer">
          <Button type="submit" disabled={!onPrepare || !pdf || status !== "idle" || !observations.length}>
            {status === "pending" ? "Preparando subsanación…" : "Preparar subsanación"}
          </Button>
        </div>
      </Panel>
    </form>
  )
}

function DemoSubsanationView({
  document,
  version,
  onCancel,
  onConfirm,
}: DemoSubsanationProps) {
  const [fileName, setFileName] = useState("")
  const [error, setError] = useState("")
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [attention, setAttention] =
    useState<Record<string, ObservationAttention>>(() =>
      Object.fromEntries(
        version.observations.map((observation) => [
          observation.id,
          { observationId: observation.id, status: "", note: "" },
        ]),
      ),
    )
  const nextVersion = `${document.id} · v${
    Math.max(...document.versions.map((item) => item.number)) + 1
  }`
  const values = useMemo(() => Object.values(attention), [attention])
  const partialCount = values.filter(
    (item) => item.status === "Atención parcial",
  ).length

  const review = () => {
    if (!fileName) {
      setError("Incorpora el archivo demostrativo de la nueva versión.")
      return
    }
    if (values.some((item) => !item.status || !item.note.trim())) {
      setError("Registra el tipo de atención y una nota para cada observación.")
      return
    }
    setError("")
    setConfirmOpen(true)
  }

  return (
    <>
      <Breadcrumbs
        items={[
          "TRASU",
          document.expedientReference,
          version.id,
          "Subsanar observaciones",
        ]}
      />
      <Button
        className="back-button"
        icon={<ArrowLeft size={17} />}
        onClick={onCancel}
        variant="quiet"
      >
        Cancelar y volver sin cambios
      </Button>
      <div className="page-title">
        <div>
          <span className="eyebrow">Analista STK-02 · nueva versión</span>
          <Heading level={1}>Subsanar observaciones</Heading>
          <p>
            Atiende las observaciones de {version.id} creando {nextVersion}. La
            versión observada seguirá disponible.
          </p>
        </div>
      </div>

      <div className="subsanation-chain" aria-label="Trazabilidad de versiones">
        <div>
          <span>Versión observada</span>
          <strong>{version.id}</strong>
          <Badge tone="amber">Observada</Badge>
        </div>
        <Link2 size={20} />
        <div>
          <span>Atención de observaciones</span>
          <strong>{version.observations.length} registros</strong>
          <Badge tone="neutral">En preparación</Badge>
        </div>
        <Link2 size={20} />
        <div>
          <span>Nueva versión</span>
          <strong>{nextVersion}</strong>
          <Badge tone="blue">Requiere revisión</Badge>
        </div>
      </div>

      <div className="form-layout subsanation-layout">
        <Panel className="form-panel">
          <PanelHeader
            description="Cada atención queda enlazada a la observación de la versión exacta."
            eyebrow="Observaciones"
            title={`Atención de ${version.id}`}
          />
          <div className="attention-list">
            {version.observations.map((observation, index) => {
              const value = attention[observation.id]
              return (
                <div key={observation.id}>
                  <div className="attention-heading">
                    <Badge tone="amber">OBS-{index + 1}</Badge>
                    <p>{observation.text}</p>
                  </div>
                  <SelectField
                    label="Tipo de atención"
                    onChange={(event) =>
                      setAttention((current) => ({
                        ...current,
                        [observation.id]: {
                          ...current[observation.id],
                          status: event.target.value,
                        },
                      }))
                    }
                    options={[
                      { value: "", label: "Seleccionar atención" },
                      { value: "Atendida", label: "Atendida" },
                      {
                        value: "Atención parcial",
                        label: "Atención parcial",
                      },
                    ]}
                    value={value.status}
                  />
                  <TextareaField
                    label="Descripción de la atención"
                    onChange={(event) =>
                      setAttention((current) => ({
                        ...current,
                        [observation.id]: {
                          ...current[observation.id],
                          note: event.target.value,
                        },
                      }))
                    }
                    placeholder="Explica cómo se atendió esta observación"
                    rows={3}
                    value={value.note}
                  />
                </div>
              )
            })}
          </div>
        </Panel>

        <Panel className="form-context">
          <PanelHeader eyebrow="Archivo demostrativo" title={nextVersion} />
          <div className="upload-box">
            <Upload size={24} />
            {fileName ? (
              <>
                <strong>{fileName}</strong>
                <span>Archivo seleccionado para el prototipo</span>
              </>
            ) : (
              <>
                <strong>Ningún archivo seleccionado</strong>
                <span>No se realiza una carga real.</span>
              </>
            )}
            <Button
              onClick={() => {
                setFileName(
                  `${document.id}_v${document.versions.length + 1}_DEMO.pdf`,
                )
                setError("")
              }}
              variant="secondary"
            >
              Incorporar archivo demostrativo
            </Button>
          </div>
          {error && (
            <div className="inline-form-error">
              <Alert tone="error" title="No es posible crear la versión">
                {error}
              </Alert>
            </div>
          )}
          <div className="form-footer">
            <Button onClick={onCancel} variant="secondary">
              Cancelar
            </Button>
            <Button icon={<FilePlus2 size={17} />} onClick={review}>
              Revisar nueva versión
            </Button>
          </div>
        </Panel>
      </div>

      <Dialog
        footer={
          <>
            <Button onClick={() => setConfirmOpen(false)} variant="secondary">
              Volver
            </Button>
            <Button
              icon={<FilePlus2 size={17} />}
              onClick={() => onConfirm(fileName, values)}
            >
              Crear {nextVersion}
            </Button>
          </>
        }
        onClose={() => setConfirmOpen(false)}
        open={confirmOpen}
        title="Confirmar nueva versión"
      >
        <div className="confirmation-copy">
          <p>
            Se creará <strong>{nextVersion}</strong> enlazada a{" "}
            <strong>{version.id}</strong>.
          </p>
          <p>
            La nueva versión requerirá revisión y no marcará automáticamente las
            observaciones como conformes.
          </p>
          {partialCount > 0 && (
            <p>
              Observaciones declaradas con atención parcial: {partialCount}.
              Quedan pendientes.
            </p>
          )}
        </div>
      </Dialog>
    </>
  )
}
