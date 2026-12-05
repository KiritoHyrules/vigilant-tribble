import { useRef, useState } from "react"
import { Alert, Button, PanelHeader, TextField } from "../components/system"
import {
  DocumentApiError,
  validateDocumentPdf,
  type VersionMetadata,
} from "../data/document-api"

export function PdfField({
  onSelect,
  disabled,
}: {
  onSelect: (file: File | null) => void
  disabled: boolean
}) {
  const selection = useRef(0)
  const [error, setError] = useState<string>()
  const [checking, setChecking] = useState(false)

  return (
    <>
      <TextField
        label="Archivo PDF (máximo 10 MiB)"
        type="file"
        accept=".pdf,application/pdf"
        disabled={disabled}
        error={error}
        onChange={async (event) => {
          const id = ++selection.current
          const file = event.target.files?.[0]
          onSelect(null)
          setError(undefined)
          setChecking(Boolean(file))
          if (!file) return
          const failure = await validateDocumentPdf(file)
          if (selection.current !== id) return
          setChecking(false)
          setError(failure)
          if (!failure) onSelect(file)
        }}
      />
      {checking && <p role="status">Validando PDF…</p>}
    </>
  )
}

type Submission = { status: "idle" | "pending" | "done"; error?: string }

export function useCandidateSubmission() {
  const locked = useRef(false)
  const [state, setState] = useState<Submission>({ status: "idle" })

  async function run(action: () => Promise<void>) {
    if (locked.current) return
    locked.current = true
    setState({ status: "pending" })
    try {
      await action()
      setState({ status: "done" })
    } catch (error) {
      locked.current = false
      setState({ status: "idle", error: submissionFailure(error) })
    }
  }

  return { ...state, run }
}

function submissionFailure(error: unknown) {
  if (error instanceof DocumentApiError) {
    switch (error.status) {
      case 400:
      case 413:
      case 415:
      case 422:
        return "El servidor rechazó los datos enviados. Revísalos antes de continuar."
      case 401:
        return "La sesión ha finalizado. Vuelve a iniciar sesión."
      case 403:
      case 404:
        return "La operación no está disponible para este recurso."
      case 409:
        return "La operación entró en conflicto. Actualiza la consulta antes de volver a intentarlo."
    }
  }
  return "No se pudo confirmar la operación. Consulta el estado antes de volver a intentarlo."
}

export function DocumentPdfForm({
  title,
  save,
  onPendingChange,
  onSaved,
}: {
  title: string
  save?: (pdf: File) => Promise<VersionMetadata>
  onPendingChange?: (pending: boolean) => void
  onSaved?: (version: VersionMetadata) => void
}) {
  const [pdf, setPdf] = useState<File | null>(null)
  const [saved, setSaved] = useState<VersionMetadata>()
  const { status, error, run } = useCandidateSubmission()

  return (
    <form
      aria-busy={status === "pending"}
      onSubmit={(event) => {
        event.preventDefault()
        if (!save || !pdf) return
        void run(async () => {
          onPendingChange?.(true)
          try {
            const version = await save(pdf)
            setSaved(version)
            onSaved?.(version)
          } finally {
            onPendingChange?.(false)
          }
        })
      }}
    >
      <PanelHeader eyebrow="Preparación documental" title={title} />
      <div className="form-body">
        {!save && (
          <Alert tone="info" title="Escritura deshabilitada">
            Puedes seleccionar un PDF. No se enviará al servidor.
          </Alert>
        )}
        <PdfField disabled={status !== "idle"} onSelect={setPdf} />
        {error && <Alert tone="error" title="Operación no confirmada">{error}</Alert>}
        {saved && (
          <Alert tone="success" title="PDF guardado">
            Versión {saved.id} · v{saved.versionNumber} · revisión {saved.editRevision}
          </Alert>
        )}
      </div>
      <div className="form-footer">
        <Button type="submit" disabled={!save || !pdf || status !== "idle"}>
          {status === "pending" ? "Guardando PDF…" : title}
        </Button>
      </div>
    </form>
  )
}
