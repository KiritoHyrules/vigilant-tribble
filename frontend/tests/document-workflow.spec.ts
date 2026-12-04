import { expect, test } from "@playwright/test"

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
      "GET /api/v1/cases/6dc74b41-74de-4462-8e0f-812ff28f6d7a/document-projects/be093452-05ef-46ce-91f8-385a58696aa0/versions/a04784bd-3322-4bb0-bc63-cf8d4ebc4200",
    ])
  })
}
