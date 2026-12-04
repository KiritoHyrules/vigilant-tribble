import { useEffect, useState, type FormEvent } from "react"
import { Brand } from "../components/Brand"
import { Alert, Badge, Button, Heading, Panel, TextField } from "../components/system"
import { readAuditEvent, type AuditEvidence, type AuditKind } from "../data/audit-api"
import { CaseApiError, getCaseSession, loginCaseSession, logoutCaseSession } from "../data/case-api"

const kindLabels: Record<AuditKind, string> = {
  success: "Éxito",
  failure: "Fallo",
  denied: "Denegación",
  read: "Consulta",
  correction: "Corrección",
}

const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i

function statusOf(error: unknown) {
  return error instanceof CaseApiError ? error.status : 0
}

// Missing and out-of-scope events share one answer on purpose; the copy must not tell them apart.
function readError(error: unknown) {
  switch (statusOf(error)) {
    case 400: return "El identificador no es válido."
    case 403:
    case 404: return "No tienes permiso para consultar este evento o no está disponible."
    case 503: return "El registro de auditoría no está disponible. No se mostró ningún dato."
    default: return "No fue posible completar la consulta. Intenta nuevamente."
  }
}

function formatTime(value: string) {
  return new Date(value).toLocaleString("es-PE", { dateStyle: "medium", timeStyle: "medium" })
}

function Snapshot({ title, data }: { title: string; data: Record<string, unknown> | null }) {
  if (!data || Object.keys(data).length === 0) return null
  return (
    <>
      <dt>{title}</dt>
      <dd>
        <dl>
          {Object.entries(data).map(([key, value]) => (
            <div key={key}><dt><code>{key}</code></dt><dd>{typeof value === "string" ? value : JSON.stringify(value)}</dd></div>
          ))}
        </dl>
      </dd>
    </>
  )
}

