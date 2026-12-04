import { useEffect, useState, type FormEvent } from "react"
import { Brand } from "../components/Brand"
import { Alert, Badge, Button, Heading, Panel, SelectField, TextareaField, TextField } from "../components/system"
import { CaseApiError, getCaseSession, loginCaseSession, logoutCaseSession } from "../data/case-api"
import {
  closeIntervention,
  openIntervention,
  operationalModes,
  readIntervention,
  verifyIntervention,
  type InterventionOutcome,
  type MaintenanceRecord,
  type OperationalMode,
} from "../data/operations-api"

const modeLabels: Record<OperationalMode, string> = {
  normal: "Normal",
  degraded: "Degradado",
  maintenance: "En mantenimiento",
  unknown: "Desconocido",
}

// The backend closes without certifying recovery; labels must not claim more than it records.
const outcomeLabels: Record<InterventionOutcome, string> = {
  no_impact: "Sin impacto en los chequeos locales",
  partial: "Chequeos locales conformes; operación no certificada",
  unverified: "Sin verificación conforme",
}

const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i

function statusOf(error: unknown) {
  return error instanceof CaseApiError ? error.status : 0
}

function operationError(error: unknown) {
  switch (statusOf(error)) {
    case 400: return "Los datos enviados no son válidos."
    case 403: return "No tienes permiso sobre esta intervención o no está disponible."
    case 404: return "La intervención no está disponible."
    case 409: return "La intervención ya está cerrada."
    case 503: return "El registro de auditoría no está disponible. La operación no se registró."
    default: return "No fue posible completar la operación. Intenta nuevamente."
  }
}

function formatTime(value: string) {
  return new Date(value).toLocaleString("es-PE", { dateStyle: "medium", timeStyle: "medium" })
}

