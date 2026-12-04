import { useState, type FormEvent } from "react"
import { ArrowRight, FilePlus2, ListFilter, Plus, Trash2 } from "lucide-react"
import {
  Alert,
  Badge,
  Button,
  DataTable,
  EmptyState,
  Heading,
  Panel,
  PanelHeader,
  SelectField,
  TextField,
  TextareaField,
} from "../../components/system"
import {
  incorporateCase,
  listCaseIntake,
  type ClassificationCode,
  type IncorporateCaseResult,
  type IncorporateInstitutionalDocInput,
  type IntakeListItem,
  type IntakeStatus,
} from "../../data/case-api"
import { SOURCE_KEY_PATTERN, describeApiError, formatIso, hasStatus } from "./formatters"

type IntakePageResult = Awaited<ReturnType<typeof listCaseIntake>>

export function CaseApiIncorporatePanel({
  busy,
  onBusyChange,
  onSignedOut,
  onOpenCase,
}: {
  busy: boolean
  onBusyChange: (next: boolean) => void
  onSignedOut: () => void
  onOpenCase: (caseId: string) => Promise<void>
}) {
  const [spaceCode, setSpaceCode] = useState("")
  const [originalReference, setOriginalReference] = useState("")
  const [classification, setClassification] = useState<"none" | ClassificationCode>("none")
  const [operationalSummary, setOperationalSummary] = useState("")
  const [concordanceKey, setConcordanceKey] = useState("")
  const [sourceKey, setSourceKey] = useState("ui-intake")
  const [docs, setDocs] = useState<IncorporateInstitutionalDocInput[]>([])
  const [error, setError] = useState("")
  const [outcome, setOutcome] = useState<IncorporateCaseResult | null>(null)

  const [intakeFilter, setIntakeFilter] = useState<"all" | IntakeStatus>("all")
  const [intakePage, setIntakePage] = useState<IntakePageResult | null>(null)
  const [intakeError, setIntakeError] = useState("")

  async function submitIncorporation(event: FormEvent) {
    event.preventDefault()
    if (busy) return
    if (!spaceCode.trim() || !originalReference.trim()) {
      setError("Completa el espacio de identificación y la referencia original.")
      return
    }
    if (!SOURCE_KEY_PATTERN.test(sourceKey.trim())) {
      setError("La clave de origen debe iniciar con letra o número (máx. 80 caracteres).")
      return
    }
    for (const doc of docs) {
      if (!doc.externalReference.trim() || !doc.documentKind.trim()) {
        setError("Cada documento recibido requiere referencia externa y tipo de documento.")
        return
      }
    }

    onBusyChange(true)
    setError("")
    setOutcome(null)
    try {
      const res = await incorporateCase({
        spaceCode: spaceCode.trim(),
        originalReference,
        ...(classification !== "none" ? { classificationCode: classification } : {}),
        ...(operationalSummary.trim()
          ? { operationalSummary: operationalSummary.trim() }
          : {}),
        ...(concordanceKey.trim() ? { concordanceKey: concordanceKey.trim() } : {}),
        sourceKind: "manual_entry",
        sourceKey: sourceKey.trim(),
        ...(docs.length > 0
          ? {
              institutionalDocuments: docs.map((item) => ({
                externalReference: item.externalReference,
                documentKind: item.documentKind.trim(),
                ...(item.summary?.trim() ? { summary: item.summary.trim() } : {}),
              })),
            }
          : {}),
      })
      setOutcome(res)
    } catch (reason) {
      if (hasStatus(reason, 401)) {
        onSignedOut()
        return
      }
      setError(describeApiError(reason, "No fue posible incorporar el expediente."))
    } finally {
      onBusyChange(false)
    }
  }

  async function loadIntake(page: number) {
    if (busy) return
    onBusyChange(true)
    setIntakeError("")
    try {
      const result = await listCaseIntake(
        page,
        intakeFilter === "all" ? undefined : intakeFilter,
      )
      setIntakePage(result)
    } catch (reason) {
      if (hasStatus(reason, 401)) {
        onSignedOut()
        return
      }
      setIntakeError(describeApiError(reason, "No fue posible consultar los ingresos."))
    } finally {
      onBusyChange(false)
    }
  }

  const intakeRows =
    intakePage?.data.map((item: IntakeListItem) => [
      item.spaceCode,
      item.originalReference,
      <Badge
        key={`${item.id}-status`}
        tone={
          item.status === "confirmed"
            ? "green"
            : item.status === "unresolved"
              ? "amber"
              : "neutral"
        }
      >
        {item.status}
      </Badge>,
      item.detail ?? "—",
      formatIso(item.receivedAt),
      item.caseId ? (
        <Button
          key={`${item.id}-open`}
          variant="quiet"
          icon={<ArrowRight size={15} />}
          disabled={busy}
          onClick={() => void onOpenCase(item.caseId!)}
        >
          Ver expediente
        </Button>
      ) : (
        "Sin expediente"
      ),
    ]) ?? []

  return (
    <>
      <Heading level={1}>Incorporar expediente e ingresos</Heading>
      <div className="form-layout">
        <Panel className="form-panel">
          <PanelHeader
            eyebrow="BE-007b · Ingreso"
            title="Incorporar expediente"
            description="La referencia original se conserva sin recortar espacios ni normalizar texto; referencias mayores a 256 bytes UTF-8 o espacios desconocidos quedan en ingreso no resuelto (202)."
          />
          <form onSubmit={(event) => void submitIncorporation(event)}>
            <div className="form-body">
              <TextField
                label="Código del espacio de identificación"
                placeholder="Ej. trasu_demo"
                value={spaceCode}
                maxLength={80}
                onChange={(event) => {
                  setSpaceCode(event.target.value)
                  setError("")
                }}
                disabled={busy}
              />
              <TextField
                label="Referencia institucional original"
                placeholder="Ej. EXP-2026-001"
                value={originalReference}
                maxLength={4096}
                onChange={(event) => {
                  setOriginalReference(event.target.value)
                  setError("")
                }}
                disabled={busy}
              />
              <SelectField
                label="Clasificación operativa"
                value={classification}
                onChange={(event) =>
                  setClassification(event.target.value as "none" | ClassificationCode)
                }
                options={[
                  { value: "none", label: "Sin clasificación (genera incidencia)" },
                  { value: "ordinary", label: "Circuito ordinario" },
                  { value: "special_route", label: "Ruta especial" },
                ]}
              />
              <TextareaField
                label="Resumen operativo (opcional)"
                rows={3}
                maxLength={1000}
                value={operationalSummary}
                onChange={(event) => setOperationalSummary(event.target.value)}
                disabled={busy}
              />
              <TextField
                label="Huella de concordancia (opcional)"
                value={concordanceKey}
                maxLength={256}
                onChange={(event) => setConcordanceKey(event.target.value)}
                disabled={busy}
              />
              <TextField
                label="Clave de origen"
                value={sourceKey}
                maxLength={80}
                onChange={(event) => setSourceKey(event.target.value)}
                disabled={busy}
              />

              <div>
                <div className="results-heading">
                  <span>Referencias documentales recibidas ({docs.length})</span>
                  <Button
                    variant="secondary"
                    icon={<Plus size={15} />}
                    disabled={busy || docs.length >= 50}
                    onClick={() =>
                      setDocs((current) => [
                        ...current,
                        { externalReference: "", documentKind: "", summary: "" },
                      ])
                    }
                  >
                    Añadir documento
                  </Button>
                </div>
                {docs.map((doc, index) => (
                  <Panel key={index} className="detail-section">
                    <div className="form-body">
                      <TextField
                        label={`Referencia externa #${index + 1}`}
                        value={doc.externalReference}
                        maxLength={256}
                        onChange={(event) =>
                          setDocs((current) =>
                            current.map((item, i) =>
                              i === index
                                ? { ...item, externalReference: event.target.value }
                                : item,
                            ),
                          )
                        }
                        disabled={busy}
                      />
                      <TextField
                        label={`Tipo documental #${index + 1}`}
                        value={doc.documentKind}
                        maxLength={120}
                        onChange={(event) =>
                          setDocs((current) =>
                            current.map((item, i) =>
                              i === index
                                ? { ...item, documentKind: event.target.value }
                                : item,
                            ),
                          )
                        }
                        disabled={busy}
                      />
                      <TextField
                        label={`Resumen documental #${index + 1} (opcional)`}
                        value={doc.summary ?? ""}
                        maxLength={1000}
                        onChange={(event) =>
                          setDocs((current) =>
                            current.map((item, i) =>
                              i === index ? { ...item, summary: event.target.value } : item,
                            ),
                          )
                        }
                        disabled={busy}
                      />
                      <Button
                        variant="quiet"
                        icon={<Trash2 size={15} />}
                        disabled={busy}
                        onClick={() =>
                          setDocs((current) => current.filter((_, i) => i !== index))
                        }
                      >
                        Quitar documento #{index + 1}
                      </Button>
                    </div>
                  </Panel>
                ))}
              </div>

              {error && (
                <Alert tone="error" title="No se completó la incorporación">
                  {error}
                </Alert>
              )}

              {outcome && (
                <Alert
                  tone={outcome.outcome === "confirmed" ? "success" : "info"}
                  title={
                    outcome.outcome === "confirmed"
                      ? "Expediente incorporado"
                      : "Ingreso conservado sin resolver (202)"
                  }
                >
                  {outcome.outcome === "confirmed" ? (
                    <>
                      Ingreso {outcome.intakeId} confirmado con expediente {outcome.caseId}.{" "}
                      {outcome.incidenceId &&
                        `Se registró incidencia por clasificación ausente (${outcome.incidenceId}).`}
                    </>
                  ) : (
                    <>
                      Ingreso {outcome.intakeId} persistido sin crear expediente:{" "}
                      {outcome.reason ?? "referencia no confirmable"} (incidencia{" "}
                      {outcome.incidenceId}).
                    </>
                  )}
                </Alert>
              )}
              {outcome?.caseId && (
                <Button
                  variant="secondary"
                  icon={<ArrowRight size={15} />}
                  disabled={busy}
                  onClick={() => void onOpenCase(outcome.caseId!)}
                >
                  Ver expediente incorporado
                </Button>
              )}
            </div>
            <div className="form-footer">
              <Button type="submit" icon={<FilePlus2 size={16} />} disabled={busy}>
                Incorporar expediente
              </Button>
            </div>
          </form>
        </Panel>

        <Panel className="form-context">
          <PanelHeader
            eyebrow="Registro de ingresos"
            title="Consultar ingresos"
            description="Consulta autorizada de ingresos confirmados, duplicados, colisiones o no resueltos."
          />
          <div className="form-body">
            <SelectField
              label="Estado de ingreso"
              value={intakeFilter}
              onChange={(event) =>
                setIntakeFilter(event.target.value as "all" | IntakeStatus)
              }
              options={[
                { value: "all", label: "Todos los estados" },
                { value: "confirmed", label: "Confirmado" },
                { value: "unresolved", label: "No resuelto" },
                { value: "duplicate", label: "Duplicado" },
                { value: "collision", label: "Colisión" },
              ]}
            />
            <Button
              variant="secondary"
              icon={<ListFilter size={16} />}
              disabled={busy}
              onClick={() => void loadIntake(1)}
            >
              Consultar ingresos
            </Button>
            {intakeError && (
              <Alert tone="error" title="Consulta de ingresos denegada o no disponible">
                {intakeError}
              </Alert>
            )}
          </div>
        </Panel>
      </div>

      {intakePage && (
        <Panel className="worklist-panel">
          <PanelHeader
            title="Ingresos registrados"
            action={<span className="result-count">{intakePage.total} registros</span>}
          />
          {intakeRows.length > 0 ? (
            <div className="request-table">
              <DataTable
                columns={[
                  "Espacio",
                  "Referencia original",
                  "Estado",
                  "Detalle",
                  "Fecha",
                  "Expediente",
                ]}
                rows={intakeRows}
              />
              <div className="page-actions">
                {intakePage.page > 1 && (
                  <Button
                    variant="secondary"
                    disabled={busy}
                    onClick={() => void loadIntake(intakePage.page - 1)}
                  >
                    Anterior ingresos
                  </Button>
                )}
                {intakePage.page * intakePage.limit < intakePage.total && (
                  <Button
                    variant="secondary"
                    disabled={busy}
                    onClick={() => void loadIntake(intakePage.page + 1)}
                  >
                    Siguiente ingresos
                  </Button>
                )}
              </div>
            </div>
          ) : (
            <EmptyState
              title="Sin ingresos para este filtro"
              description="No se registraron ingresos visibles con los criterios seleccionados."
            />
          )}
        </Panel>
      )}
    </>
  )
}
