import { expect, test, type Page, type Route } from "@playwright/test"
import { randomUUID } from "node:crypto"

type Handler = (route: Route, url: URL, method: string) => Promise<void> | void

const base = "/api/v1/exchanges"

async function signedInApi(page: Page, handler: Handler) {
  await page.route("**/api/v1/**", async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    const method = request.method()
    if (method === "POST") expect(request.headers()["x-trasu-csrf"]).toBe("1")
    if (url.pathname === "/api/v1/auth/session") return route.fulfill({ json: { id: randomUUID(), roles: ["support"] } })
    if (url.pathname === "/api/v1/auth/logout") return route.fulfill({ status: 204 })
    await handler(route, url, method)
  })
  await page.goto("/?access=real&area=exchanges")
  await expect(page.getByRole("heading", { name: "Intercambios", level: 1 })).toBeVisible()
}

function exchangeOf(input: { caseId: string; subjectId: string; targetCode: string; idempotencyKey: string }) {
  return {
    id: randomUUID(),
    ...input,
    subjectKind: "document_version",
    registeredAt: "2026-01-01T12:00:00.000Z",
    status: "registered",
    attempts: [] as Record<string, unknown>[],
    treatments: [] as Record<string, unknown>[],
  }
}

async function fillRegistration(page: Page, caseId: string, subjectId: string, targetCode = "synthetic-destination") {
  await page.getByLabel("Expediente", { exact: true }).fill(caseId)
  await page.getByLabel("Versión documental").fill(subjectId)
  await page.getByLabel("Código de destino").fill(targetCode)
}

test("registers, treats an unknown outcome and retries with the same key", async ({ page }) => {
  const caseId = randomUUID()
  const subjectId = randomUUID()
  let exchange: ReturnType<typeof exchangeOf> | undefined
  const outcomes = ["timeout", "confirmed"]

  await signedInApi(page, (route, url, method) => {
    if (url.pathname === base && method === "POST") {
      const body = route.request().postDataJSON() as Parameters<typeof exchangeOf>[0] & { subjectKind: string }
      expect(body).toMatchObject({ caseId, subjectId, subjectKind: "document_version", targetCode: "synthetic-destination" })
      expect(body.idempotencyKey).toMatch(/^ui:[0-9a-f-]{36}$/)
      exchange = exchangeOf(body)
      return route.fulfill({ status: 201, json: exchange })
    }
    if (!exchange) throw new Error("Exchange not registered")
    if (url.pathname === `${base}/${exchange.id}/attempts` && method === "POST") {
      const outcome = outcomes.shift() ?? "confirmed"
      const attempt = {
        id: randomUUID(),
        number: exchange.attempts.length + 1,
        startedAt: "2026-01-01T12:01:00.000Z",
        outcome,
        completedAt: "2026-01-01T12:01:01.000Z",
        confirmationReference: outcome === "confirmed" ? `simulated:${"a".repeat(64)}` : null,
        failureClassification: null,
      }
      exchange.attempts.push(attempt)
      exchange.status = outcome === "confirmed" ? "confirmed" : "unknown"
      return route.fulfill({ status: 201, json: attempt })
    }
    const last = exchange.attempts.at(-1)
    if (last && url.pathname === `${base}/${exchange.id}/attempts/${String(last.id)}/treatments` && method === "POST") {
      const body = route.request().postDataJSON() as { decision: string; note: string }
      expect(body).toEqual({ decision: "retry_authorized", note: "Sin acuse sintético" })
      exchange.treatments.push({ id: randomUUID(), attemptId: last.id, decidedAt: "2026-01-01T12:02:00.000Z", ...body })
      exchange.status = "retry_authorized"
      return route.fulfill({ status: 201, json: exchange.treatments.at(-1) })
    }
    if (url.pathname === `${base}/${exchange.id}` && method === "GET") return route.fulfill({ json: exchange })
    throw new Error(`Unexpected API request: ${method} ${url.pathname}`)
  })

  await expect(page.getByText(/no se contacta ninguna entidad externa/)).toBeVisible()
  await fillRegistration(page, caseId, subjectId)
  await page.getByRole("button", { name: "Registrar", exact: true }).click()
  await expect(page.getByText(/Registrar no es enviar/)).toBeVisible()

  await page.getByRole("button", { name: "Despachar" }).click()
  await expect(page.getByText(/Intento 1: resultado desconocido/)).toBeVisible()
  await expect(page.getByText(/Otro intento requiere un tratamiento autorizado/)).toBeVisible()
  await expect(page.getByRole("button", { name: /Despachar|Reintentar/ })).toHaveCount(0)

  await page.getByLabel("Tratamiento").selectOption("retry_authorized")
  await page.getByLabel("Condición observada").fill("Sin acuse sintético")
  await page.getByRole("button", { name: "Registrar tratamiento" }).click()
  await expect(page.getByText("Tratamiento registrado.")).toBeVisible()

  await page.getByRole("button", { name: "Reintentar con la misma clave" }).click()
  await expect(page.getByText(/Intento 2: confirmado \(simulado\)/)).toBeVisible()
  await expect(page.getByRole("button", { name: /Despachar|Reintentar/ })).toHaveCount(0)
  await expect(page.getByText(/Confirmado/).first()).toBeVisible()
})

