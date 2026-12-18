import { chromium } from "playwright-core"

export async function browser() {
  return chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || undefined })
}
export function redact(text) {
  return String(text)
    .replace(/https?:\/\/\S+/g, "[address]")
    .replace(/[A-Za-z0-9_-]{35,}/g, "[redacted]")
    .replace(/(sk-[\w-]+|token=.+)/gi, "[hidden]")
}
export function capture(page, errors) {
  page.on("pageerror", (e) => errors.push(redact(e.message).slice(0, 200)))
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(redact(m.text()).slice(0, 200))
  })
}