export function EvidenceApiWorkspace() {
  const [session, setSession] = useState<"checking" | "signed-out" | "signed-in">("checking")
  const [login, setLogin] = useState("")
  const [password, setPassword] = useState("")
  const [lookup, setLookup] = useState("")
  const [event, setEvent] = useState<AuditEvidence | null>(null)
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    const controller = new AbortController()
    void getCaseSession(controller.signal).then(
      () => setSession("signed-in"),
      (reason: unknown) => {
        if (controller.signal.aborted) return
        setSession("signed-out")
        if (statusOf(reason) !== 401) setError("No fue posible verificar la sesión.")
      },
    )
    return () => controller.abort()
  }, [])

  function signedOut() {
    setSession("signed-out")
    setEvent(null)
    setLookup("")
    setLogin("")
    setPassword("")
  }

  async function run(task: () => Promise<void>) {
    if (busy) return
    setBusy(true)
    setError("")
    try {
      await task()
    } catch (reason) {
      if (statusOf(reason) === 401) {
        signedOut()
        setError("La sesión ha finalizado.")
      } else {
        setError(readError(reason))
      }
    } finally {
      setBusy(false)
    }
  }

  async function signIn(submit: FormEvent) {
    submit.preventDefault()
    if (busy) return
    setBusy(true)
    setError("")
    try {
      await loginCaseSession(login.trim(), password)
      setSession("signed-in")
    } catch (reason) {
      setError(statusOf(reason) === 401 ? "Usuario o contraseña incorrectos." : "No fue posible iniciar sesión. Intenta nuevamente.")
    } finally {
      setPassword("")
      setBusy(false)
    }
  }

  const signOut = () => run(async () => {
    try {
      await logoutCaseSession()
    } catch (reason) {
      if (statusOf(reason) !== 401) throw reason
    }
    signedOut()
  })

  const find = (submit: FormEvent) => {
    submit.preventDefault()
    const id = lookup.trim()
    if (!uuid.test(id)) {
      setError("Ingresa un identificador de evento válido.")
      return
    }
    void run(async () => {
      setEvent(null)
      setEvent(await readAuditEvent(id))
    })
  }

  if (session !== "signed-in") {
    return (
      <main className="access-page">
        <aside className="access-story"><Brand light /><div><h2>Evidencia de auditoría</h2><p>Acceso con una cuenta del servidor.</p></div></aside>
        <section className="access-content" aria-labelledby="evidence-access-title">
          <a className="text-button access-back" href="./">Volver al portal</a>
          <div className="access-form-wrap">
            <h1 id="evidence-access-title">Accede a la evidencia</h1>
            <p className="access-subtitle">Las cuentas de demostración no funcionan en este acceso.</p>
            {error && <p className="access-error" role="alert">{error}</p>}
            {session === "checking" ? <p role="status">Verificando sesión…</p> : (
              <form onSubmit={signIn} aria-busy={busy}>
                <label className="access-field" htmlFor="evidence-login">Usuario</label>
                <input id="evidence-login" autoComplete="username" value={login} onChange={(change) => setLogin(change.target.value)} required maxLength={128} disabled={busy} />
                <label className="access-field" htmlFor="evidence-password">Contraseña</label>
                <input id="evidence-password" type="password" autoComplete="current-password" value={password} onChange={(change) => setPassword(change.target.value)} required maxLength={512} disabled={busy} />
                <Button type="submit" className="access-submit" disabled={busy}>Iniciar sesión</Button>
              </form>
            )}
          </div>
        </section>
      </main>
    )
  }

  return (
    <div className="app-experience">
      <main className="workspace-main" aria-busy={busy}>
        <Button onClick={() => void signOut()} disabled={busy} variant="secondary">Cerrar sesión</Button>
        <Heading level={1}>Evidencia de auditoría</Heading>
        <Alert title="Límites de la consulta">
          Cada consulta queda registrada a tu nombre. Solo se consulta un evento exacto por su identificador; no hay listado ni búsqueda. La consulta no certifica firma digital, sello de tiempo ni integridad criptográfica.
        </Alert>
        {error && <Alert tone="error" title="Consulta no completada">{error}</Alert>}
        {busy && <p role="status">Consultando…</p>}
        <Panel>
          <Heading level={2}>Consultar evento</Heading>
          <form onSubmit={find}>
            <TextField label="Identificador del evento" value={lookup} onChange={(change) => setLookup(change.target.value)} maxLength={36} disabled={busy} />
            <Button type="submit" disabled={busy}>Consultar</Button>
          </form>
        </Panel>
        {event && (
          <Panel>
            <Heading level={2}>{event.action}</Heading>
            <Badge tone={event.kind === "success" || event.kind === "read" ? "green" : "neutral"}>{kindLabels[event.kind]}</Badge>
            <dl>
              <dt>Identificador</dt><dd><code>{event.id}</code></dd>
              <dt>Resultado registrado</dt><dd><code>{event.resultCode}</code></dd>
              <dt>Ocurrió</dt><dd>{formatTime(event.occurredAt)}</dd>
              <dt>Registrado</dt><dd>{formatTime(event.recordedAt)}</dd>
              <dt>Participante</dt><dd>{event.actorId ? <code>{event.actorId}</code> : "Sin participante autenticado"}</dd>
              <dt>Componente emisor</dt><dd><code>{event.emitterCode}</code></dd>
              <dt>Recurso</dt><dd><code>{event.resourceType}</code>{event.resourceId && <> · <code>{event.resourceId}</code></>}</dd>
              <dt>Expediente</dt><dd>{event.caseId ? <code>{event.caseId}</code> : "No corresponde o no consta"}</dd>
              {event.scopeKey && <><dt>Ámbito</dt><dd><code>{event.scopeKey}</code></dd></>}
              <dt>Correlación</dt><dd><code>{event.correlationId}</code></dd>
              {event.correctsId && <><dt>Corrige al evento</dt><dd><code>{event.correctsId}</code></dd></>}
              <Snapshot title="Datos anteriores" data={event.beforeData} />
              <Snapshot title="Datos posteriores" data={event.afterData} />
            </dl>
          </Panel>
        )}
      </main>
    </div>
  )
}
