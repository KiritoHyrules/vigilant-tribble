import { useEffect, useState, type FormEvent } from "react"
import { Brand } from "../components/Brand"
import { Alert, Badge, Button, Heading, Panel, SelectField, TextareaField, TextField } from "../components/system"
import { CaseApiError, getCaseSession, loginCaseSession, logoutCaseSession } from "../data/case-api"
import {
  dispatchExchange,
  readExchange,
  registerDerivation,
  registerExchange,
  treatAttempt,
  type AttemptOutcome,
  type Derivation,
  type Exchange,
  type ExchangeStatus,
  type TreatmentDecision,
} from "../data/exchange-api"

const statusLabels: Record<ExchangeStatus, string> = {
  registered: "Registrado",
  pending: "Pendiente de confirmación",
  confirmed: "Confirmado",
  failed: "Fallido",
  unknown: "Resultado desconocido",
  retry_authorized: "Reintento autorizado",
  escalated: "Escalado técnicamente",
}

const outcomeLabels: Record<AttemptOutcome, string> = {
  pending: "Sin resultado registrado",
  confirmed: "Confirmado (simulado)",
  timeout: "Resultado desconocido",
  error: "Fallido",
}

const decisionLabels: Record<TreatmentDecision, string> = {
  retry_authorized: "Autorizar reintento",
  escalated: "Registrar escalamiento técnico",
}

const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i
const target = /^[a-z0-9][a-z0-9_.:-]{0,79}$/
const newKey = () => `ui:${crypto.randomUUID()}`

type Step = "session" | "register" | "dispatch" | "treat" | "read" | "derive"

function statusOf(error: unknown) {
  return error instanceof CaseApiError ? error.status : 0
}

function stepError(step: Step, error: unknown) {
  switch (statusOf(error)) {
    case 400: return "Los datos enviados no son válidos."
    case 403: return "No tienes permiso para esta operación de intercambio o el registro no está disponible."
    case 404: return "El intercambio no está disponible."
    case 409:
      if (step === "register") return "La clave de este registro ya se usó con otros datos. Revisa el formulario antes de volver a registrar."
      if (step === "treat") return "El intento ya no admite este tratamiento."
      return "El intercambio no admite otro intento en su estado actual."
    case 422: return "El expediente o la versión documental no pueden intercambiarse."
    case 503: return "El registro de auditoría no está disponible. La operación no se registró."
    default: return "No fue posible completar la operación. Intenta nuevamente."
  }
}

function formatTime(value: string) {
  return new Date(value).toLocaleString("es-PE", { dateStyle: "medium", timeStyle: "medium" })
}