test("resubmitting unchanged data reuses the key; editing it starts a new one", async ({ page }) => {
  const keys: string[] = []
  let failNext = true
  await signedInApi(page, (route, url, method) => {
    if (url.pathname === base && method === "POST") {
      const body = route.request().postDataJSON() as Parameters<typeof exchangeOf>[0]
      keys.push(body.idempotencyKey)
      if (failNext) {
        failNext = false
        return route.fulfill({ status: 503, json: { statusCode: 503 } })
      }
      return route.fulfill({ status: 200, json: exchangeOf(body) })
    }
    throw new Error(`Unexpected API request: ${method} ${url.pathname}`)
  })
  const caseId = randomUUID()
  await fillRegistration(page, caseId, randomUUID())
  await page.getByRole("button", { name: "Registrar", exact: true }).click()
  await expect(page.getByRole("alert")).toContainText("La operación no se registró.")
  await page.getByRole("button", { name: "Registrar", exact: true }).click()
  await expect(page.getByRole("heading", { name: "Intercambio", exact: true, level: 2 })).toBeVisible()
  expect(keys).toHaveLength(2)
  expect(keys[1]).toBe(keys[0])

  await page.getByRole("button", { name: "Volver" }).click()
  failNext = true
  await fillRegistration(page, caseId, randomUUID())
  await page.getByRole("button", { name: "Registrar", exact: true }).click()
  await expect(page.getByRole("alert")).toBeVisible()
  expect(keys[2]).not.toBe(keys[0])
})

test("maps conflicts, ineligible subjects and denials without exposing data", async ({ page }) => {
  const conflicted = randomUUID()
  const ineligible = randomUUID()
  await signedInApi(page, (route, url, method) => {
    if (url.pathname === base && method === "POST") {
      const body = route.request().postDataJSON() as { subjectId: string }
      if (body.subjectId === conflicted) return route.fulfill({ status: 409, json: { statusCode: 409 } })
      if (body.subjectId === ineligible) return route.fulfill({ status: 422, json: { statusCode: 422 } })
    }
    if (url.pathname.startsWith(`${base}/`) && method === "GET") return route.fulfill({ status: 403, json: { statusCode: 403 } })
    throw new Error(`Unexpected API request: ${method} ${url.pathname}`)
  })
  await fillRegistration(page, randomUUID(), conflicted)
  await page.getByRole("button", { name: "Registrar", exact: true }).click()
  await expect(page.getByRole("alert")).toContainText("ya se usó con otros datos")
  await fillRegistration(page, randomUUID(), ineligible)
  await page.getByRole("button", { name: "Registrar", exact: true }).click()
  await expect(page.getByRole("alert")).toContainText("no pueden intercambiarse")
  await fillRegistration(page, "not-a-case", randomUUID())
  await page.getByRole("button", { name: "Registrar", exact: true }).click()
  await expect(page.getByRole("alert")).toContainText("Revisa el expediente")
  await page.getByLabel("Identificador del intercambio").fill(randomUUID())
  await page.getByRole("button", { name: "Consultar" }).click()
  await expect(page.getByRole("alert")).toContainText("No tienes permiso")
  await expect(page.getByRole("heading", { name: "Intercambio", exact: true, level: 2 })).toHaveCount(0)
})

test("records a special-route referral without executing it", async ({ page }) => {
  const caseId = randomUUID()
  const id = randomUUID()
  await signedInApi(page, (route, url, method) => {
    if (url.pathname === "/api/v1/exchange-derivations" && method === "POST") {
      expect(route.request().postDataJSON()).toEqual({ caseId, destination: "Ruta especial sintética", reason: "Motivo ficticio" })
      return route.fulfill({ status: 201, json: { id, caseId, destination: "Ruta especial sintética", reason: "Motivo ficticio", registeredAt: "2026-01-01T12:00:00.000Z" } })
    }
    throw new Error(`Unexpected API request: ${method} ${url.pathname}`)
  })
  await page.getByLabel("Expediente derivado").fill(caseId)
  await page.getByLabel("Destino de la derivación").fill("Ruta especial sintética")
  await page.getByLabel("Motivo").fill("Motivo ficticio")
  await page.getByRole("button", { name: "Registrar derivación" }).click()
  await expect(page.getByText(/El sistema no ejecuta la ruta especial/)).toBeVisible()
  await expect(page.getByText(id)).toBeVisible()
})

test("expired session returns to sign-in", async ({ page }) => {
  await signedInApi(page, (route) => route.fulfill({ status: 401, json: { statusCode: 401 } }))
  await page.getByLabel("Identificador del intercambio").fill(randomUUID())
  await page.getByRole("button", { name: "Consultar" }).click()
  await expect(page.getByRole("heading", { name: "Accede a intercambios" })).toBeVisible()
  await expect(page.getByRole("alert")).toContainText("La sesión ha finalizado.")
})
