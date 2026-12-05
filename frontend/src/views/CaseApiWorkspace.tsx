import { useEffect, useRef, useState, type FormEvent } from "react"
import { Brand } from "../components/Brand"
import { Alert, Button, Heading, Panel } from "../components/system"
import {
  CaseApiError,
  findCases,
  getCaseSession,
  loginCaseSession,
  logoutCaseSession,
  readCase,
  type CaseReadDetail,
  type CaseReadItem,
} from "../data/case-api"

type PageResult = Awaited<ReturnType<typeof findCases>>

const trackingTime = new Intl.DateTimeFormat("es-PE", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "America/Lima",
})

function hasStatus(error: unknown, status: number) {
  return error instanceof CaseApiError && error.status === status
}

function referenceOf(record: CaseReadItem) {
  return record.primaryReference?.originalReference ?? record.id
}

function readError(error: unknown) {
  if (hasStatus(error, 403)) return "No tienes permiso para consultar expedientes."
  if (hasStatus(error, 404)) return "El expediente no está disponible."
  return "No fue posible completar la consulta. Intenta nuevamente."
}

export function CaseApiWorkspace() {
  const [session, setSession] = useState<"checking" | "signed-out" | "signed-in">("checking")
  const [login, setLogin] = useState("")
  const [password, setPassword] = useState("")
  const [query, setQuery] = useState("")
  const [submitted, setSubmitted] = useState("")
  const [tracking, setTracking] = useState(false)
  const [results, setResults] = useState<PageResult | null>(null)
  const [detail, setDetail] = useState<CaseReadDetail | null>(null)
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  const detailHeading = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const controller = new AbortController()
    void getCaseSession(controller.signal).then(
      () => setSession("signed-in"),
      (reason: unknown) => {
        if (controller.signal.aborted) return
        setSession("signed-out")
        if (!hasStatus(reason, 401)) setError("No fue posible verificar la sesión.")
      },
    )
    return () => controller.abort()
  }, [])

  useEffect(() => {
    if (detail) detailHeading.current?.querySelector("h1")?.focus()
  }, [detail])

  function signedOut() {
    setSession("signed-out")
    setResults(null)
    setDetail(null)
    setQuery("")
    setSubmitted("")
    setTracking(false)
    setLogin("")
    setPassword("")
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
      setError(hasStatus(reason, 401) ? "Usuario o contraseña incorrectos." : "No fue posible iniciar sesión. Intenta nuevamente.")
    } finally {
      setPassword("")
      setBusy(false)
    }
  }

  async function signOut() {
    if (busy) return
    setBusy(true)
    setError("")
    try {
      await logoutCaseSession()
      signedOut()
    } catch (reason) {
      if (hasStatus(reason, 401)) signedOut()
      else setError("No se pudo cerrar la sesión. Intenta nuevamente.")
    } finally {
      setBusy(false)
    }
  }

  async function loadPage(reference: string, page: number) {
    if (busy) return
    setError("")
    setResults(null)
    setSubmitted(reference)
    setBusy(true)
    try {
      setResults(await findCases(reference, page))
    } catch (reason) {
      if (hasStatus(reason, 401)) signedOut()
      setError(hasStatus(reason, 401) ? "La sesión ha finalizado." : readError(reason))
    } finally {
      setBusy(false)
    }
  }

  async function openCase(id: string) {
    if (busy) return
    setError("")
    setBusy(true)
    try {
      setDetail(await readCase(id))
    } catch (reason) {
      if (hasStatus(reason, 401)) signedOut()
      setError(hasStatus(reason, 401) ? "La sesión ha finalizado." : readError(reason))
    } finally {
      setBusy(false)
    }
  }

  if (session !== "signed-in") {
    return (
      <main className="access-page">
        <aside className="access-story"><Brand light /><div><h2>Consulta de expedientes</h2><p>Acceso con una cuenta del servidor.</p></div></aside>
        <section className="access-content" aria-labelledby="case-access-title">
          <a className="text-button access-back" href="./">Volver al portal</a>
          <div className="access-form-wrap">
            <h1 id="case-access-title">Accede a tu espacio</h1>
            <p className="access-subtitle">Las cuentas de demostración no funcionan en este acceso.</p>
            {error && <p className="access-error" role="alert">{error}</p>}
            {session === "checking" ? <p role="status">Verificando sesión…</p> : (
              <form onSubmit={signIn} aria-busy={busy}>
                <label className="access-field" htmlFor="case-login">Usuario</label>
                <input id="case-login" autoComplete="username" value={login} onChange={(event) => setLogin(event.target.value)} required maxLength={128} disabled={busy} />
                <label className="access-field" htmlFor="case-password">Contraseña</label>
                <input id="case-password" type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} required maxLength={512} disabled={busy} />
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
        {error && <div role="alert"><Alert title="Consulta no disponible">{error}</Alert></div>}
        {busy && <p role="status">Cargando…</p>}
        {detail ? (
          <>
            <Button variant="quiet" onClick={() => setDetail(null)}>Volver a la búsqueda</Button>
            <div className="detail-heading" ref={detailHeading}>
              <h1 tabIndex={-1}>{referenceOf(detail)}</h1>
            </div>
            <Panel>
              <p>{detail.operationalSummary ?? "Sin resumen operativo"}</p>
              <p>Responsables vigentes: {detail.currentHolders.map((holder) => holder.displayName).join(", ") || "Sin responsables"}</p>
            </Panel>
            <ReadSection title="Referencias" rows={detail.references.map((item) => ({ id: item.id, text: item.originalReference }))} />
            <ReadSection title="Historial de responsabilidad" rows={detail.responsibilityHistory.map((item) => ({ id: item.id, text: item.holderName }))} />
            <ReadSection title="Incidencias" rows={detail.incidences.map((item) => ({ id: item.id, text: item.summary }))} />
            <ReadSection title="Referencias documentales" rows={detail.institutionalDocuments.map((item) => ({ id: item.id, text: item.externalReference }))} />
          </>
        ) : (
          <>
            <Heading level={1}>Localizar expedientes</Heading>
            <Button
              variant="secondary"
              disabled={busy}
              onClick={() => {
                setTracking(true)
                setQuery("")
                void loadPage("", 1)
              }}
            >
              {tracking ? "Actualizar bandeja de seguimiento" : "Abrir bandeja de seguimiento"}
            </Button>
            <Panel>
              <form onSubmit={(event) => { event.preventDefault(); void loadPage(query.trim(), 1) }}>
                <label htmlFor="case-reference">Referencia del expediente</label>
                <input id="case-reference" value={query} onChange={(event) => setQuery(event.target.value)} maxLength={256} disabled={busy} />
                <Button type="submit" disabled={busy}>Buscar</Button>
              </form>
            </Panel>
            {results && (
              <section aria-label={tracking ? "Bandeja de seguimiento" : "Resultados de búsqueda"} className="panel">
                {tracking && (
                  <>
                    <Heading level={2}>Bandeja de seguimiento</Heading>
                    <p>Plazos y alertas no calculados. Se muestra la última actualización registrada, no una fecha límite.</p>
                  </>
                )}
                <p role="status">{results.total === 0 ? "No se encontraron expedientes." : `Resultados: ${results.total}`}</p>
                <table>
                  <thead><tr><th scope="col">Referencia</th><th scope="col">Responsable vigente</th>{tracking && <th scope="col">Última actualización (Lima)</th>}<th scope="col">Acción</th></tr></thead>
                  <tbody>{results.data.map((item) => (
                    <tr key={item.id}>
                      <td>{referenceOf(item)}</td><td>{item.currentHolders.map((holder) => holder.displayName).join(", ") || "Sin responsables"}</td>
                      {tracking && <td>{renderTrackingTime(item.updatedAt)}</td>}
                      <td><Button variant="quiet" disabled={busy} onClick={() => void openCase(item.id)}>Ver expediente</Button></td>
                    </tr>
                  ))}</tbody>
                </table>
                {results.page > 1 && <Button onClick={() => void loadPage(submitted, results.page - 1)}>Anterior</Button>}
                {results.page * results.limit < results.total && <Button onClick={() => void loadPage(submitted, results.page + 1)}>Siguiente</Button>}
              </section>
            )}
          </>
        )}
      </main>
    </div>
  )
}

function renderTrackingTime(timestamp: string) {
  const date = new Date(timestamp)
  return Number.isNaN(date.getTime())
    ? "Sin fecha registrada"
    : <time dateTime={timestamp}>{trackingTime.format(date)}</time>
}

function ReadSection({ title, rows }: { title: string; rows: { id: string; text: string }[] }) {
  if (!rows.length) return null
  return <Panel><Heading level={2}>{title}</Heading><ul>{rows.map((row) => <li key={row.id}>{row.text}</li>)}</ul></Panel>
}