export function ExchangeApiWorkspace() {
  const [session, setSession] = useState<"checking" | "signed-out" | "signed-in">("checking")
  const [login, setLogin] = useState("")
  const [password, setPassword] = useState("")
  const [draft, setDraft] = useState({ caseId: "", subjectId: "", targetCode: "", idempotencyKey: newKey() })
  const [lookup, setLookup] = useState("")
  const [decision, setDecision] = useState<TreatmentDecision | "">("")
  const [note, setNote] = useState("")
  const [referral, setReferral] = useState({ caseId: "", destination: "", reason: "" })
  const [exchange, setExchange] = useState<Exchange | null>(null)
  const [derivation, setDerivation] = useState<Derivation | null>(null)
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
    setExchange(null)
    setDerivation(null)
    setLogin("")
    setPassword("")
    setNotice("")
  }

  async function run(step: Step, task: () => Promise<void>) {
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
        setError(stepError(step, reason))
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

  const signOut = () => run("session", async () => {
    try {
      await logoutCaseSession()
    } catch (reason) {
      if (statusOf(reason) !== 401) throw reason
    }
    signedOut()
  })

  // Editing the data starts a new logical exchange; resubmitting unchanged data reuses the key.
  const edit = (field: "caseId" | "subjectId" | "targetCode", value: string) =>
    setDraft((current) => ({ ...current, [field]: value, idempotencyKey: newKey() }))

  const register = (event: FormEvent) => {
    event.preventDefault()
    const input = { ...draft, caseId: draft.caseId.trim(), subjectId: draft.subjectId.trim(), targetCode: draft.targetCode.trim() }
    if (!uuid.test(input.caseId) || !uuid.test(input.subjectId) || !target.test(input.targetCode)) {
      setError("Revisa el expediente, la versión documental y el código de destino.")
      return
    }
    void run("register", async () => {
      setExchange(await registerExchange(input))
      setDraft({ caseId: "", subjectId: "", targetCode: "", idempotencyKey: newKey() })
      setNotice("Intercambio registrado. Registrar no es enviar: el envío ocurre al despachar un intento.")
    })
  }

  const find = (event: FormEvent) => {
    event.preventDefault()
    const id = lookup.trim()
    if (!uuid.test(id)) {
      setError("Ingresa un identificador de intercambio válido.")
      return
    }
    void run("read", async () => setExchange(await readExchange(id)))
  }

  const dispatch = (id: string) => run("dispatch", async () => {
    const attempt = await dispatchExchange(id)
    setExchange(await readExchange(id))
    setNotice(`Intento ${attempt.number}: ${outcomeLabels[attempt.outcome].toLocaleLowerCase("es")}.`)
  })

  const treat = (event: FormEvent, id: string, attemptId: string) => {
    event.preventDefault()
    if (!decision || !note.trim()) {
      setError("Selecciona un tratamiento y registra la condición observada.")
      return
    }
    void run("treat", async () => {
      await treatAttempt(id, attemptId, { decision, note: note.trim() })
      setExchange(await readExchange(id))
      setDecision("")
      setNote("")
      setNotice("Tratamiento registrado.")
    })
  }

  const derive = (event: FormEvent) => {
    event.preventDefault()
    if (!uuid.test(referral.caseId.trim())) {
      setError("Ingresa un identificador de expediente válido.")
      return
    }
    void run("derive", async () => {
      setDerivation(await registerDerivation({ caseId: referral.caseId.trim(), destination: referral.destination.trim(), reason: referral.reason.trim() }))
      setReferral({ caseId: "", destination: "", reason: "" })
      setNotice("Derivación registrada como evidencia. El sistema no ejecuta la ruta especial.")
    })
  }

  if (session !== "signed-in") {
    return (
      <main className="access-page">
        <aside className="access-story"><Brand light /><div><h2>Intercambios</h2><p>Acceso con una cuenta del servidor.</p></div></aside>
        <section className="access-content" aria-labelledby="exchange-access-title">
          <a className="text-button access-back" href="./">Volver al portal</a>
          <div className="access-form-wrap">
            <h1 id="exchange-access-title">Accede a intercambios</h1>
            <p className="access-subtitle">Las cuentas de demostración no funcionan en este acceso.</p>
            {error && <p className="access-error" role="alert">{error}</p>}
            {session === "checking" ? <p role="status">Verificando sesión…</p> : (
              <form onSubmit={signIn} aria-busy={busy}>
                <label className="access-field" htmlFor="exchange-login">Usuario</label>
                <input id="exchange-login" autoComplete="username" value={login} onChange={(event) => setLogin(event.target.value)} required maxLength={128} disabled={busy} />
                <label className="access-field" htmlFor="exchange-password">Contraseña</label>
                <input id="exchange-password" type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} required maxLength={512} disabled={busy} />
                <Button type="submit" className="access-submit" disabled={busy}>Iniciar sesión</Button>
              </form>
            )}
          </div>
        </section>
      </main>
    )
  }

  const latest = exchange?.attempts.at(-1)
  const canDispatch = exchange && ["registered", "failed", "retry_authorized"].includes(exchange.status)
  const canTreat = exchange && latest?.outcome === "timeout" && (exchange.status === "unknown" || exchange.status === "escalated")

  return (
    <div className="app-experience">
      <main className="workspace-main" aria-busy={busy}>
        <Button onClick={() => void signOut()} disabled={busy} variant="secondary">Cerrar sesión</Button>
        <Heading level={1}>Intercambios</Heading>
        <Alert title="Adaptador simulado">
          Los envíos usan un simulador: no se contacta ninguna entidad externa. Una confirmación simulada no es un acuse institucional.
        </Alert>
        {error && <Alert tone="error" title="Operación no completada">{error}</Alert>}
        {notice && <p role="status">{notice}</p>}
        {busy && <p role="status">Procesando…</p>}

        {exchange ? (
          <>
            <Button variant="quiet" onClick={() => setExchange(null)} disabled={busy}>Volver</Button>
            <Panel>
              <Heading level={2}>Intercambio</Heading>
              <Badge tone={exchange.status === "confirmed" ? "green" : exchange.status === "registered" ? "neutral" : "amber"}>{statusLabels[exchange.status]}</Badge>
              <dl>
                <dt>Identificador</dt><dd><code>{exchange.id}</code></dd>
                <dt>Expediente</dt><dd><code>{exchange.caseId}</code></dd>
                <dt>Versión documental</dt><dd><code>{exchange.subjectId}</code></dd>
                <dt>Destino</dt><dd><code>{exchange.targetCode}</code></dd>
                <dt>Clave del intercambio</dt><dd><code>{exchange.idempotencyKey}</code></dd>
                <dt>Registro</dt><dd>{formatTime(exchange.registeredAt)}</dd>
              </dl>
              {exchange.status === "unknown" && <p>No hay información suficiente para afirmar si el destino lo recibió. Otro intento requiere un tratamiento autorizado.</p>}
            </Panel>
            <Panel>
              <Heading level={2}>Intentos</Heading>
              {exchange.attempts.length === 0 ? <p>Sin intentos registrados.</p> : (
                <table>
                  <thead><tr><th scope="col">N.º</th><th scope="col">Inicio</th><th scope="col">Resultado</th><th scope="col">Referencia</th></tr></thead>
                  <tbody>{exchange.attempts.map((attempt) => (
                    <tr key={attempt.id}>
                      <td>{attempt.number}</td>
                      <td>{formatTime(attempt.startedAt)}</td>
                      <td>{outcomeLabels[attempt.outcome]}</td>
                      <td>{attempt.confirmationReference ? <code>{attempt.confirmationReference}</code> : attempt.failureClassification ?? "—"}</td>
                    </tr>
                  ))}</tbody>
                </table>
              )}
              {exchange.treatments.length > 0 && (
                <>
                  <Heading level={3}>Tratamientos</Heading>
                  <ul>{exchange.treatments.map((item) => <li key={item.id}>{formatTime(item.decidedAt)} · {decisionLabels[item.decision]}: {item.note}</li>)}</ul>
                </>
              )}
              {canDispatch && <Button onClick={() => void dispatch(exchange.id)} disabled={busy}>{exchange.attempts.length === 0 ? "Despachar" : "Reintentar con la misma clave"}</Button>}
              {canTreat && latest && (
                <form onSubmit={(event) => treat(event, exchange.id, latest.id)}>
                  <SelectField
                    label="Tratamiento"
                    value={decision}
                    options={[{ value: "", label: "Seleccionar tratamiento" }, ...(["retry_authorized", "escalated"] as const).map((value) => ({ value, label: decisionLabels[value] }))]}
                    onChange={(event) => setDecision(event.target.value as TreatmentDecision | "")}
                  />
                  <TextareaField label="Condición observada" value={note} onChange={(event) => setNote(event.target.value)} required maxLength={500} disabled={busy} />
                  <Button type="submit" disabled={busy}>Registrar tratamiento</Button>
                </form>
              )}
            </Panel>
          </>
        ) : (
          <>
            <Panel>
              <Heading level={2}>Registrar intercambio</Heading>
              <form onSubmit={register}>
                <TextField label="Expediente" value={draft.caseId} onChange={(event) => edit("caseId", event.target.value)} maxLength={36} disabled={busy} />
                <TextField label="Versión documental" value={draft.subjectId} onChange={(event) => edit("subjectId", event.target.value)} maxLength={36} disabled={busy} />
                <TextField label="Código de destino" value={draft.targetCode} onChange={(event) => edit("targetCode", event.target.value)} maxLength={80} disabled={busy} />
                <Button type="submit" disabled={busy}>Registrar</Button>
              </form>
            </Panel>
            <Panel>
              <Heading level={2}>Consultar intercambio</Heading>
              <form onSubmit={find}>
                <TextField label="Identificador del intercambio" value={lookup} onChange={(event) => setLookup(event.target.value)} maxLength={36} disabled={busy} />
                <Button type="submit" disabled={busy}>Consultar</Button>
              </form>
            </Panel>
            <Panel>
              <Heading level={2}>Derivación especial</Heading>
              <form onSubmit={derive}>
                <TextField label="Expediente derivado" value={referral.caseId} onChange={(event) => setReferral({ ...referral, caseId: event.target.value })} maxLength={36} disabled={busy} />
                <TextField label="Destino de la derivación" value={referral.destination} onChange={(event) => setReferral({ ...referral, destination: event.target.value })} required maxLength={120} disabled={busy} />
                <TextareaField label="Motivo" value={referral.reason} onChange={(event) => setReferral({ ...referral, reason: event.target.value })} required maxLength={500} disabled={busy} />
                <Button type="submit" disabled={busy || !referral.destination.trim() || !referral.reason.trim()}>Registrar derivación</Button>
              </form>
              {derivation && <p>Derivación <code>{derivation.id}</code> registrada el {formatTime(derivation.registeredAt)}.</p>}
            </Panel>
          </>
        )}
      </main>
    </div>
  )
}