export function OperationsApiWorkspace() {
  const [session, setSession] = useState<"checking" | "signed-out" | "signed-in">("checking")
  const [login, setLogin] = useState("")
  const [password, setPassword] = useState("")
  const [reason, setReason] = useState("")
  const [scope, setScope] = useState("")
  const [mode, setMode] = useState<OperationalMode>("unknown")
  const [lookup, setLookup] = useState("")
  const [record, setRecord] = useState<MaintenanceRecord | null>(null)
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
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
    setRecord(null)
    setLogin("")
    setPassword("")
    setNotice("")
  }

  async function run(task: () => Promise<void>) {
    if (busy) return
    setBusy(true)
    setError("")
    setNotice("")
    try {
      await task()
    } catch (reason) {
      if (statusOf(reason) === 401) {
        signedOut()
        setError("La sesión ha finalizado.")
      } else {
        setError(operationError(reason))
      }
    } finally {
      setBusy(false)
    }
  }

  async function signIn(event: FormEvent) {
    event.preventDefault()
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

  const open = (event: FormEvent) => {
    event.preventDefault()
    void run(async () => {
      const intervention = await openIntervention({ reason: reason.trim(), scope: scope.trim(), observedMode: mode })
      setRecord({ intervention, verifications: [] })
      setReason("")
      setScope("")
      setMode("unknown")
      setNotice("Intervención registrada.")
    })
  }

  const find = (event: FormEvent) => {
    event.preventDefault()
    const id = lookup.trim()
    if (!uuid.test(id)) {
      setError("Ingresa un identificador de intervención válido.")
      return
    }
    void run(async () => setRecord(await readIntervention(id)))
  }

  const verify = (id: string) => run(async () => {
    await verifyIntervention(id)
    setRecord(await readIntervention(id))
    setNotice("Chequeo local registrado.")
  })

  const close = (id: string) => run(async () => {
    await closeIntervention(id)
    setRecord(await readIntervention(id))
    setNotice("Intervención cerrada. El cierre no certifica la recuperación del sistema.")
  })

  if (session !== "signed-in") {
    return (
      <main className="access-page">
        <aside className="access-story"><Brand light /><div><h2>Mantenimiento operacional</h2><p>Acceso con una cuenta del servidor.</p></div></aside>
        <section className="access-content" aria-labelledby="operations-access-title">
          <a className="text-button access-back" href="./">Volver al portal</a>
          <div className="access-form-wrap">
            <h1 id="operations-access-title">Accede a mantenimiento</h1>
            <p className="access-subtitle">Las cuentas de demostración no funcionan en este acceso.</p>
            {error && <p className="access-error" role="alert">{error}</p>}
            {session === "checking" ? <p role="status">Verificando sesión…</p> : (
              <form onSubmit={signIn} aria-busy={busy}>
                <label className="access-field" htmlFor="operations-login">Usuario</label>
                <input id="operations-login" autoComplete="username" value={login} onChange={(event) => setLogin(event.target.value)} required maxLength={128} disabled={busy} />
                <label className="access-field" htmlFor="operations-password">Contraseña</label>
                <input id="operations-password" type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} required maxLength={512} disabled={busy} />
                <Button type="submit" className="access-submit" disabled={busy}>Iniciar sesión</Button>
              </form>
            )}
          </div>
        </section>
      </main>
    )
  }

  const current = record?.intervention
  const latest = record?.verifications.at(-1)

  return (
    <div className="app-experience">
      <main className="workspace-main" aria-busy={busy}>
        <Button onClick={() => void signOut()} disabled={busy} variant="secondary">Cerrar sesión</Button>
        <Heading level={1}>Mantenimiento operacional</Heading>
        {error && <div role="alert"><Alert tone="error" title="Operación no completada">{error}</Alert></div>}
        {notice && <p role="status">{notice}</p>}
        {busy && <p role="status">Procesando…</p>}

        {current ? (
          <>
            <Button variant="quiet" onClick={() => setRecord(null)} disabled={busy}>Volver</Button>
            <Panel>
              <Heading level={2}>Intervención</Heading>
              <dl>
                <dt>Identificador</dt><dd><code>{current.id}</code></dd>
                <dt>Estado</dt><dd><Badge tone={current.status === "open" ? "amber" : "neutral"}>{current.status === "open" ? "Abierta" : "Cerrada"}</Badge></dd>
                <dt>Motivo</dt><dd>{current.reason}</dd>
                <dt>Alcance</dt><dd>{current.scope}</dd>
                <dt>Modo operacional declarado</dt><dd>{modeLabels[current.observedMode]}</dd>
                <dt>Apertura</dt><dd>{formatTime(current.openedAt)}</dd>
                {current.closedAt && <><dt>Cierre</dt><dd>{formatTime(current.closedAt)}</dd></>}
                {current.outcome && <><dt>Resultado del cierre</dt><dd>{outcomeLabels[current.outcome]}</dd></>}
              </dl>
              <p>El modo es el declarado al abrir la intervención; no es una medición del sistema. Cerrar una intervención no certifica la recuperación.</p>
            </Panel>
            <Panel>
              <Heading level={2}>Chequeos locales</Heading>
              {record.verifications.length === 0 ? <p>Sin chequeos registrados.</p> : (
                <table>
                  <thead><tr><th scope="col">Fecha</th><th scope="col">Datos base</th><th scope="col">Auditoría</th></tr></thead>
                  <tbody>{record.verifications.map((check) => (
                    <tr key={check.id}>
                      <td>{formatTime(check.recordedAt)}</td>
                      <td>{check.foundationVisible ? "Consistente" : "Inconsistente"}</td>
                      <td>{check.auditVisible ? "Consistente" : "Inconsistente"}</td>
                    </tr>
                  ))}</tbody>
                </table>
              )}
              {latest && <p>Último chequeo: {latest.foundationVisible && latest.auditVisible ? "conforme" : "no conforme"}.</p>}
              {current.status === "open" && (
                <>
                  <Button onClick={() => void verify(current.id)} disabled={busy}>Registrar chequeo</Button>
                  <Button variant="secondary" onClick={() => void close(current.id)} disabled={busy}>Cerrar intervención</Button>
                </>
              )}
            </Panel>
          </>
        ) : (
          <>
            <Panel>
              <Heading level={2}>Abrir intervención</Heading>
              <form onSubmit={open}>
                <TextareaField label="Motivo" value={reason} onChange={(event) => setReason(event.target.value)} required maxLength={500} disabled={busy} />
                <TextField label="Alcance" value={scope} onChange={(event) => setScope(event.target.value)} required maxLength={120} disabled={busy} />
                <SelectField
                  label="Modo operacional observado"
                  value={mode}
                  options={operationalModes.map((value) => ({ value, label: modeLabels[value] }))}
                  onChange={(event) => setMode(event.target.value as OperationalMode)}
                />
                <Button type="submit" disabled={busy || !reason.trim() || !scope.trim()}>Abrir intervención</Button>
              </form>
            </Panel>
            <Panel>
              <Heading level={2}>Consultar intervención</Heading>
              <form onSubmit={find}>
                <TextField label="Identificador de la intervención" value={lookup} onChange={(event) => setLookup(event.target.value)} maxLength={36} disabled={busy} />
                <Button type="submit" disabled={busy}>Consultar</Button>
              </form>
            </Panel>
          </>
        )}
      </main>
    </div>
  )
}
