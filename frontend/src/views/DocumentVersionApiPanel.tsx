import { ArrowLeft, Download, LoaderCircle, RefreshCw } from "lucide-react"
import { useEffect, useState } from "react"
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
} from "../data/document-api"

export type DocumentVersionApiProps = {
  apiSelection: DocumentVersionSelection
  caseReference: string
  onBack: () => void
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
}: DocumentVersionApiProps) {
  const { caseId, projectId, versionId } = apiSelection
  const [attempt, setAttempt] = useState(0)
  const key = `${caseId}/${projectId}/${versionId}/${attempt}`
  const [settled, setSettled] = useState<Settled>()
  const current = settled?.key === key ? settled.result : undefined

  useEffect(() => {
    const controller = new AbortController()
    void readDocumentVersion(
      { caseId, projectId, versionId },
      controller.signal,
    ).then(
      (data) => {
        if (!controller.signal.aborted) setSettled({ key, result: { data } })
      },
      (error: unknown) => {
        if (!controller.signal.aborted)
          setSettled({ key, result: { error: failureMessage(error) } })
      },
    )
    return () => controller.abort()
  }, [caseId, projectId, versionId, key])

  return (
    <>
      <Breadcrumbs items={["TRASU", caseReference, "Documentos y versiones"]} />
      <Button
        className="back-button"
        icon={<ArrowLeft size={17} />}
        onClick={onBack}
        variant="quiet"
      >
        Volver al detalle del expediente
      </Button>
      <div className="page-title">
        <Heading level={1}>Documentos y versiones</Heading>
        <Button
          icon={<RefreshCw size={16} />}
          onClick={() => setAttempt((value) => value + 1)}
          variant="secondary"
          disabled={!current}
        >
          Actualizar
        </Button>
      </div>
      <Panel className="version-inspector">
        <PanelHeader eyebrow="Versión exacta" title={versionId} />
        {!current ? (
          <div className="document-state" role="status">
            <LoaderCircle className="spin" size={24} />
            Cargando versión…
          </div>
        ) : "error" in current ? (
          <div role="alert">
            <Alert tone="error" title="Consulta no disponible">
              {current.error}
            </Alert>
          </div>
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
    </>
  )
}
