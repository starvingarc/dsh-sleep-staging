/** Mount only on dsh's authenticated web listener. Tools never use an HTTP endpoint. */
import { readFile } from "node:fs/promises"
import { join } from "node:path"
import { install } from "./tools.js"
import { Runtime, validSession } from "./runtime.js"
import { check, InputError } from "./engine/recording.js"

export const inject = [
  "webServer",
  "connection",
  "profileContext",
  "tools",
  "attachments",
  "agentPresets",
  "systemPrompt",
]
const assets = {
  "/sleep": ["ui/index.html", "text/html; charset=utf-8"],
  "/sleep/app.css": ["ui/app.css", "text/css; charset=utf-8"],
  ...Object.fromEntries(
    ["app", "charts", "signals", "report"].map((name) => [
      "/sleep/" + name + ".js",
      ["ui/" + name + ".js", "text/javascript; charset=utf-8"],
    ]),
  ),
  "/sleep/previews.json": ["samples/previews.json", "application/json"],
  "/sleep/synthetic.npz": ["samples/synthetic.npz", "application/octet-stream"],
  "/sleep/signal.csv": ["samples/signal.csv", "text/csv; charset=utf-8"],
}
const allowed =
  /^\/sleep\/api\/(status|state|progress|pending|upload\/(?:csv|npz|edf|signal|synthetic)|prepare|select|filter|window|decision|consent|detail|compute|analyze|export\/(?:csv|md|measurements)|release)$/
const plainHeaders = {
  "Cache-Control": "no-store, private",
  "X-Content-Type-Options": "nosniff",
  "Cross-Origin-Resource-Policy": "same-origin",
  "Referrer-Policy": "no-referrer",
  "Content-Security-Policy":
    "default-src 'none'; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; img-src 'self' data: blob:; frame-ancestors 'self'; form-action 'none'; base-uri 'none'",
}
async function body(req) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    check(size <= 16384, "请求体过大。")
    chunks.push(chunk)
  }
  let args
  try {
    args = JSON.parse(Buffer.concat(chunks).toString("utf8"))
  } catch {}
  check(args && typeof args === "object" && !Array.isArray(args), "请求格式无效。")
  return args
}
export function apply(ctx) {
  const runtime = new Runtime(join(ctx.profileContext.dir, "sleep-staging", "used"))
  runtime.names = install(ctx, runtime)
  ctx.provide("sleepWorkbench", runtime)
  const handler = async (req, res) => {
    function send(code, data = "", mime = "application/json; charset=utf-8", extra = {}) {
      res.writeHead(code, { ...plainHeaders, "Content-Type": mime, ...extra })
      res.end(Buffer.isBuffer(data) || typeof data === "string" ? data : JSON.stringify(data))
    }
    try {
      // dsh 0.2.2 asks the route to check the request; 0.2.3+ admits it before
      // calling the handler, because registered routes require login by default.
      const rejected = ctx.connection.requestRejection?.(req)
      if (rejected) return send(rejected)
      const uri = req.url ?? ""
      if (req.method === "GET" && Object.hasOwn(assets, uri)) {
        const [path, mime] = assets[uri]
        const data = await readFile(new URL(path, import.meta.url))
        const download = /\.(csv|npz)$/.test(path)
          ? { "Content-Disposition": `attachment; filename="${path.split("/").pop()}"` }
          : {}
        return send(200, data, mime, download)
      }
      const match = uri.match(allowed)
      if (!match || req.method !== "POST") return send(404)
      // Browsers state an Origin on every POST. The desktop app checks the page
      // itself, then withholds Origin and Sec-Fetch-Site when it forwards the
      // request, so only a stated foreign source is refused here. The host has
      // already authenticated the request before it reaches this handler.
      const { origin, host, "sec-fetch-site": site } = req.headers
      const sid = req.headers["x-sleep-session"]
      if (
        !host ||
        (origin !== undefined && ![`http://${host}`, `https://${host}`].includes(origin)) ||
        (site !== undefined && site !== "same-origin") ||
        req.headers["x-sleep-client"] !== "workbench" ||
        !validSession(sid)
      )
        return send(403)
      const op = match[1],
        // The desktop app streams request bodies, so they may carry no length.
        // An upload states its own size, which is checked against the bytes.
        length = Number(req.headers["content-length"] ?? req.headers["x-sleep-size"])
      const file = /^upload\/(csv|edf|npz)$/.test(op)
      const expected = file ? "application/octet-stream" : "application/json"
      if (req.headers["content-type"]?.split(";")[0] !== expected) return send(415)
      // Use the same authenticated, same-origin POST as all other charts.
      // A missing stream cannot fail the tool or prevent the final state read.
      if (op === "progress") {
        const { callId } = await body(req)
        if (res.destroyed) return
        const stop = runtime.watch(sid, callId, (frame) => {
          if (res.destroyed || res.writableEnded) return
          if (!res.headersSent)
            res.writeHead(200, {
              ...plainHeaders,
              "Content-Type": "application/x-ndjson; charset=utf-8",
              "X-Accel-Buffering": "no",
            })
          if (frame) res.write(JSON.stringify(frame) + "\n")
          else res.end()
        })
        // A slow recording can keep producing valid frames. End on operation
        // completion or client disconnect, independently of wall-clock time.
        res.once("close", stop)
        return
      }
      const value = file
        ? await runtime.upload(req, length, sid, op)
        : await runtime.call(sid, op, await body(req))
      const mime =
        op === "export/csv"
          ? "text/csv; charset=utf-8"
          : op === "export/md"
            ? "text/markdown; charset=utf-8"
            : undefined
      send(200, value, mime)
    } catch (e) {
      if (res.headersSent || res.destroyed) return
      if (e instanceof InputError) send(e.status ?? 400, { error: e.message })
      else send(500, { error: "工作台未能完成请求，请检查安装目录和 dsh 连接。" })
    }
  }
  ctx.effect(() => {
    const stop = ctx.webServer.register({ kind: "prefix", path: "/sleep", handler })
    return () => {
      stop()
      void runtime.close()
    }
  }, "Sleep staging workspace")
}
