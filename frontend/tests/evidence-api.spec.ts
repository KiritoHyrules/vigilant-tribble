import { expect, test, type Page, type Route } from "@playwright/test"
import { randomUUID } from "node:crypto"

type Handler = (route: Route, url: URL, method: string) => Promise<void> | void

const base = "/api/v1/audit/events"

async function signedInApi(page: Page, handler: Handler) {
  await page.route("**/api/v1/**", async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    const method = request.method()
    if (url.pathname === "/api/v1/auth/session") return route.fulfill({ json: { id: randomUUID(), roles: ["auditor"] } })
    if (url.pathname === "/api/v1/auth/logout") return route.fulfill({ status: 204 })
    await handler(route, url, method)
  })
  await page.goto("/?access=real&area=evidence")
  await expect(page.getByRole("heading", { name: "Evidencia de auditoría", level: 1 })).toBeVisible()
}

async function consult(page: Page, id: string) {
  await page.getByLabel("Identificador del evento").fill(id)
  await page.getByRole("button", { name: "Consultar" }).click()
}

test("reads one exact event and never requests a listing", async ({ page }) => {
  const id = randomUUID()
  const caseId = randomUUID()
  const requested: string[] = []
  await signedInApi(page, (route, url, method) => {
    requested.push(`${method} ${url.pathname}${url.search}`)
    if (url.pathname === `${base}/${id}` && method === "GET") {
      return route.fulfill({
        headers: { "Cache-Control": "no-store" },
        json: {
          id,
          correlationId: randomUUID(),
          actorId: randomUUID(),
          emitterCode: "cases_service",
          action: "responsibility:assign",
          resourceType: "responsibility",
          resourceId: randomUUID(),
          caseId,
          scopeKey: "analysis",
          kind: "success",
          resultCode: "success",
          occurredAt: "2026-01-01T12:00:00.000Z",
          recordedAt: "2026-01-01T12:00:00.100Z",
          beforeData: null,
          afterData: { holderId: "synthetic-holder" },
          correctsId: null,
        },
      })
    }
    throw new Error(`Unexpected API request: ${method} ${url.pathname}`)
  })

  await expect(page.getByText(/Cada consulta queda registrada a tu nombre/)).toBeVisible()
  await consult(page, id)
  await expect(page.getByRole("heading", { name: "responsibility:assign", level: 2 })).toBeVisible()
  await expect(page.getByText(caseId)).toBeVisible()
  await expect(page.getByText("synthetic-holder")).toBeVisible()
  await expect(page.getByText("Datos anteriores")).toHaveCount(0)
  expect(requested).toEqual([`GET ${base}/${id}`])
})

test("rejects malformed identifiers locally", async ({ page }) => {
  await signedInApi(page, (_route, url, method) => {
    throw new Error(`Unexpected API request: ${method} ${url.pathname}`)
  })
  await consult(page, "not-an-id")
  await expect(page.getByRole("alert")).toContainText("Ingresa un identificador de evento válido.")
})

test("answers denied and missing events alike and shows nothing on audit failure", async ({ page }) => {
  const denied = randomUUID()
  const missing = randomUUID()
  const unavailable = randomUUID()
  await signedInApi(page, (route, url) => {
    if (url.pathname === `${base}/${denied}`) return route.fulfill({ status: 403, json: { statusCode: 403, message: "Forbidden" } })
    if (url.pathname === `${base}/${missing}`) return route.fulfill({ status: 404, json: { statusCode: 404, message: "Not Found" } })
    if (url.pathname === `${base}/${unavailable}`) return route.fulfill({ status: 503, json: { statusCode: 503 } })
    throw new Error(`Unexpected API request: ${url.pathname}`)
  })

  await consult(page, denied)
  const deniedText = await page.getByRole("alert").textContent()
  await consult(page, missing)
  await expect(page.getByRole("alert")).toHaveText(deniedText ?? "")
  await consult(page, unavailable)
  await expect(page.getByRole("alert")).toContainText("No se mostró ningún dato.")
  await expect(page.getByRole("heading", { level: 2 })).toHaveText(["Consultar evento"])
})

test("expired session returns to sign-in", async ({ page }) => {
  await signedInApi(page, (route) => route.fulfill({ status: 401, json: { statusCode: 401 } }))
  await consult(page, randomUUID())
  await expect(page.getByRole("heading", { name: "Accede a la evidencia" })).toBeVisible()
  await expect(page.getByRole("alert")).toContainText("La sesión ha finalizado.")
})
