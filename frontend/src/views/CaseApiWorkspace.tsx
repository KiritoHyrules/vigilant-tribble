import { useEffect, useRef, useState, type FormEvent } from "react"
import { Brand } from "../components/Brand"
import {
  Alert,
  Badge,
  Button,
  Heading,
  Panel,
  SelectField,
  Tabs,
  TextField,
} from "../components/system"
import {
  CaseApiError,
  findCases,
  getCaseSession,
  loginCaseSession,
  logoutCaseSession,
  readCase,
  type CaseReadDetail,
  type CaseReadItem,
  type CaseSearchFilters,
  type ClassificationCode,
} from "../data/case-api"
import { CaseApiDetailActions } from "./case-api/CaseApiDetailActions"
import { CaseApiIncorporatePanel } from "./case-api/CaseApiIncorporatePanel"
import { CaseApiReassignmentsPanel } from "./case-api/CaseApiReassignmentsPanel"
import {
  UUID_PATTERN,
  classificationLabel,
  describeApiError,
  formatIso,
  hasStatus,
  scopeLabel,
} from "./case-api/formatters"

type PageResult = Awaited<ReturnType<typeof findCases>>
type WorkspaceTab = "cases" | "incorporate" | "reassignments"

function referenceOf(record: CaseReadItem) {
  return record.primaryReference?.originalReference ?? record.id
}

function readError(error: unknown) {
  if (hasStatus(error, 403)) return "No tienes permiso para consultar expedientes."
  if (hasStatus(error, 404)) return "El expediente no está disponible."
  if (hasStatus(error, 503)) return describeApiError(error, "No fue posible completar la consulta. Intenta nuevamente.")
  return "No fue posible completar la consulta. Intenta nuevamente."
}

