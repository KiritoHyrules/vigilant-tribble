import { expect, test, type Page, type Route } from "@playwright/test"
import { randomUUID } from "node:crypto"

type Handler = (route: Route, url: URL, method: string) => Promise<void> | void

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
  await page.goto("/?access=real&area=operations")
  await expect(page.getByRole("heading", { name: "Mantenimiento operacional", level: 1 })).toBeVisible()
}

test("opens, verifies and closes an intervention without claiming recovery", async ({ page }) => {
  const id = randomUUID()
  const intervention = {
    id,
    reason: "Revisión sintética",
    scope: "API de prueba",
    observedMode: "degraded",
    status: "open",
    openedAt: "2026-01-01T12:00:00.000Z",
    closedAt: null as string | null,
    outcome: null as string | null,
  }
  const verifications: unknown[] = []
  const base = "/api/v1/operations/interventions"

  await signedInApi(page, (route, url, method) => {
    if (url.pathname === base && method === "POST") {
      expect(route.request().postDataJSON()).toEqual({ reason: "Revisión sintética", scope: "API de prueba", observedMode: "degraded" })
      return route.fulfill({ status: 201, json: intervention })
    }
    if (url.pathname === `${base}/${id}/verifications` && method === "POST") {
      expect(route.request().postData() ?? "").toBe("")
      const check = { id: randomUUID(), recordedAt: "2026-01-01T12:05:00.000Z", foundationVisible: true, auditVisible: true }
      verifications.push(check)
      return route.fulfill({ status: 201, json: check })
    }
    if (url.pathname === `${base}/${id}/close` && method === "POST") {
      Object.assign(intervention, { status: "closed", closedAt: "2026-01-01T12:10:00.000Z", outcome: "partial" })
      return route.fulfill({ json: intervention })
    }
    if (url.pathname === `${base}/${id}` && method === "GET") {
      return route.fulfill({ json: { intervention, verifications } })
    }
    throw new Error(`Unexpected API request: ${method} ${url.pathname}`)
  })

  await page.getByLabel("Motivo").fill("Revisión sintética")
  await page.getByLabel("Alcance").fill("API de prueba")
  await page.getByLabel("Modo operacional observado").selectOption("degraded")
  await page.getByRole("button", { name: "Abrir intervención" }).click()
  await expect(page.getByText("Intervención registrada.")).toBeVisible()
  await expect(page.getByText(id)).toBeVisible()

  await page.getByRole("button", { name: "Registrar chequeo" }).click()
  await expect(page.getByText("Chequeo local registrado.")).toBeVisible()
  await expect(page.getByText("Último chequeo: conforme.")).toBeVisible()

  await page.getByRole("button", { name: "Cerrar intervención" }).click()
  await expect(page.getByText(/El cierre no certifica la recuperación del sistema/)).toBeVisible()
  await expect(page.getByText("Chequeos locales conformes; operación no certificada")).toBeVisible()
  await expect(page.getByRole("button", { name: "Registrar chequeo" })).toHaveCount(0)
  await expect(page.getByText(/Recuperación comprobada/)).toHaveCount(0)
})

test("maps denial, conflict and audit unavailability without exposing data", async ({ page }) => {
  const denied = randomUUID()
  const closed = randomUUID()
  await signedInApi(page, (route, url, method) => {
    if (url.pathname.endsWith(`/${denied}`)) return route.fulfill({ status: 403, json: { message: "Forbidden" } })
    if (url.pathname.endsWith(`/${closed}`)) {
      return route.fulfill({
        json: {
          intervention: { id: closed, reason: "r", scope: "s", observedMode: "unknown", status: "open", openedAt: "2026-01-01T12:00:00.000Z", closedAt: null, outcome: null },
          verifications: [],
        },
      })
    }
    if (url.pathname.endsWith(`/${closed}/close`)) return route.fulfill({ status: 409, json: {} })
    if (url.pathname === "/api/v1/operations/interventions" && method === "POST") return route.fulfill({ status: 503, json: {} })
    throw new Error(`Unexpected API request: ${method} ${url.pathname}`)
  })

  await page.getByLabel("Identificador de la intervención").fill("not-a-uuid")
  await page.getByRole("button", { name: "Consultar" }).click()
  await expect(page.getByText("Ingresa un identificador de intervención válido.")).toBeVisible()

  await page.getByLabel("Identificador de la intervención").fill(denied)
  await page.getByRole("button", { name: "Consultar" }).click()
  await expect(page.getByText("No tienes permiso sobre esta intervención o no está disponible.")).toBeVisible()

  await page.getByLabel("Motivo").fill("Motivo")
  await page.getByLabel("Alcance").fill("Alcance")
  await page.getByRole("button", { name: "Abrir intervención" }).click()
  await expect(page.getByText("El registro de auditoría no está disponible. La operación no se registró.")).toBeVisible()

  await page.getByLabel("Identificador de la intervención").fill(closed)
  await page.getByRole("button", { name: "Consultar" }).click()
  await page.getByRole("button", { name: "Cerrar intervención" }).click()
  await expect(page.getByText("La intervención ya está cerrada.")).toBeVisible()
})

test("expired session returns to sign-in", async ({ page }) => {
  let session = true
  await page.route("**/api/v1/**", (route) => {
    const url = new URL(route.request().url())
    if (url.pathname === "/api/v1/auth/session") return session ? route.fulfill({ json: { id: randomUUID(), roles: ["support"] } }) : route.fulfill({ status: 401 })
    session = false
    return route.fulfill({ status: 401 })
  })
  await page.goto("/?access=real&area=operations")
  await page.getByLabel("Identificador de la intervención").fill(randomUUID())
  await page.getByRole("button", { name: "Consultar" }).click()
  await expect(page.getByRole("button", { name: "Iniciar sesión" })).toBeVisible()
  await expect(page.getByText("La sesión ha finalizado.")).toBeVisible()
})
