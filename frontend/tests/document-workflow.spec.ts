import { expect, test, type Page } from "@playwright/test"

const caseId = "6dc74b41-74de-4462-8e0f-812ff28f6d7a"
const projectId = "be093452-05ef-46ce-91f8-385a58696aa0"
const versionId = "a04784bd-3322-4bb0-bc63-cf8d4ebc4200"
const sha256 = "01".repeat(32)
const identity = { caseId, projectId, versionId, sha256, editRevision: 0 }
const projectsPath = `/api/v1/cases/${caseId}/document-projects`
const versionPath = `${projectsPath}/${projectId}/versions/${versionId}`
const pdf = { name: "documento.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.7\n%%EOF\n") }
const metadata = {
  id: versionId,
  projectId,
  authorId: caseId,
  versionNumber: 1,
  registeredAt: "2026-12-04T10:00:00Z",
  submittedAt: null,
  editRevision: 0,
  sha256,
}
const submitted = { ...metadata, submittedAt: metadata.registeredAt, pdfBase64: pdf.buffer.toString("base64") }
const fixture = "/tests/fixtures/document-workflow.html"

async function readOnly(page: Page, result = submitted) {
  const methods: string[] = []
  await page.route("**/api/v1/cases/**", async (route) => {
    const { pathname } = new URL(route.request().url())
    methods.push(route.request().method())
    if (pathname === versionPath && route.request().method() === "GET") {
      await route.fulfill({ json: result })
    } else {
      await route.fulfill({ status: 405 })
    }
  })
  return methods
}

for (const [mode, heading, unavailable] of [
  [
    "review",
    "Revisión de versión",
    "El registro de decisiones y observaciones",
  ],
  [
    "subsanation",
    "Subsanar observaciones",
    "El registro de una versión subsanada",
  ],
] as const) {
  test(`${mode}: una consulta exacta denegada no presenta el flujo demo`, async ({
    page,
  }) => {
    const requests: string[] = []
    await page.route("**/api/v1/cases/**", async (route) => {
      const request = route.request()
      requests.push(`${request.method()} ${new URL(request.url()).pathname}`)
      await route.fulfill({ status: 404 })
    })
    await page.goto(`/tests/fixtures/document-workflow.html?${mode}`)
    await expect(
      page.getByRole("heading", { level: 1, name: heading }),
    ).toBeVisible()
    await expect(page.getByRole("alert")).toContainText(
      "La versión solicitada no está disponible.",
    )
    await expect(page.getByText(unavailable, { exact: false })).toBeVisible()
    await expect(
      page.getByRole("button", {
        name: /Emitir observaciones|Registrar conformidad|Revisar nueva versión|Descargar PDF/,
      }),
    ).toHaveCount(0)
    expect(requests).toEqual([
      `GET ${versionPath}`,
    ])
  })
}

test("registro: valida el PDF y bloquea envíos duplicados; acepta exactamente 10 MiB", async ({ page }) => {
  let writes = 0
  let release!: () => void
  const pending = new Promise<void>((resolve) => { release = resolve })
  await page.route(`**${projectsPath}`, async (route) => {
    writes++
    expect(route.request().method()).toBe("POST")
    expect(route.request().postDataBuffer()?.includes(Buffer.from('name="pdf"; filename="documento.pdf"'))).toBe(true)
    await pending
    await route.fulfill({ status: 201, json: metadata })
  })
  await page.goto(`${fixture}?register&wired`)
  const file = page.getByLabel("Archivo PDF (máximo 10 MiB)")
  const save = page.getByRole("button", { name: "Registrar proyecto documental" })
  for (const [invalid, message] of [
    [{ ...pdf, buffer: Buffer.alloc(0) }, "está vacío"],
    [{ ...pdf, name: "documento.txt" }, "formato PDF"],
    [{ ...pdf, buffer: Buffer.from("contenido simulado") }, "cabecera PDF"],
    [{ ...pdf, buffer: Buffer.alloc(10 * 1024 * 1024 + 1) }, "máximo de 10 MiB"],
  ] as const) {
    await file.setInputFiles(invalid)
    await expect(page.getByRole("alert")).toContainText(message)
    await expect(save).toBeDisabled()
  }
  const maxSize = Buffer.alloc(10 * 1024 * 1024, 0x20)
  pdf.buffer.copy(maxSize)
  await file.setInputFiles({ ...pdf, buffer: maxSize })
  await expect(save).toBeEnabled()
  await save.evaluate((button: HTMLButtonElement) => {
    button.click()
    button.form!.dispatchEvent(new SubmitEvent("submit", { cancelable: true, bubbles: true }))
  })
  try {
    await expect(page.getByRole("button", { name: "Guardando PDF…" })).toBeDisabled()
    await expect.poll(() => writes).toBe(1)
  } finally {
    release()
  }
  await expect(page.getByRole("status")).toContainText(versionId)
  expect(writes).toBe(1)
})

