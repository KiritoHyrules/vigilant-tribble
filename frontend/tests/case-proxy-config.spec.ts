import { expect, test } from "@playwright/test"
import { resolveConfig } from "vite"

test("the case API proxy is opt-in, development-only, and loopback-only", async () => {
  const previousPort = process.env.TRASU_DEV_API_PORT
  try {
    delete process.env.TRASU_DEV_API_PORT
    const disabled = await resolveConfig({}, "serve")
    expect(disabled.server.proxy?.["/api/v1/"]).toBeUndefined()

    process.env.TRASU_DEV_API_PORT = "3018"
    const dev = await resolveConfig({}, "serve")
    expect(dev.server.host).toBe("127.0.0.1")
    expect(dev.server.proxy?.["/api/v1/"]).toBeDefined()

    const preview = await resolveConfig({}, "serve", "production", "production", true)
    expect(preview.preview.proxy?.["/api/v1/"]).toBeUndefined()
  } finally {
    if (previousPort === undefined) delete process.env.TRASU_DEV_API_PORT
    else process.env.TRASU_DEV_API_PORT = previousPort
  }
})

test("a wildcard host override cannot expose the case API proxy", async () => {
  const previousPort = process.env.TRASU_DEV_API_PORT
  process.env.TRASU_DEV_API_PORT = "3018"
  try {
    await expect(resolveConfig({ server: { host: "0.0.0.0" } }, "serve"))
      .rejects.toThrow(/loopback/i)
  } finally {
    if (previousPort === undefined) delete process.env.TRASU_DEV_API_PORT
    else process.env.TRASU_DEV_API_PORT = previousPort
  }
})
