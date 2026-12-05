import { expect, test } from "@playwright/test"
import { randomUUID } from "node:crypto"
import { openCaseDetail } from "./support/case-navigation"

test("uses the API for sign-in, search, detail and logout", async ({ page }) => {
  const id = randomUUID()
  const record = {
    id,
    operationalSummary: "Resumen sintético de prueba",
    classificationCode: "ordinary",
    updatedAt: "2026-01-01T12:00:00.000Z",
    primaryReference: { originalReference: "SYNTHETIC-CASE-01" },
    currentHolders: [{ displayName: "Analista de prueba", scope: "analyst" }],
  }
  let signedIn = false
  await page.route("**/api/v1/**", async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    if (request.method() === "POST") {
      expect(request.headers()["x-trasu-csrf"]).toBe("1")
    }
    if (url.pathname === "/api/v1/auth/login" && request.method() === "POST") {
      expect(request.postDataJSON()).toEqual({
        login: "synthetic-g2",
        password: "only-for-this-test",
      })
      signedIn = true
      return route.fulfill({ status: 204 })
    }
    if (!signedIn) return route.fulfill({ status: 401 })
    if (url.pathname === "/api/v1/auth/session") {
      return route.fulfill({ json: { id, roles: ["analyst"] } })
    }
    if (url.pathname === "/api/v1/cases") {
      expect(url.searchParams.get("reference")).toBe("SYNTHETIC")
      return route.fulfill({ json: { data: [record], total: 1, page: 1, limit: 25 } })
    }
    if (url.pathname === `/api/v1/cases/${id}`) {
      return route.fulfill({
        json: {
          ...record,
          references: [],
          responsibilityHistory: [],
          incidences: [],
          institutionalDocuments: [],
        },
      })
    }
    if (url.pathname === "/api/v1/auth/logout" && request.method() === "POST") {
      signedIn = false
      return route.fulfill({ status: 204 })
    }
    throw new Error(`Unexpected API request: ${request.method()} ${url.pathname}`)
  })

  await page.goto("/")
  await expect(page.locator(".portal-root .access-page")).toBeVisible()
  await page.getByLabel("Usuario", { exact: true }).fill("synthetic-g2")
  await page.getByLabel("Contraseña", { exact: true }).fill("only-for-this-test")
  await page.getByRole("button", { name: "Iniciar sesión" }).click()
  await expect(page.locator(".portal-root .app-experience .app-shell")).toBeVisible()
  await expect(page.locator(".workspace > .page")).toBeVisible()
  if (test.info().project.name === "mobile") {
    await page.getByRole("button", { name: "Abrir navegación" }).click()
  }
  const navigation = page.getByRole("navigation", { name: "Navegación principal" })
  await expect(navigation.getByRole("button", { name: "Localizar expedientes" })).toBeVisible()
  await expect(navigation.getByRole("button", { name: /Intervenciones técnicas/ })).toBeDisabled()
  if (test.info().project.name === "mobile") {
    await navigation.getByRole("button", { name: "Localizar expedientes" }).click()
  }
  await page.getByLabel("Referencia del expediente").fill("SYNTHETIC")
  await page.getByRole("button", { name: "Buscar" }).click()
  await openCaseDetail(page, record.primaryReference.originalReference)
  await expect(page.getByText(record.operationalSummary)).toBeVisible()
  await page.getByRole("button", { name: "Cerrar sesión", exact: true }).click()
  await expect(page.getByRole("button", { name: "Iniciar sesión" })).toBeVisible()
  expect(signedIn).toBe(false)
})
