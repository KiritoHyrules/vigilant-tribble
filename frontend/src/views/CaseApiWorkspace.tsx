import { useEffect, useRef, useState } from "react"
import { ArrowLeft, ArrowRight, CalendarClock, ClipboardList, Search, UserRound } from "lucide-react"
import { AppShell } from "../components/AppShell"
import { Alert, Breadcrumbs, Button, DataTable, Heading, Panel, PanelHeader, SearchField } from "../components/system"
import { AccessView } from "./AccessView"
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
type Session = Awaited<ReturnType<typeof getCaseSession>>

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
  const [session, setSession] = useState<Session | null | undefined>(undefined)
  const [menuOpen, setMenuOpen] = useState(false)
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false)
  const [query, setQuery] = useState("")
  const [submitted, setSubmitted] = useState("")
  const [results, setResults] = useState<PageResult | null>(null)
  const [detail, setDetail] = useState<CaseReadDetail | null>(null)
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  const detailHeading = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const controller = new AbortController()
    void getCaseSession(controller.signal).then(
      setSession,
      (reason: unknown) => {
        if (controller.signal.aborted) return
        setSession(null)
        if (!hasStatus(reason, 401)) setError("No fue posible verificar la sesión.")
      },
    )
    return () => controller.abort()
  }, [])

  useEffect(() => {
    if (detail) detailHeading.current?.querySelector("h1")?.focus()
  }, [detail])

  function signedOut() {
    setSession(null)
    setMenuOpen(false)
    setResults(null)
    setDetail(null)
    setQuery("")
    setSubmitted("")
  }

  async function signIn(login: string, password: string) {
    setError("")
    try {
      setSession(await loginCaseSession(login, password))
    } catch (reason) {
      return hasStatus(reason, 401) ? "Usuario o contraseña incorrectos." : "No fue posible iniciar sesión. Intenta nuevamente."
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

  if (session === undefined) {
    return (
      <main className="access-page">
        <section className="access-content"><p role="status">Verificando sesión…</p></section>
      </main>
    )
  }
  if (!session) return <AccessView notice={error} onAuthenticate={signIn} />

  return (
    <div className="app-experience">
      <AppShell activeItem="locate" workspaceName="Consulta de expedientes"
        serverSession={{ roles: session.roles, availableNavigation: ["locate"] }}
        menuOpen={menuOpen} sidebarCollapsed={sidebarCollapsed}
        onMenuToggle={() => setMenuOpen((open) => !open)}
        onSidebarToggle={() => setSidebarCollapsed((collapsed) => !collapsed)}
        onNavigate={() => { setMenuOpen(false); if (!busy) setDetail(null) }}
        onLogout={busy ? undefined : () => void signOut()}>
        <div className="page" aria-busy={busy}>
        {error && <div role="alert"><Alert title="Consulta no disponible">{error}</Alert></div>}
        {busy && <p role="status">Cargando…</p>}
        {detail ? (
          <>
            <Breadcrumbs items={["TRASU", "Localizar expedientes", referenceOf(detail)]} />
            <Button className="back-button" icon={<ArrowLeft size={17} />} variant="quiet" onClick={() => setDetail(null)}>Volver a la búsqueda</Button>
            <div className="detail-heading" ref={detailHeading}>
              <div>
                <h1 className="heading heading--1" tabIndex={-1}>{referenceOf(detail)}</h1>
                <p>Detalle operativo de lectura. Esta consulta no modifica el expediente.</p>
              </div>
            </div>
            <section className="detail-summary" aria-label="Resumen del expediente">
              <div><UserRound size={18} aria-hidden="true" /><span>Responsables vigentes</span><strong>{detail.currentHolders.map((holder) => holder.displayName).join(", ") || "Sin responsables"}</strong></div>
              <div><ClipboardList size={18} aria-hidden="true" /><span>Resumen operativo</span><strong>{detail.operationalSummary ?? "Sin resumen operativo"}</strong></div>
              <div><CalendarClock size={18} aria-hidden="true" /><span>Última actualización</span><strong>{formatDate(detail.updatedAt)}</strong></div>
            </section>
            <div className="detail-main">
              <ReadSection title="Referencias" rows={detail.references.map((item) => ({ id: item.id, text: item.originalReference }))} />
              <ReadSection title="Historial de responsabilidad" rows={detail.responsibilityHistory.map((item) => ({ id: item.id, text: `${item.holderName} · ${formatDate(item.startedAt)}` }))} />
              <ReadSection title="Incidencias" rows={detail.incidences.map((item) => ({ id: item.id, text: item.summary }))} />
              <ReadSection title="Referencias documentales" rows={detail.institutionalDocuments.map((item) => ({ id: item.id, text: item.externalReference }))} />
            </div>
          </>
        ) : (
          <>
            <Breadcrumbs items={["TRASU", "Localizar expedientes"]} />
            <div className="page-title pending-title"><div>
              <span className="eyebrow">Consulta autorizada · datos ficticios</span>
              <Heading level={1}>Localizar expedientes</Heading>
            </div></div>
            <div className="demo-notice" role="note"><span>G2</span><p>Consulta conectada al servidor. Los demás módulos aún no están disponibles en este espacio.</p></div>
            <Panel className="locator-panel">
              <PanelHeader title="Criterios de localización" />
              <form className="locator-filters" role="search" onSubmit={(event) => { event.preventDefault(); void loadPage(query.trim(), 1) }}>
                <SearchField label="Referencia del expediente" placeholder="Referencia del expediente" value={query} onChange={(event) => setQuery(event.target.value.slice(0, 256))} />
                <Button type="submit" disabled={busy} icon={<Search size={17} />}>Buscar</Button>
              </form>
            {results && (
              <div className="locator-results">
                <div className="results-heading" role="status">{results.total === 0 ? "No se encontraron expedientes." : `Resultados: ${results.total}`}</div>
                {results.data.length > 0 && <DataTable columns={["Referencia", "Responsable vigente", "Acción"]} rows={results.data.map((item) => [
                  <strong>{referenceOf(item)}</strong>,
                  item.currentHolders.map((holder) => holder.displayName).join(", ") || "Sin responsables",
                  <Button variant="quiet" disabled={busy} icon={<ArrowRight size={15} />} onClick={() => void openCase(item.id)}>Ver expediente</Button>,
                ])} />}
                {results.page > 1 && <Button onClick={() => void loadPage(submitted, results.page - 1)}>Anterior</Button>}
                {results.page * results.limit < results.total && <Button onClick={() => void loadPage(submitted, results.page + 1)}>Siguiente</Button>}
              </div>
            )}
            </Panel>
          </>
        )}
        </div>
      </AppShell>
    </div>
  )
}

function formatDate(value: string) {
  return new Intl.DateTimeFormat("es-PE", { dateStyle: "medium", timeStyle: "short", timeZone: "America/Lima" }).format(new Date(value))
}

function ReadSection({ title, rows }: { title: string; rows: { id: string; text: string }[] }) {
  if (!rows.length) return null
  return <Panel className="detail-section"><PanelHeader title={title} /><div className="detail-section__body">
    <ul>{rows.map((row) => <li key={row.id}>{row.text}</li>)}</ul>
  </div></Panel>
}