test("edición: conserva identidad y contador, informa conflicto y relee la nueva revisión", async ({ page }) => {
  let revision = 4
  const revisions: number[] = []
  await page.route("**/api/v1/cases/**", async (route) => {
    const request = route.request()
    const { pathname } = new URL(request.url())
    if (request.method() === "GET" && pathname === versionPath) {
      await route.fulfill({ json: { ...metadata, editRevision: revision, pdfBase64: submitted.pdfBase64 } })
    } else {
      expect(pathname).toBe(`${versionPath}/content`)
      expect(request.method()).toBe("PUT")
      const match = request.postData()?.match(/name="expectedRevision"\r\n\r\n(\d+)/)
      revisions.push(Number(match?.[1]))
      if (revisions.length === 1) {
        revision++
        await route.fulfill({ status: 409 })
      } else {
        revision++
        await route.fulfill({ json: { ...metadata, editRevision: revision } })
      }
    }
  })
  await page.goto(`${fixture}?edit&wired`)
  const file = page.getByLabel("Archivo PDF (máximo 10 MiB)")
  const save = page.getByRole("button", { name: "Editar PDF de esta versión" })
  await file.setInputFiles(pdf)
  await save.click()
  await expect(page.getByRole("alert")).toContainText("entró en conflicto")
  await page.getByRole("button", { name: "Actualizar" }).click()
  await file.setInputFiles(pdf)
  await save.click()
  await expect(page.getByRole("status").filter({ hasText: "PDF actualizado" })).toBeVisible()
  await expect(page.locator("dd").getByText("6", { exact: true })).toBeVisible()
  expect(revisions).toEqual([4, 5])
})

test("sin callbacks no hay escrituras y una versión sometida no se puede editar", async ({ page }) => {
  const methods = await readOnly(page)
  await page.goto(`${fixture}?register`)
  await page.getByLabel("Archivo PDF (máximo 10 MiB)").setInputFiles(pdf)
  await expect(page.getByRole("button", { name: "Registrar proyecto documental" })).toBeDisabled()
  await page.goto(`${fixture}?edit&wired`)
  await expect(page.getByRole("button", { name: "Descargar PDF original" })).toBeVisible()
  await expect(page.getByLabel("Archivo PDF (máximo 10 MiB)")).toHaveCount(0)
  await page.goto(`${fixture}?candidate`)
  await expect(page.getByRole("button", { name: "Preparar aprobación previa" })).toBeDisabled()
  await page.goto(`${fixture}?subsanation&candidate`)
  await page.getByLabel("Archivo PDF (máximo 10 MiB)").setInputFiles(pdf)
  await expect(page.getByRole("button", { name: "Preparar subsanación" })).toBeDisabled()
  expect(methods).toEqual(["GET", "GET", "GET"])
})

test("una consulta con huella distinta oculta también los formularios candidatos", async ({ page }) => {
  await readOnly(page, { ...submitted, sha256: "ff".repeat(32) })
  for (const mode of ["candidate", "subsanation&candidate"]) {
    await page.goto(`${fixture}?${mode}&wired`)
    await expect(page.getByRole("alert")).toContainText("no coincide con la referencia esperada")
    await expect(page.getByRole("button", { name: /^Preparar/ })).toHaveCount(0)
  }
})

for (const [mode, action, expected] of [
  ["", "Preparar aprobación previa", { stage: "reviewer", kind: "approve-prior" }],
  ["&vocal", "Preparar conformidad interna", { stage: "vocal", kind: "conform" }],
  ["", "Preparar observaciones", { stage: "reviewer", kind: "observe", foundation: "Completar el antecedente." }],
] as const) {
  test(`revisión: ${action.toLowerCase()} conserva la identidad exacta`, async ({ page }) => {
    const methods = await readOnly(page)
    await page.goto(`${fixture}?candidate&wired${mode}`)
    const button = page.getByRole("button", { name: action })
    await expect(button).toBeVisible()
    await expect(page.getByRole("button", { name: mode ? "Preparar aprobación previa" : "Preparar conformidad interna" })).toHaveCount(0)
    if (expected.kind === "observe") {
      await button.click()
      await expect(page.getByRole("alert")).toContainText("Ingresa la fundamentación")
      await page.getByLabel("Fundamentación de observaciones").fill(`  ${expected.foundation}  `)
    }
    await button.click()
    await expect(page.getByTestId("draft")).toBeVisible()
    expect(JSON.parse((await page.getByTestId("draft").textContent())!)).toEqual({
      version: identity,
      taskId: "review-72",
      ...expected,
    })
    expect(methods).toEqual(["GET"])
  })
}

test("subsanación: conserva referencias y PDF, presenta pendientes y no asigna sucesora", async ({ page }) => {
  const methods = await readOnly(page)
  await page.goto(`${fixture}?subsanation&candidate&wired`)
  const prepare = page.getByRole("button", { name: "Preparar subsanación" })
  await expect(prepare).toBeDisabled()
  await expect(page.getByRole("heading", { name: "Nueva versión sin numerar" })).toBeVisible()
  await page.getByLabel("Archivo PDF (máximo 10 MiB)").setInputFiles(pdf)
  await page.getByLabel("Tipo de atención · obs-42").selectOption("partial")
  await expect(page.getByText("Atención parcial: 1. Quedan aspectos pendientes.")).toBeVisible()
  await prepare.click()
  await expect(page.getByRole("alert")).toContainText("fundamenta cada atención declarada")
  await page.getByLabel("Fundamentación · obs-42").fill("Antecedente actualizado; falta justificar el alcance.")
  await prepare.click()
  await expect(page.getByTestId("draft")).toBeVisible()
  expect(JSON.parse((await page.getByTestId("draft").textContent())!)).toEqual({
    sourceVersion: identity,
    attention: [{ observationId: "obs-42", status: "partial", foundation: "Antecedente actualizado; falta justificar el alcance." }],
    pdf: { name: pdf.name, text: pdf.buffer.toString() },
  })
  expect(methods).toEqual(["GET"])
})