export function CaseApiWorkspace() {
  const [session, setSession] = useState<"checking" | "signed-out" | "signed-in">("checking")
  const [actorInfo, setActorInfo] = useState<{ id: string; roles: string[] } | null>(null)
  const [activeTab, setActiveTab] = useState<WorkspaceTab>("cases")
  const [login, setLogin] = useState("")
  const [password, setPassword] = useState("")
  const [query, setQuery] = useState("")
  const [spaceCode, setSpaceCode] = useState("")
  const [holderId, setHolderId] = useState("")
  const [unassigned, setUnassigned] = useState<"all" | "true" | "false">("all")
  const [classification, setClassification] = useState<
    "all" | ClassificationCode | "unclassified"
  >("all")
  const [submitted, setSubmitted] = useState("")
  const [submittedFilters, setSubmittedFilters] = useState<CaseSearchFilters>({})
  const [results, setResults] = useState<PageResult | null>(null)
  const [detail, setDetail] = useState<CaseReadDetail | null>(null)
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  const detailHeading = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const controller = new AbortController()
    void getCaseSession(controller.signal).then(
      (actor) => {
        setActorInfo(actor)
        setSession("signed-in")
      },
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

  function signedOut(message = "") {
    setSession("signed-out")
    setActorInfo(null)
    setActiveTab("cases")
    setResults(null)
    setDetail(null)
    setQuery("")
    setSpaceCode("")
    setHolderId("")
    setUnassigned("all")
    setClassification("all")
    setSubmitted("")
    setSubmittedFilters({})
    setLogin("")
    setPassword("")
    if (message) setError(message)
  }

  function currentFilters(): CaseSearchFilters | null {
    const trimmedHolder = holderId.trim()
    if (trimmedHolder && !UUID_PATTERN.test(trimmedHolder)) {
      setError("El filtro de titular debe ser un UUID válido.")
      return null
    }
    const next: CaseSearchFilters = {}
    if (spaceCode.trim()) next.spaceCode = spaceCode.trim()
    if (trimmedHolder) next.holderId = trimmedHolder
    if (unassigned === "true") next.unassigned = true
    else if (unassigned === "false") next.unassigned = false
    if (classification !== "all") next.classificationCode = classification
    return next
  }

  async function signIn(event: FormEvent) {
    event.preventDefault()
    if (busy) return
    setBusy(true)
    setError("")
    try {
      const actor = await loginCaseSession(login.trim(), password)
      setActorInfo(actor)
      setSession("signed-in")
    } catch (reason) {
      setError(
        hasStatus(reason, 401)
          ? "Usuario o contraseña incorrectos."
          : reason instanceof CaseApiError && reason.status === 429
            ? "Demasiados intentos de inicio de sesión. Espera un momento."
            : "No fue posible iniciar sesión. Intenta nuevamente.",
      )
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

  async function loadPage(
    reference: string,
    page: number,
    filters: CaseSearchFilters = submittedFilters,
  ) {
    if (busy) return
    setError("")
    setResults(null)
    setSubmitted(reference)
    setSubmittedFilters(filters)
    setBusy(true)
    try {
      setResults(await findCases(reference, page, filters))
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
      const loaded = await readCase(id)
      setActiveTab("cases")
      setDetail(loaded)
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
        <aside className="access-story">
          <Brand light />
          <div>
            <h2>Consulta de expedientes</h2>
            <p>Acceso con una cuenta del servidor.</p>
          </div>
        </aside>
        <section className="access-content" aria-labelledby="case-access-title">
          <a className="text-button access-back" href="./">
            Volver al portal
          </a>
          <div className="access-form-wrap">
            <h1 id="case-access-title">Accede a tu espacio</h1>
            <p className="access-subtitle">
              Las cuentas de demostración no funcionan en este acceso.
            </p>
            {error && (
              <p className="access-error" role="alert">
                {error}
              </p>
            )}
            {session === "checking" ? (
              <p role="status">Verificando sesión…</p>
            ) : (
              <form onSubmit={signIn} aria-busy={busy}>
                <label className="access-field" htmlFor="case-login">
                  Usuario
                </label>
                <input
                  id="case-login"
                  autoComplete="username"
                  value={login}
                  onChange={(event) => setLogin(event.target.value)}
                  required
                  maxLength={128}
                  disabled={busy}
                />
                <label className="access-field" htmlFor="case-password">
                  Contraseña
                </label>
                <input
                  id="case-password"
                  type="password"
                  autoComplete="current-password"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  required
                  maxLength={512}
                  disabled={busy}
                />
                <Button type="submit" className="access-submit" disabled={busy}>
                  Iniciar sesión
                </Button>
              </form>
            )}
          </div>
        </section>
      </main>
    )
  }

  return (
    <div className="app-experience">
      <main className="workspace-main page" aria-busy={busy}>
        <div className="page-title">
          <div>
            {actorInfo && (
              <p>
                Sesión del servidor: {actorInfo.id} · Roles:{" "}
                {actorInfo.roles.join(", ") || "sin roles"}
              </p>
            )}
          </div>
          <Button onClick={() => void signOut()} disabled={busy} variant="secondary">
            Cerrar sesión
          </Button>
        </div>

        <Tabs
          label="Módulo de expedientes y asignaciones"
          value={activeTab}
          onChange={(next) => {
            setError("")
            setDetail(null)
            setActiveTab(next as WorkspaceTab)
          }}
          items={[
            { id: "cases", label: "Expedientes" },
            { id: "incorporate", label: "Incorporar e ingresos" },
            { id: "reassignments", label: "Solicitudes de reasignación" },
          ]}
        />

        {error && (
          <div role="alert">
            <Alert title="Consulta no disponible">{error}</Alert>
          </div>
        )}
        {busy && <p role="status">Cargando…</p>}

        {activeTab === "incorporate" ? (
          <CaseApiIncorporatePanel
            busy={busy}
            onBusyChange={setBusy}
            onSignedOut={() => signedOut("La sesión ha finalizado.")}
            onOpenCase={openCase}
          />
        ) : activeTab === "reassignments" ? (
          <CaseApiReassignmentsPanel
            busy={busy}
            onBusyChange={setBusy}
            onSignedOut={() => signedOut("La sesión ha finalizado.")}
            onOpenCase={openCase}
          />
        ) : detail ? (
          <>
            <Button variant="quiet" onClick={() => setDetail(null)}>
              Volver a la búsqueda
            </Button>
            <div className="detail-heading" ref={detailHeading}>
              <h1 tabIndex={-1}>{referenceOf(detail)}</h1>
              {detail.readiness && (
                <Badge tone={detail.readiness.ordinaryAnalysisReady ? "green" : "amber"}>
                  {detail.readiness.ordinaryAnalysisReady
                    ? "Listo para análisis ordinario"
                    : `Faltan: ${detail.readiness.missingScopes.map(scopeLabel).join(", ") || "clasificación"}`}
                </Badge>
              )}
            </div>
            <Panel>
              <p>{detail.operationalSummary ?? "Sin resumen operativo"}</p>
              <p>
                Responsables vigentes:{" "}
                {detail.currentHolders
                  .map((holder) => `${holder.displayName} (${scopeLabel(holder.scope)})`)
                  .join(", ") || "Sin responsables"}
              </p>
              {detail.readiness && (
                <p>
                  Clasificación: {classificationLabel(detail.readiness.classificationStatus)} ·
                  Actualizado: {formatIso(detail.updatedAt)}
                </p>
              )}
            </Panel>
            <CaseApiDetailActions
              detail={detail}
              busy={busy}
              onBusyChange={setBusy}
              onSignedOut={() => signedOut("La sesión ha finalizado.")}
              onCaseUpdated={async () => {
                setDetail(await readCase(detail.id))
              }}
            />
            <ReadSection
              title="Referencias"
              rows={detail.references.map((item) => ({
                id: item.id,
                text: item.spaceCode
                  ? `${item.spaceCode} · ${item.originalReference}${item.isPrimary ? " (Principal)" : ""}`
                  : item.originalReference,
              }))}
            />
            <ReadSection
              title="Historial de responsabilidad"
              rows={detail.responsibilityHistory.map((item) => ({
                id: item.id,
                text: item.scope
                  ? `${scopeLabel(item.scope)}: ${item.holderName} · desde ${formatIso(item.startedAt)}${item.endedAt ? ` hasta ${formatIso(item.endedAt)}` : " (Vigente)"}`
                  : item.holderName,
              }))}
            />
            <ReadSection
              title="Incidencias"
              rows={detail.incidences.map((item) => ({
                id: item.id,
                text: item.incidenceKind
                  ? `[${item.status ?? "open"}] ${item.incidenceKind}: ${item.summary}`
                  : item.summary,
              }))}
            />
            <ReadSection
              title="Referencias documentales"
              rows={detail.institutionalDocuments.map((item) => ({
                id: item.id,
                text: item.documentKind
                  ? `${item.documentKind} · ${item.externalReference}`
                  : item.externalReference,
              }))}
            />
          </>
        ) : (
          <>
            <Heading level={1}>Localizar expedientes</Heading>
            <Panel>
              <form
                onSubmit={(event) => {
                  event.preventDefault()
                  const filters = currentFilters()
                  if (filters) void loadPage(query.trim(), 1, filters)
                }}
              >
                <div className="form-body">
                  <label htmlFor="case-reference">Referencia del expediente</label>
                  <input
                    id="case-reference"
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    maxLength={256}
                    disabled={busy}
                  />
                  <details>
                    <summary>Filtros adicionales</summary>
                    <div className="form-body">
                      <TextField
                        label="Espacio de identificación"
                        value={spaceCode}
                        maxLength={80}
                        onChange={(event) => setSpaceCode(event.target.value)}
                        disabled={busy}
                      />
                      <SelectField
                        label="Cobertura de responsables"
                        value={unassigned}
                        onChange={(event) =>
                          setUnassigned(event.target.value as "all" | "true" | "false")
                        }
                        options={[
                          { value: "all", label: "Todos" },
                          { value: "true", label: "Con ámbito por asignar" },
                          { value: "false", label: "Con ambos ámbitos asignados" },
                        ]}
                      />
                      <SelectField
                        label="Clasificación"
                        value={classification}
                        onChange={(event) =>
                          setClassification(
                            event.target.value as "all" | ClassificationCode | "unclassified",
                          )
                        }
                        options={[
                          { value: "all", label: "Todas" },
                          { value: "ordinary", label: "Circuito ordinario" },
                          { value: "special_route", label: "Ruta especial" },
                          { value: "unclassified", label: "Sin clasificar" },
                        ]}
                      />
                      <TextField
                        label="Titular vigente (UUID)"
                        value={holderId}
                        onChange={(event) => setHolderId(event.target.value)}
                        disabled={busy}
                      />
                    </div>
                  </details>
                </div>
                <div className="form-footer">
                  <Button type="submit" disabled={busy}>
                    Buscar
                  </Button>
                </div>
              </form>
            </Panel>
            {results && (
              <Panel>
                <p role="status">
                  {results.total === 0
                    ? "No se encontraron expedientes."
                    : `Resultados: ${results.total}`}
                </p>
                <table>
                  <thead>
                    <tr>
                      <th scope="col">Referencia</th>
                      <th scope="col">Responsable vigente</th>
                      <th scope="col">Acción</th>
                    </tr>
                  </thead>
                  <tbody>
                    {results.data.map((item) => (
                      <tr key={item.id}>
                        <td>{referenceOf(item)}</td>
                        <td>
                          {item.currentHolders
                            .map((holder) => holder.displayName)
                            .join(", ") || "Sin responsables"}
                        </td>
                        <td>
                          <Button
                            variant="quiet"
                            disabled={busy}
                            onClick={() => void openCase(item.id)}
                          >
                            Ver expediente
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {results.page > 1 && (
                  <Button onClick={() => void loadPage(submitted, results.page - 1)}>
                    Anterior
                  </Button>
                )}
                {results.page * results.limit < results.total && (
                  <Button onClick={() => void loadPage(submitted, results.page + 1)}>
                    Siguiente
                  </Button>
                )}
              </Panel>
            )}
          </>
        )}
      </main>
    </div>
  )
}

function ReadSection({
  title,
  rows,
}: {
  title: string
  rows: { id: string; text: string }[]
}) {
  if (!rows.length) return null
  return (
    <Panel>
      <Heading level={2}>{title}</Heading>
      <ul>
        {rows.map((row) => (
          <li key={row.id}>{row.text}</li>
        ))}
      </ul>
    </Panel>
  )
}
