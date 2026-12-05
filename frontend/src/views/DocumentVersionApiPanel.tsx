import { ArrowLeft, Download, LoaderCircle, RefreshCw } from "lucide-react"
import { useEffect, useState } from "react"
import type { ReactNode } from "react"
import {
  Alert,
  Breadcrumbs,
  Button,
  Heading,
  Panel,
  PanelHeader,
} from "../components/system"
import {
  DocumentApiError,
  readDocumentVersion,
  type DocumentVersionSelection,
  type ExactDocumentVersion,
  type editDocumentVersion,
} from "../data/document-api"
import { DocumentPdfForm } from "./DocumentCandidateForm"

export type DocumentVersionApiProps = {
  apiSelection: DocumentVersionSelection
  caseReference: string
  onBack: () => void
  /** Adaptador de escritura que solo inyecta la integración autorizada. */
  onEditVersion?: typeof editDocumentVersion
}

export type SubmittedDocumentVersionProps = Omit<DocumentVersionApiProps, "onEditVersion"> & {
  sha256: string
  editRevision: number
}

type Workflow = Pick<SubmittedDocumentVersionProps, "sha256" | "editRevision"> & {
  activity: "review" | "subsanation"
  renderCandidate?: (version: ExactDocumentVersion) => ReactNode
}

type Result = { data: Awaited<ReturnType<typeof readDocumentVersion>> } | {
  error: string
}
type Settled = {
  key: string
  result: Result
}

function failureMessage(error: unknown) {
  if (error instanceof DocumentApiError) {
    if (error.status === 401)
      return "La sesión ha finalizado. Vuelve a iniciar sesión."
    if (error.status === 403 || error.status === 404)
      return "La versión solicitada no está disponible."
  }
  return "No fue posible consultar la versión en el servidor. Intenta nuevamente."
}

export function DocumentVersionApiPanel({
  apiSelection,
  caseReference,
  onBack,
  onEditVersion,
  workflow,
}: DocumentVersionApiProps & { workflow?: Workflow }) {
  const { caseId, projectId, versionId } = apiSelection
  const requireSubmitted = workflow !== undefined
  const expectedHash = workflow?.sha256
  const expectedRevision = workflow?.editRevision
  const title =
    workflow?.activity === "review"
      ? "Revisión de versión"
      : workflow?.activity === "subsanation"
        ? "Subsanar observaciones"
        : "Documentos y versiones"
  const [attempt, setAttempt] = useState(0)
  const [editing, setEditing] = useState(false)
  const [updated, setUpdated] = useState(false)
  const key = `${caseId}/${projectId}/${versionId}/${requireSubmitted}/${expectedHash}/${expectedRevision}/${attempt}`
  const [settled, setSettled] = useState<Settled>()
  const current = settled?.key === key ? settled.result : undefined
  const data = current && "data" in current ? current.data : undefined

  useEffect(() => {
    const controller = new AbortController()
    void readDocumentVersion(
      { caseId, projectId, versionId },
      controller.signal,
    ).then(
      (data) => {
        if (controller.signal.aborted) return
        const matches =
          !requireSubmitted ||
          (data.submittedAt !== null &&
            data.sha256 === expectedHash &&
            data.editRevision === expectedRevision)
        setSettled({
          key,
          result: matches
            ? { data }
            : {
                error:
                  "La versión sometida no coincide con la referencia esperada.",
              },
        })
      },
      (error: unknown) => {
        if (!controller.signal.aborted)
          setSettled({ key, result: { error: failureMessage(error) } })
      },
    )
    return () => controller.abort()
  }, [
    caseId,
    projectId,
    versionId,
    requireSubmitted,
    expectedHash,
    expectedRevision,
    key,
  ])

  return (
    <>
      <Breadcrumbs items={["TRASU", caseReference, title]} />
      <Button
        className="back-button"
        icon={<ArrowLeft size={17} />}
        onClick={onBack}
        disabled={editing}
        variant="quiet"
      >
        {workflow ? "Volver" : "Volver al detalle del expediente"}
      </Button>
      <div className="page-title">
        <Heading level={1}>{title}</Heading>
        <Button
          icon={<RefreshCw size={16} />}
          onClick={() => {
            setUpdated(false)
            setAttempt((value) => value + 1)
          }}
          variant="secondary"
          disabled={!current || editing}
        >
          Actualizar
        </Button>
      </div>
      {workflow && !workflow.renderCandidate && (
        <Alert tone="info" title="Consulta de solo lectura">
          {workflow.activity === "review"
            ? "El registro de decisiones y observaciones aún no está habilitado."
            : "El registro de una versión subsanada aún no está habilitado."}
        </Alert>
      )}
      {updated && <Alert tone="success" title="PDF actualizado">Se guardó la edición de {versionId}.</Alert>}
      <Panel className="version-inspector">
        <PanelHeader eyebrow="Versión exacta" title={versionId} />
        {!current ? (
          <div className="document-state" role="status">
            <LoaderCircle className="spin" size={24} />
            Cargando versión…
          </div>
        ) : "error" in current ? (
          <Alert tone="error" title="Consulta no disponible">
            {current.error}
          </Alert>
        ) : (
          <>
            <dl className="compact-details">
              <div>
                <dt>Proyecto</dt>
                <dd>{current.data.projectId}</dd>
              </div>
              <div>
                <dt>Versión</dt>
                <dd>v{current.data.versionNumber}</dd>
              </div>
              <div>
                <dt>Autor</dt>
                <dd>{current.data.authorId}</dd>
              </div>
              <div>
                <dt>Fecha de registro</dt>
                <dd>
                  {new Date(current.data.registeredAt).toLocaleString("es-PE")}
                </dd>
              </div>
              <div>
                <dt>Revisión de edición</dt>
                <dd>{current.data.editRevision}</dd>
              </div>
              <div>
                <dt>SHA-256</dt>
                <dd style={{ overflowWrap: "anywhere" }}>
                  {current.data.sha256}
                </dd>
              </div>
            </dl>
            <div className="version-actions">
              <Button
                icon={<Download size={16} />}
                onClick={() => {
                  const url = URL.createObjectURL(current.data.pdf)
                  const link = document.createElement("a")
                  link.href = url
                  link.download = `${current.data.id}.pdf`
                  link.click()
                  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
                }}
              >
                Descargar PDF original
              </Button>
            </div>
          </>
        )}
      </Panel>
      {data && !workflow && data.submittedAt === null && (
        <Panel className="form-panel">
          <DocumentPdfForm
            key={key}
            title="Editar PDF de esta versión"
            save={onEditVersion && ((pdf) => onEditVersion(apiSelection, data.editRevision, pdf))}
            onPendingChange={setEditing}
            onSaved={() => {
              setUpdated(true)
              setAttempt((value) => value + 1)
            }}
          />
        </Panel>
      )}
      {data && workflow?.renderCandidate?.({
        caseId,
        projectId,
        versionId,
        editRevision: data.editRevision,
        sha256: data.sha256,
      })}
    </>
  )
}
