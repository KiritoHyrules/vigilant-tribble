import { expect, type Page } from "@playwright/test"

export async function openCaseDetail(page: Page, reference: string) {
  const row = page.getByRole("row").filter({
    has: page.getByText(reference, { exact: true }),
  })

  await row.getByRole("button", { name: "Ver expediente", exact: true }).click()
  await expect(
    page.getByRole("heading", { name: reference, exact: true, level: 1 }),
  ).toBeFocused()
}
