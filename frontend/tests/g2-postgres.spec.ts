import { expect, test } from "@playwright/test"
import { spawn, type ChildProcess } from "node:child_process"
import { get } from "node:http"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { openCaseDetail } from "./support/case-navigation"

const fixture = process.env.TRASU_G2_FIXTURE
const password = process.env.TRASU_G2_PASSWORD
const apiPort = process.env.TRASU_DEV_API_PORT
const backendDirectory = fileURLToPath(new URL("../../backend/", import.meta.url))

test.skip(process.env.TRASU_G2_E2E !== "1", "Requires a disposable PostgreSQL fixture and a loopback dev proxy.")

test("G2: authenticated Chrome reads real cases and keeps state across a backend restart", async ({ page, isMobile }, info) => {
  test.setTimeout(90_000)
  expect(fixture && password && apiPort).toBeTruthy()
  const { visible, hidden } = JSON.parse(fixture!) as { visible: string; hidden: string }
  const origin = `http://127.0.0.1:${apiPort}`
  let backend: ChildProcess | undefined

  function healthStatus(): Promise<number | "unreachable"> {
    return new Promise((resolve) => {
      const request = get(`${origin}/health`, (response) => {
        response.resume()
        resolve(response.statusCode ?? "unreachable")
      })
      request.on("error", () => resolve("unreachable"))
      request.setTimeout(2000, () => request.destroy())
    })
  }

  async function startBackend() {
    let startup = ""
    backend = spawn(process.execPath, ["dist/main.js"], {
      cwd: backendDirectory,
      env: { ...process.env, NODE_ENV: "development", PORT: apiPort, NO_COLOR: "1" },
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    })
    const child = backend
    for (const stream of [child.stdout, child.stderr]) {
      stream?.setEncoding("utf8").on("data", (chunk: string) => {
        startup = (startup + chunk).slice(-6000)
      })
    }
    let spawnFailed = false
    child.once("error", () => { spawnFailed = true })
    try {
      await expect.poll(async () => {
        if (spawnFailed || child.exitCode !== null) return "exited"
        return healthStatus()
      }, { timeout: 30_000 }).toBe(200)
    } catch (error) {
      const known = startup.match(/Variables de entorno inv[^:\n]*: [A-Z_, ]+|AUTH_ALLOW_LOCAL_HTTP requires[^\r\n]+|EADDRINUSE|ECONNREFUSED|MODULE_NOT_FOUND/)
      if (known) throw new Error(`Nest startup failed: ${known[0]}`, { cause: error })
      throw new Error(
        startup.includes("Nest application successfully started")
          ? "Nest reported successful startup but its loopback health endpoint did not respond."
          : "Nest did not report successful startup before the health deadline.",
        { cause: error },
      )
    }
  }

  async function stopBackend() {
    const child = backend
    backend = undefined
    if (!child || child.exitCode !== null) return
    await new Promise<void>((resolve, reject) => {
      child.once("exit", () => resolve())
      child.once("error", reject)
      child.kill()
    })
  }

  async function search() {
    await page.getByLabel("Referencia del expediente").fill("G2-SYNTHETIC")
    await page.getByRole("button", { name: "Buscar", exact: true }).click()
    await expect(page.getByText("G2-SYNTHETIC-VISIBLE", { exact: true })).toBeVisible()
    await expect(page.getByText("G2-SYNTHETIC-HIDDEN", { exact: true })).toHaveCount(0)
  }

  const captures = process.env.TRASU_G2_CAPTURES
  async function capture(name: string) {
    if (captures) await page.screenshot({ path: join(captures, `${info.project.name}-${name}.png`), animations: "disabled", fullPage: true })
  }

  try {
    if (captures) {
      await page.goto("/?access=demo")
      await page.getByRole("button", { name: "Acceder al sistema", exact: true }).click()
      await capture("original-login")
      await page.getByRole("button", { name: "Completar datos de prueba" }).click()
      await page.getByRole("button", { name: "Entrar a la demostración", exact: true }).click()
      await page.getByRole("button", { name: "Ahora no", exact: true }).click()
      if (isMobile) await page.getByRole("button", { name: "Abrir navegación" }).click()
      await page.getByRole("navigation", { name: "Navegación principal" })
        .getByRole("button", { name: "Localizar expedientes" }).click()
      await expect(page.getByRole("heading", { name: "Localizar expedientes", exact: true })).toBeVisible()
      await capture("original-workspace")
    }
    await startBackend()
    await page.goto("/")
    await expect(page.getByRole("button", { name: "Iniciar sesión" })).toBeVisible()
    await capture("connected-login")
    await page.getByLabel("Usuario", { exact: true }).fill("synthetic-g2")
    await page.getByLabel("Contraseña", { exact: true }).fill("not-the-fixture-password")
    const failedLogin = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/v1/auth/login")
    await page.getByRole("button", { name: "Iniciar sesión" }).click()
    expect((await failedLogin).status()).toBe(401)
    await expect(page.getByRole("alert")).toHaveText("Usuario o contraseña incorrectos.")
    await page.getByLabel("Contraseña", { exact: true }).fill(password!)
    const validLogin = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/v1/auth/login")
    await page.getByRole("button", { name: "Iniciar sesión" }).click()
    expect((await validLogin).status()).toBe(204)
    await expect(page.locator(".portal-root .app-shell")).toBeVisible()
    if (isMobile) {
      await page.getByRole("button", { name: "Abrir navegación" }).click()
      await expect(page.getByRole("button", { name: /Intervenciones técnicas/ })).toBeDisabled()
      await page.getByRole("navigation", { name: "Navegación principal" })
        .getByRole("button", { name: "Localizar expedientes" }).click()
    }
    await search()
    await capture("connected-workspace")
    await openCaseDetail(page, "G2-SYNTHETIC-VISIBLE")
    await expect(page.getByText("Resumen sintético G2")).toBeVisible()
    await capture("connected-detail")
    const denied = await page.request.get(`/api/v1/cases/${hidden}`)
    expect(denied.status()).toBe(404)
    expect(await denied.text()).not.toContain("Expediente fuera de alcance")
    await stopBackend()
    await page.getByRole("button", { name: "Volver a la búsqueda" }).click()
    await page.getByRole("button", { name: "Buscar", exact: true }).click()
    await expect(page.getByRole("alert")).toContainText("No fue posible completar la consulta.")
    await startBackend()
    await page.reload()
    await search()
    await openCaseDetail(page, "G2-SYNTHETIC-VISIBLE")
    await expect(page.getByText("Resumen sintético G2")).toBeVisible()
    expect((await page.request.get(`/api/v1/cases/${visible}`)).status()).toBe(200)
    await page.getByRole("button", { name: "Cerrar sesión", exact: true }).click()
    await expect(page.getByRole("button", { name: "Iniciar sesión" })).toBeVisible()
    expect((await page.request.get(`/api/v1/cases/${visible}`)).status()).toBe(401)
    await page.reload()
    await expect(page.getByRole("button", { name: "Iniciar sesión" })).toBeVisible()
  } finally {
    await stopBackend()
  }
})
