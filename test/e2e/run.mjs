/** Exercise exactly the packed archive in a disposable official dsh home.
 * The browser has no provider credentials. Do not load a developer .env here. */
import assert from "node:assert/strict"
import { spawn, execFileSync } from "node:child_process"
import { readFileSync, mkdirSync, rmSync, mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { resolve, join } from "node:path"
import { setTimeout as delay } from "node:timers/promises"
import { once } from "node:events"
import { fixture } from "./provider.mjs"
import { browser, capture, redact } from "./browser.mjs"

const root = resolve(import.meta.dirname, "../..")
const out = join(root, "dist/e2e")
const meta = JSON.parse(readFileSync(join(root, "package.json")))
const stem = meta.name + "-" + meta.version
const cli = join(import.meta.dirname, "node_modules/@deepseek-ai/dsh/lib/bin.js")
const qa = mkdtempSync(join(tmpdir(), "dsh-sleep-test-"))
const cwd = join(qa, "workspace")
const home = join(qa, "profile")
const env = {
  PATH: process.env.PATH,
  HOME: join(qa, "home"),
  DSH_HOME: home,
  NO_COLOR: "1",
  LANG: "zh_CN.UTF-8",
  DSH_TELEMETRY_DISABLED: "1",
  XDG_CACHE_HOME: join(qa, ".cache"),
  XDG_CONFIG_HOME: join(qa, ".config"),
}
for (const dir of [out, cwd, env.HOME, home]) mkdirSync(dir, { recursive: true, mode: 0o700 })
mkdirSync(join(env.HOME, "Documents"), { recursive: true })
mkdirSync(env.XDG_CONFIG_HOME, { recursive: true })
writeFileSync(join(env.XDG_CONFIG_HOME, "user-dirs.dirs"), 'XDG_DOCUMENTS_DIR="$HOME/Documents"\n')
const bundles = () =>
  JSON.parse(readFileSync(join(home, "profiles/web/package.json"))).dsh.profile.bundles
const profile = ["@deepseek-ai/dsh-base", "@deepseek-ai/dsh-web-app"]
const command = (...args) =>
  execFileSync(process.execPath, [cli, ...args], {
    cwd,
    env,
    stdio: ["ignore", "pipe", "pipe"],
    timeout: 90000,
    encoding: "utf8",
  })
const add = (path) => command("plugin", "--profile", "web", "add", path)
const remove = () => command("plugin", "--profile", "web", "remove", meta.name)
let child, b, p, provider
const errors = []
let log = ""
const shot = (name) => shotOf(p, name)
const shotOf = async (page, name) => {
  await delay(300)
  await page.screenshot({ path: join(out, "bundle-" + name + ".png") })
}
function start() {
  log = ""
  return new Promise((done, fail) => {
    child = spawn(
      process.execPath,
      [
        cli,
        "web",
        ...(provider ? ["--patch", provider.patch] : []),
        "--host",
        "127.0.0.1",
        "--no-open",
        "--port",
        "0",
      ],
      { cwd, env, stdio: ["ignore", "pipe", "pipe"] },
    )
    const timer = setTimeout(() => fail(Error("dsh readiness timeout")), 40000)
    function receive(chunk) {
      log = (log + chunk.toString().replace(/\x1b\[[0-9;]*m/g, "")).slice(-16000)
      const url = log.match(/http:\/\/127\.0\.0\.1:\d+\/\S+/)?.[0]
      if (url) {
        clearTimeout(timer)
        done(url)
      }
    }
    child.stdout.on("data", receive)
    child.stderr.on("data", receive)
    child.on("exit", (code) => {
      clearTimeout(timer)
      fail(Error("dsh exit " + code))
    })
    child.on("error", fail)
  })
}
async function stop() {
  if (b) await b.close()
  b = undefined
  if (child && child.exitCode === null && child.signalCode === null) {
    const exited = once(child, "exit")
    child.kill("SIGTERM")
    const kill = setTimeout(() => child.kill("SIGKILL"), 5000)
    await exited
    clearTimeout(kill)
  }
}
const panel = () => p.locator('iframe[title="睡眠分期"]')
const at = (sel) => p.frameLocator('iframe[title="睡眠分期"]').locator(sel)
const click = (sel) => at(sel).click()
const see = (sel, timeout = 10000) => at(sel).first().waitFor({ state: "visible", timeout })
const hidden = (sel) => at(sel).first().waitFor({ state: "hidden" })
const chat = () => p.locator("[data-sleep-conversation]")
const compose = () => chat().locator('[contenteditable="true"]:visible').last()
const control = (name) => chat().getByRole("button", { name, exact: true })
const native = () => click("#back")
const answer = (text) => chat().getByText(text, { exact: false }).last().waitFor({ timeout: 32000 })
const sendReply = () =>
  chat().locator('[aria-label="发送消息"],button[title="发送消息"]').last().click()
const loaded = async ({ large = false } = {}) => {
  const ready = "#analysis:not([hidden]):not([aria-busy])"
  if (large) {
    // Whole nights may take several minutes on a shared CPU. Report a real
    // analysis error immediately, without timing out an active calculation.
    await see(ready + ":visible, #issue:visible", 0)
    if (await at("#issue").isVisible()) throw new Error(await at("#issue").innerText())
  } else {
    await see(ready, 45000)
  }
  await see("#scores:enabled", 10000)
  await at("#bars > *").first().waitFor({ state: "attached", timeout: 10000 })
}
const release = async () => {
  await click("#new")
  await click("#reset")
  await see("#intro")
}
const plus = () => p.getByRole("button", { name: "添加文件或调用指令", exact: true }).first()
// Only the no-model/legacy preset has a manual import button. The standard
// composer and the sidebar have no plugin-specific launcher to discover.
let dismissals = 0
async function selectOfflinePreset() {
  const button = p.getByRole("button", { name: "导入脑电", exact: true })
  // dsh 0.3 may restore a blank session under the standard preset while the
  // plugin's preset is still loading after a restart, with or without this
  // plugin's tool registry. A user picks the preset again; so does the test.
  for (let attempt = 1; ; attempt++) {
    try {
      return await pickOfflinePreset(button)
    } catch (e) {
      if (attempt === 3) throw e
      await delay(3000)
    }
  }
}
async function pickOfflinePreset(button) {
  const seat = p.locator('[title="选择新任务使用的 Agent 预设"]')
  // Session and preset state settle independently after reload. A selected
  // preset also renders its own name outside the menu.
  await seat.or(button).first().waitFor()
  if (!(await button.isVisible()) && !(await seat.innerText()).includes("睡眠分期")) {
    const menu = p.getByRole("menu").filter({ hasText: "睡眠分期" })
    const option = menu.getByText("睡眠分期", { exact: true })
    // A late welcome dialog can close an already-open preset popover.
    // Only reopen it if we actually dismissed onboarding during this click.
    const initial = dismissals
    await seat.click()
    try {
      await option.click({ timeout: 4500 })
    } catch (e) {
      if (dismissals === initial || (await button.isVisible()) || (await menu.isVisible())) throw e
      await seat.click()
      await option.click()
    }
    await menu.waitFor({ state: "hidden" })
  }
  await button.waitFor()
  return button
}
async function openOffline() {
  await (await selectOfflinePreset()).click()
}
async function checkBoard() {
  const alignment = await at("#timeline").evaluate((canvas) => {
    const doc = canvas.ownerDocument,
      rect = canvas.getBoundingClientRect()
    return [...doc.querySelectorAll("#duration button")].map((btn, idx) => {
      const r = btn.getBoundingClientRect()
      const line = rect.top + 12 + ((rect.height - 44) * idx) / 4
      return r.height > 10 && Math.abs(r.top + r.height / 2 - line) < 1
    })
  })
  assert.deepEqual(alignment, Array(5).fill(true))
  assert.ok(await at("#board").evaluate((el) => el.scrollHeight <= el.clientHeight + 2))
}
async function checkHeader() {
  const toggle = p.getByRole("button", { name: "打开侧边栏", exact: true }).first()
  const button = await at("#back").boundingBox()
  if (await toggle.isVisible()) {
    const box = await toggle.boundingBox()
    assert.ok(
      box && button && box.x + box.width <= button.x + 1 && button.y < 48,
      "dsh and return controls share the title bar",
    )
  }
}
async function openWeb(url) {
  b = await browser()
  const context = await b.newContext({ viewport: { width: 1460, height: 925 }, locale: "zh-CN" })
  p = await context.newPage()
  p.setDefaultTimeout(9000)
  capture(p, errors)
  await p.goto(url, { waitUntil: "domcontentloaded" })
  // A cold dsh profile may show its preview notice after the composer.
  // Restrict the handler to that notice, never to a generic confirmation.
  await p.addLocatorHandler(p.getByText("预览版说明", { exact: true }), async () => {
    await p.getByRole("button", { name: "继续", exact: true }).click()
  })
  await p.addLocatorHandler(p.getByText("开始使用", { exact: true }), async () => {
    dismissals++
    await p.keyboard.press("Escape")
  })
}
async function enter() {
  const url = await start()
  const origin = new URL(url).origin
  for (const path of [
    "/sleep",
    "/sleep/api/status",
    "/sleep/api/progress",
    "/sleep/synthetic.npz",
  ]) {
    const result = await fetch(origin + path)
    assert.ok([401, 403].includes(result.status), "anonymous request " + path)
  }
  await openWeb(url)
  await plus().waitFor({ timeout: 18000 })
  assert.equal(
    await p.getByRole("button", { name: "睡眠分期", exact: true }).count(),
    0,
    "must not pin an item to the sidebar",
  )
  assert.equal(await panel().count(), 0, "installed bundle must not take over the initial view")
  assert.equal(await p.getByRole("button", { name: "导入脑电", exact: true }).count(), 0)
  await openOffline()
  await see("#intro")
  assert.equal((await p.request.get(origin + "/sleep/engine/model.js")).status(), 404)
  assert.equal((await p.request.post(origin + "/sleep/api/tool", { data: {} })).status(), 404)
  assert.equal((await p.request.post(origin + "/sleep/api/state", { data: {} })).status(), 403)
  assert.equal((await p.request.post(origin + "/sleep/api/progress", { data: {} })).status(), 403)
  // The desktop app streams each request to the host without Origin,
  // Sec-Fetch-Site or Content-Length. Accept that shape from an authenticated
  // client, and refuse any stated foreign source.
  const cookie = (await p.context().cookies(origin)).map((c) => c.name + "=" + c.value).join("; ")
  const forwarded = async (extra, path = "status", data = Buffer.from("{}")) =>
    (
      await fetch(origin + "/sleep/api/" + path, {
        method: "POST",
        headers: {
          cookie,
          "content-type": "application/json",
          "x-sleep-client": "workbench",
          "x-sleep-session": "desktop-check",
          ...extra,
        },
        body: new Blob([data]).stream(),
        duplex: "half",
      })
    ).status
  assert.equal(await forwarded({}), 200, "desktop app request")
  assert.equal(await forwarded({ origin }), 200, "browser request")
  assert.equal(await forwarded({}, "status", Buffer.alloc(20000, 32)), 400, "oversized request")
  const sample = readFileSync(join(root, "samples/synthetic.npz"))
  const upload = (size) =>
    forwarded(
      { "content-type": "application/octet-stream", "x-sleep-size": String(size) },
      "upload/npz",
      sample,
    )
  assert.equal(await upload(sample.length), 200, "desktop app upload")
  assert.equal(await upload(sample.length - 1), 400, "wrong upload size")
  assert.equal(await forwarded({}, "release"), 200, "release the uploaded sample")
  for (const extra of [
    { origin: "https://example.com" },
    { origin: "null" },
    { "sec-fetch-site": "cross-site" },
  ])
    assert.equal(await forwarded(extra), 403, "foreign source " + JSON.stringify(extra))
  await shot(provider ? "task" : "new")
}
async function responsive() {
  for (const [width, height] of [
    [1280, 800],
    [960, 800],
    [430, 900],
    [360, 760],
  ]) {
    await p.setViewportSize({ width, height })
    await delay(250)
    const overflow = await at("body").evaluate((body) => {
      const doc = body.ownerDocument
      return [
        ...doc.querySelectorAll(
          ".top,#board,.queue,.legend,.headtitle,.focus,.stats,.tabs,.decision,.foot,#chat,#intro,.submit-line",
        ),
      ]
        .filter((el) => el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 3)
        .map((el) => el.id || el.className)
    })
    assert.deepEqual(overflow, [], String(width) + "px")
    if (width <= 430) await checkHeader()
    if (width === 430) await shot((await at("#intro").isVisible()) ? "mobile-new" : "mobile-review")
  }
  await p.setViewportSize({ width: 1460, height: 925 })
  await delay(250)
}
const expectActiveTrack = async (name, label, stageList) => {
  const sleep = stageList.filter((v) => !["W", "BAD"].includes(v)).length / 2
  assert.match(
    await at("#overview-stats").innerText(),
    new RegExp(name + " · 睡眠\\s*" + sleep + " 分"),
  )
  assert.equal(await at("#duration .selected").getAttribute("data-stage"), label)
  for (const stage of ["W", "N1", "N2", "N3", "R"]) {
    const minutes = stageList.filter((v) => v === stage).length / 2
    assert.equal(await at(`#duration [data-stage="${stage}"] span`).innerText(), minutes + " 分")
  }
}

async function syntheticFusion() {
  const source = join(qa, "synthetic-multi.edf")
  execFileSync(process.env.PYTHON || "python", [join(root, "build/multilead.py"), source], {
    cwd: root,
    env,
  })
  await at("#file").setInputFiles(source)
  await see("#profile-field")
  assert.equal(await at("#profile").inputValue(), "")
  await at("#profile").selectOption("fusion")
  await click("#compute-now")
  await loaded()
  assert.equal(await at("#lane").inputValue(), "final")
  const [header, ...rows] = (await downloadReview("csv"))
    .trim()
    .split(/\r?\n/)
    .map((r) => r.split(","))
  assert.equal(rows.length, 120)
  const column = (key) => rows.map((r) => r[header.indexOf(key)])
  assert.ok(column("method").every((x) => x === "fusion"))
  const current = column("automatic"),
    original = column("yasa")
  assert.deepEqual(current, column("effective"))
  assert.equal(current.filter((x, i) => x !== original[i]).length, 4)
  await at("#lane").selectOption("both")
  await see("#timeline.two")
  const i = Number(await at("#epoch").inputValue())
  assert.notEqual(current[i], original[i])
  await expectActiveTrack("融合", current[i], current)
  await click('#duration [data-stage="N1"]')
  await loaded()
  assert.equal(Number(await at("#epoch").inputValue()), current.indexOf("N1"))
  await at("#analysis-kind").selectOption("spectrum")
  await see('#analysis[data-kind="spectrum"]')
  for (const [value, expected, fraction] of [
    ["N1", current, 0.451694],
    ["N1/yasa", original, 0.465241],
  ]) {
    const minutes = expected.filter((k) => k === "N1").length / 2
    await at("#study-stage").selectOption(value)
    await at("#study-summary")
      .filter({ hasText: minutes + " 分" })
      .first()
      .waitFor()
    const json = JSON.parse(await downloadReview("json"))
    assert.equal(json.summary.stage, "N1")
    assert.equal(json.summary.band, "delta")
    assert.equal(json.summary.all.minutes, minutes)
    assert.equal(json.summary.all.mean_relative.delta, fraction)
    if (value === "N1") {
      assert.equal(json.summary.basis_change, undefined)
      continue
    }
    const d = json.summary.basis_change
    assert.equal(d.minutes_delta, 1)
    assert.deepEqual(
      d.entered.records.map((r) => r.epoch),
      [13, 15, 91],
    )
    assert.deepEqual(
      d.left.records.map((r) => r.epoch),
      [84],
    )
    assert.equal(d.relative_delta_pp.toFixed(2), "1.35")
    assert.equal(json.rows.filter((r) => r.prior_selected).length, 5)
    assert.equal(json.rows.filter((r) => r.selected).length, 7)
    assert.equal(json.rows[84].prior_selected, true)
    assert.equal(json.rows[84].selected, false)
    assert.match(await downloadReview("csv"), /prior_selected/)
    assert.match(await downloadReview("html"), /换入 3 段.*换出 1 段/)
    await click("#basis-diff")
    await see("#modal [data-change-epoch]")
    assert.equal(await at("#modal [data-change-epoch]").count(), 4)
    assert.match(await at("#modal-body").innerText(), /换出/)
    await shot("basis-change")
    await click('#modal [data-change-epoch="84"]')
    await loaded()
    assert.equal(await at("#epoch").inputValue(), "84")
    assert.equal(await at("#study-stage").inputValue(), "N1/yasa")
    await at("#study-stage").selectOption("N2")
    await hidden("#basis-diff")
  }
  await release()
  console.log("PASS synthetic 3-lead EDF, dual trace totals, seek and delta with both N1 masks")
}
async function uploads() {
  await at("#file").setInputFiles({
    name: "short.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("eeg_uv\n1\n"),
  })
  await see("#rate-field")
  await at("#rate").fill("100")
  const errorIndex = errors.length
  const badInput = p.waitForResponse((r) => new URL(r.url()).pathname === "/sleep/api/prepare")
  await click("#compute-now")
  assert.equal((await badInput).status(), 400)
  await see("#issue")
  // Chromium also emits a console error for this intentionally rejected record.
  const rejected = errors.slice(errorIndex)
  assert.ok(rejected.length <= 1 && rejected.every((s) => s.includes("400 (Bad Request)")))
  errors.splice(errorIndex, rejected.length)
  assert.match(await at("#issue").innerText(), /5 分钟/)
  await click("#remove")
  const trace = Array.from({ length: 30000 }, (_, k) =>
    String(Math.sin(k * 0.62) * 12 + Math.cos(k * k * 0.11) * 7),
  )
  await at("#file").setInputFiles({
    name: "data.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("eeg_uv\n" + trace.join("\n")),
  })
  await see("#rate-field")
  await at("#rate").fill("100")
  await click("#compute-now")
  await loaded()
  assert.match(await at("#overview-stats").innerText(), /记录5 分/)
  // Since 0.4.0 the deep model is the automatic scheme, so an upload has YASA, both, the deep track and the reviewed track.
  assert.equal(await at("#lane option:enabled").count(), 4)
  assert.equal(await at('#lane [value="other"]').textContent(), "深度模型")
  await release()
  await syntheticFusion()
  console.log("PASS CSV upload, explicit sampling rate and format rejection")
}
async function skin() {
  const token = "--dsw-alias-label-primary"
  const hostColor = () =>
    p.locator("body").evaluate((e, k) => getComputedStyle(e).getPropertyValue(k), token)
  const panelColor = () =>
    at("html").evaluate((e, k) => getComputedStyle(e).getPropertyValue(k), token)
  assert.ok(await hostColor())
  assert.equal(await hostColor(), await panelColor())
  assert.equal(await at("#help use").getAttribute("href"), "#dsw-icon-question-outline-regular")
  await at("#help").hover()
  await see("#dsh-tip")
  assert.equal(await at("#dsh-tip").innerText(), "使用说明")
  await p.keyboard.press("Escape")
  await hidden("#dsh-tip")
  await click("#help")
  await see("#modal[open]")
  assert.ok(await at("#modal").evaluate((el) => el.contains(el.ownerDocument.activeElement)))
  await p.keyboard.press("Escape")
  await hidden("#modal")
  await click("#chat-toggle")
  await see("#allow")
  await p.keyboard.press("Escape")
  await hidden("#modal")
  assert.equal(await at("#chat-toggle").getAttribute("aria-expanded"), "false")
  assert.equal(await chat().count(), 0)
  const original = await p.locator("body").getAttribute("data-ds-dark-theme")
  if (original === null) {
    await p.locator("body").evaluate((e) => e.setAttribute("data-ds-dark-theme", ""))
    await see("html.dark")
    assert.equal(await hostColor(), await panelColor())
    await shot("skin-dark")
    await p.locator("body").evaluate((e) => e.removeAttribute("data-ds-dark-theme"))
    await see("html:not(.dark)")
  }
  console.log("PASS host colors, native SVGs, tooltip, modal focus and offline consent")
}
async function downloadReview(ext) {
  await click("#open-export")
  const get = p.waitForEvent("download")
  await click('[data-file="' + ext + '"]')
  const file = await get
  const data = readFileSync(await file.path(), "utf8")
  // Search report copy, not PNG base64 (e.g. /RF/ is a valid byte sequence).
  // Validate every image independently in the actual browser decoder.
  const urls = ext === "html" ? (data.match(/data:image\/png;base64,[A-Za-z0-9+/=]+/g) ?? []) : []
  if (ext === "html") {
    assert.ok(urls.length >= 3)
    assert.equal(urls.length, (data.match(/<img\b/g) ?? []).length)
    const ok = await p.evaluate(async (images) => {
      const decoded = await Promise.all(
        images.map(async (src) => {
          const image = new Image()
          image.src = src
          await image.decode()
          return image.naturalWidth >= 640 && image.naturalHeight > 90
        }),
      )
      return decoded.every(Boolean)
    }, urls)
    assert.ok(ok)
  }
  if (ext === "json") {
    JSON.parse(data)
    assert.doesNotMatch(data, /undefined|NaN/)
    return data
  }
  const copy = urls.reduce((html, src) => html.replace(src, ""), data)
  assert.doesNotMatch(copy, /\b(undefined|null|BAD|RF)\b|NeuraDock/)
  return data
}
async function exampleReports() {
  // Keep the deterministic synthetic example separate from the installable bundle.
  for (const ext of ["csv", "md", "html"]) {
    const data = await downloadReview(ext)
    if (ext === "csv") {
      const rows = data.trim().split(/\r?\n/)
      assert.equal(rows.length, 121)
      assert.match(
        rows[11],
        /^10,.*?,synthetic,W,.*?,defer,W,eeg,W,primary,(?:[\d.e+-]+,){4}[\d.e+-]+$/,
      )
    } else {
      assert.match(data, /合成/)
      assert.match(data, /暂缓/)
      assert.match(data, /47\.5/)
      if (ext === "html") {
        assert.match(data, /片段 #10/)
        assert.match(data, /00:00:00 – 00:15:00/)
        const [selection, full] = data.split("<h1>全程统计</h1>")
        assert.match(selection, /选区时长<strong>15</)
        assert.match(selection, /估计睡眠<strong>8</)
        assert.match(selection, /3 \/ 29/)
        assert.doesNotMatch(selection, /复核复核|47\.5 分钟/)
        assert.match(full, /记录 60 分钟，YASA 估计睡眠 47\.5 分钟/)
        assert.match(full, /10 \/ 119/)
      }
    }
    writeFileSync(join(out, "synthetic-review." + ext), data)
  }
  console.log("PASS saved HTML, Markdown and full CSV agree on the deferred synthetic segment")
}
async function offline() {
  await responsive()
  await click('[data-sample="synthetic"]')
  await see("#attachment")
  assert.match(await at("#task").inputValue(), /模拟对照/)
  assert.equal(await at("#start").innerText(), "交给 dsh")
  await click("#compute-now")
  await loaded()
  await shot("review")
  await checkBoard()
  await click('#duration [data-stage="N3"]')
  await see('#duration .selected[data-stage="N3"]')
  await click('#picks [data-jump="84"]')
  await see('#picks .current[data-jump="84"]')
  await see("#scores:enabled")
  await at("#scores").press("Enter")
  await see("#details")
  await see("#signal-info")
  assert.match(await at("#signal-info").innerText(), /合成信号.*峰峰值/)
  await click("#band-tab")
  await see('#band-tab[aria-pressed="true"]')
  await click("#context-tab")
  await see('#bars button[data-jump="84"]')
  await click("#prob-tab")
  await see("#bars .bar")
  await p.keyboard.press("Escape")
  await hidden("#details")
  assert.equal(await at("#scores").getAttribute("aria-expanded"), "false")
  await at("#scores").press("Enter")
  await see("#details")
  await at("#scores").press("Escape")
  await hidden("#details")
  console.log("PASS stage totals, evidence, bands, neighbors and keyboard controls")
  await skin()
  await responsive()
  assert.match(await at("#overview-stats").innerText(), /10 \/ 119/)
  assert.deepEqual(await at("#picks button").allTextContents(), ["#84", "#97", "#14", "#87", "#60"])
  assert.equal(await at("#chat-toggle").getAttribute("aria-label"), "开启 dsh 对话")
  await at("#lane").selectOption("both")
  await at("#epoch").fill("10")
  await at("#epoch").press("Enter")
  await see("#source button")
  await click("#source button")
  assert.equal(await at('[data-zoom="1"]').getAttribute("aria-pressed"), "true")
  await click("#keep")
  await see("#undo")
  await click("#undo")
  await hidden("#undo")
  await click("#change")
  const next = "N3"
  await at("#next-stage").selectOption(next)
  await click("#change-form button")
  await see("#undo")
  assert.ok((await at("#verdict").innerText()).includes("改判为 " + next))
  await shot("decision")
  for (const ext of ["csv", "md", "html"]) {
    const data = await downloadReview(ext)
    if (ext === "csv") {
      assert.equal(data.trim().split("\n").length, 121)
      assert.ok(data.includes(",change," + next))
    } else {
      assert.match(data, /合成/)
      assert.match(data, /改判/)
    }
  }
  await p.reload({ waitUntil: "domcontentloaded" })
  await panel().or(plus()).first().waitFor({ timeout: 18000 })
  // The host may reopen onboarding just after the composer mounts. Dismiss
  // it before opening a preset menu so Escape cannot close both overlays.
  const welcome = p.getByText("开始使用", { exact: true })
  await welcome.waitFor({ timeout: 2500 }).catch(() => {})
  if (await welcome.isVisible()) {
    await p.keyboard.press("Escape")
    await welcome.waitFor({ state: "hidden" })
  }
  if (!(await panel().count())) await openOffline()
  await loaded()
  assert.equal(await at("#epoch").inputValue(), "10")
  assert.ok((await at("#verdict").innerText()).includes("改判为 " + next))
  await click("#chat-toggle")
  await click("#allow")
  await chat().locator("[data-conversation-content]").waitFor()
  await native()
  await openOffline()
  await loaded()
  await release()
  console.log(
    "PASS independent offline examples, review, three export formats, restore and native session",
  )
  await click('[data-sample="signal"]')
  await see("#attachment")
  await click("#compute-now")
  await loaded()
  assert.match(await at("#overview-stats").innerText(), /分期转换/)
  assert.equal(await at("#lane option:enabled").count(), 2)
  await click("#scores")
  await click("#context-tab")
  assert.doesNotMatch(await at("#workspace").innerText(), /null|undefined|\bRF\b|BAD|分歧/)
  await click("#filter")
  assert.equal(await at('#mode option[value="disagreement"]').count(), 0)
  await at("#mode").selectOption("quality")
  await click("#pick-form button.solid")
  await see('#picks [data-jump="10"]')
  await shot("quality")
  await release()
}
async function dialog(folder) {
  const task =
    "请对这份合成脑电做分期，汇总时长。找出与模拟对照分歧最大的 3 段，打开第一段并解释依据。"
  await at("#task").fill(task)
  await at("#file").setInputFiles(join(folder, "samples/synthetic.npz"))
  await see("#attachment")
  assert.equal(await at("#task").inputValue(), task)
  await click("#start")
  await loaded()
  await answer("合成示例里值得先复核")
  await see('#picks [data-jump="84"]')
  assert.equal(await at("#picks button").count(), 3)
  assert.equal(await at("#epoch").inputValue(), "84")
  assert.equal(await chat().locator("[data-conversation-content]").count(), 1)
  await at("#epoch").fill("10")
  await at("#epoch").press("Enter")
  await see("#source button")
  await click("#defer")
  await see("#undo")
  await compose().fill(
    "请看附图，切换到前 15 分钟（#0 到 #29），定位 #10 的突变并整理导出记录。保留我的复核决定。",
  )
  await control("附当前段图").click()
  await chat().locator("[data-composer-seat] img").first().waitFor({ timeout: 9000 })
  await delay(500)
  await shot("draft-image")
  await sendReply()
  await see("#full", 50000)
  await answer("已定位 #10")
  await chat().locator("[data-sleep-export]").waitFor()
  await chat().locator("[data-sleep-export]").click()
  await see("#modal[open]")
  await p.keyboard.press("Escape")
  await hidden("#modal")
  assert.match(await at("#overview-stats").innerText(), /15 分/)
  assert.equal(await at("#verdict").innerText(), "暂缓")
  await shot("chat")
  await native()
  await p.getByRole("button", { name: "脑电工作台", exact: true }).click()
  await loaded()
  await answer("已定位 #10")
  await release()
  console.log("PASS task, tool selection, plot, image, followup, session and review state")
  const record = join(folder, "samples/synthetic.npz")
  const request = "请导入附件，对合成记录做分期，按质量提示筛选 2 段并打开 #10。"
  // The browser uploads the file. The desktop app writes its path in the message.
  for (const uploaded of [true, false]) {
    await p.getByText("新会话", { exact: true }).first().click()
    await selectOfflinePreset()
    const input = p.locator("[contenteditable=true]:visible").last()
    await input.fill(uploaded ? request : `@"${record}" ${request}`)
    if (uploaded) await p.locator("input[type=file]").first().setInputFiles(record)
    const send = p.locator('[aria-label="发送消息"],button[title="发送消息"]').last()
    await delay(1200)
    await send.click()
    await loaded()
    await answer("已经完成导入并打开 #10")
    assert.match(await chat().innerText(), /synthetic.npz/)
    assert.match(await at("#record-name").innerText(), /合成示例/)
    assert.equal(await at("#picks button").count(), 2)
    assert.equal(await at("#epoch").inputValue(), "10")
    if (uploaded) await release()
  }
  console.log("PASS uploaded and desktop app file attachments acquired from the actual user event")
}
async function coldHistory(width) {
  // Use a second tab sharing only dsh's own browser account. It has no
  // per-tab plugin state and must derive the shortcut from native history.
  const fresh = await p.context().newPage()
  fresh.setDefaultTimeout(12000)
  capture(fresh, errors)
  try {
    await fresh.setViewportSize({ width, height: width < 900 ? 402 : 925 })
    await fresh.goto(new URL(p.url()).origin, { waitUntil: "domcontentloaded" })
    const item = fresh.getByRole("treeitem").filter({ hasText: "帮我分析这份睡眠" }).first()
    const nav = fresh.getByRole("button", { name: "打开侧边栏", exact: true }).first()
    await item.or(nav).first().waitFor({ timeout: 20000 })
    if (!(await item.isVisible())) await nav.click()
    await item.click()
    await fresh
      .getByText(/选区已切换到前 15 分钟/)
      .last()
      .waitFor()
    const resume = fresh.getByRole("button", { name: "脑电工作台", exact: true })
    await resume.waitFor({ timeout: 5000 })
    const chart = fresh.frameLocator('iframe[title="睡眠分期"]')
    assert.equal(await fresh.locator('iframe[title="睡眠分期"]').count(), 0)
    const turnLink = fresh.locator("[data-sleep-result]")
    await turnLink.first().waitFor()
    assert.equal(await turnLink.count(), 1)
    if (width === 1460) await shotOf(fresh, "result")
    await (width === 1460 ? turnLink.first() : resume).click()
    await chart.locator("#analysis:not([hidden]):not([aria-busy])").waitFor()
    await chart.locator("#bars > *").first().waitFor({ state: "attached" })
    assert.equal(await chart.locator("#epoch").inputValue(), "10")
    assert.equal(await chart.locator("#verdict").innerText(), "暂缓")
    assert.match(await chart.locator("#overview-stats").innerText(), /15 分/)
    console.log("PASS native history in a new tab restores the review on demand at", width)
  } catch (e) {
    await fresh.screenshot({ path: join(out, "bundle-reopen-error.png") }).catch(() => {})
    throw e
  } finally {
    await fresh.close()
    await p.bringToFront()
  }
}
async function standardFlow(folder) {
  await openWeb(await start())
  const seat = p.locator('[title="选择新任务使用的 Agent 预设"]')
  const input = p.locator("[contenteditable=true]:visible").last()
  const send = p.locator('[aria-label="发送消息"],button[title="发送消息"]').last()
  async function task(text, attachment) {
    await input.fill(text)
    if (attachment) {
      await p.locator("input[type=file]").first().setInputFiles(attachment)
      await delay(1100)
    }
    await send.click()
  }
  await seat.waitFor({ timeout: 18000 })
  assert.match(await seat.innerText(), /标准模式/)
  assert.equal(await panel().count(), 0)
  assert.equal(await p.getByRole("button", { name: "睡眠分期", exact: true }).count(), 0)
  await shot("home")
  await plus().click()
  await p.getByRole("option").first().waitFor()
  assert.equal(await p.getByRole("option").filter({ hasText: "睡眠分期" }).count(), 0)
  await p.keyboard.press("Escape")
  await task("帮我看下销售额表。", {
    name: "sales.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("Month,Sales\nJan,2\n"),
  })
  await p.getByText("已收到普通表格。", { exact: false }).last().waitFor({ timeout: 35000 })
  await delay(500)
  assert.equal(await panel().count(), 0)
  assert.equal(await p.getByRole("button", { name: "脑电工作台", exact: true }).count(), 0)
  console.log("PASS standard chat and unrelated CSV keep all original tools and stay in chat")
  await p.getByText("新会话", { exact: true }).first().click()
  await seat.waitFor()
  assert.match(await seat.innerText(), /标准模式/)
  const first =
    "帮我分析这份睡眠脑电，汇总各期时长，找出 2 个有质量提示的片段，打开突变最大的一段。"
  await input.fill(first)
  await p.locator("input[type=file]").first().setInputFiles(join(folder, "samples/synthetic.npz"))
  await delay(1200)
  await shot("standard-request")
  await p.setViewportSize({ width: 715, height: 402 })
  await send.click()
  await see("#analysis:not([hidden]):not([aria-busy])", 32000)
  assert.equal(await at("#chat-toggle").getAttribute("aria-expanded"), "false")
  await click("#chat-toggle")
  await answer("已定位合成脑电")
  await shot("standard-small")
  await checkHeader()
  assert.ok(await at("#board").evaluate((e) => e.inert))
  await p.setViewportSize({ width: 1460, height: 925 })
  await chat().waitFor({ state: "visible" })
  console.log("PASS 715px native file import opens charts and preserves the compact conversation")
  assert.equal(await at("#messages,#question,#followup").count(), 0, "unexpected second composer")
  assert.equal(await chat().locator("[data-composer-seat]").count(), 1)
  assert.equal(
    await chat().locator("[data-conversation-content]").getAttribute("data-conversation-session"),
    await chat().getAttribute("data-sleep-conversation"),
  )
  await at("#epoch").evaluate((el) => el.blur())
  await see("#source button")
  assert.equal(await chat().locator("[data-conversation-content]").count(), 1)
  assert.equal(await at("#picks button").count(), 2)
  assert.equal(await at("#epoch").inputValue(), "10")
  assert.equal(await at("#board").evaluate((e) => e.inert), false)
  await p.mouse.move(1, 1)
  await shot("standard-open")
  await checkBoard()
  assert.equal(await chat().locator("table tbody tr").count(), 2)
  assert.equal(await chat().locator("[data-sleep-jump]").count(), 2)
  await control("定位 #23").click()
  await at("#epoch").evaluate(
    (el) =>
      new Promise((resolve, reject) => {
        let attempts = 0
        const timer = setInterval(() => {
          if (el.value === "23" || ++attempts >= 100) {
            clearInterval(timer)
            el.value === "23" ? resolve(true) : reject(Error("table navigation failed"))
          }
        }, 40)
      }),
  )
  await see('#source [data-mark="flat"]')
  assert.match(await at("#source button").innerText(), /6\.40–7\.90 s/)
  await click('#source [data-mark="flat"]')
  assert.equal(await at('[data-zoom="1"]').getAttribute("aria-pressed"), "true")
  await click('[data-zoom="0"]')
  await control("定位 #10").click()
  await see('#source [data-mark="jump"]')
  assert.equal(await at("#epoch").inputValue(), "10")
  await click("#defer")
  await see("#undo")
  await control("在输入框引用 #10").click()
  await compose().getByText(/#10/).first().waitFor({ timeout: 5000 })
  await click("#chat-toggle")
  await chat().waitFor({ state: "hidden" })
  assert.ok(await chat().evaluate((e) => e.inert))
  await p.emulateMedia({ reducedMotion: "reduce" })
  await click("#chat-toggle")
  await chat().waitFor({ state: "visible" })
  assert.equal(await chat().evaluate((e) => getComputedStyle(e).transitionDuration), "0s")
  assert.equal(await chat().evaluate((e) => e.inert), false)
  assert.match(await compose().innerText(), /#10/)
  await p.emulateMedia({ reducedMotion: "no-preference" })
  await compose().fill("只看前 15 分钟，定位 #10 的最大突变，保留我刚才的复核决定，准备导出。")
  await sendReply()
  await see("#full", 30000)
  await answer("选区已切换到前 15 分钟")
  assert.match(await at("#overview-stats").innerText(), /15 分/)
  assert.equal(await at("#verdict").innerText(), "暂缓")
  await chat().locator("[data-sleep-export]").waitFor()
  await p.mouse.move(1, 1)
  await shot("standard-followup")
  assert.match(await at("#basis").textContent(), /暂缓 1 段/)
  const reply = chat().locator("[data-sleep-links]").last()
  assert.deepEqual(
    await reply.locator("[data-sleep-jump]").allTextContents(),
    ["#10"],
    "range endpoints in prose must not become controls",
  )
  await exampleReports()
  await coldHistory(1460)
  await coldHistory(715)
  await compose().fill("未发送的复核草稿。")
  await p.setViewportSize({ width: 430, height: 900 })
  await chat().waitFor({ state: "hidden" })
  await click("#chat-toggle")
  await compose().waitFor()
  await delay(400)
  assert.match(await compose().innerText(), /未发送的复核草稿/)
  const rect = await chat().boundingBox()
  assert.ok(rect && rect.width > 250 && rect.x >= 0 && rect.x + rect.width <= 431)
  await shot("embedded-mobile")
  await p.setViewportSize({ width: 1460, height: 925 })
  await delay(500)
  if (!(await chat().isVisible())) await click("#chat-toggle")
  console.log(
    "PASS mobile reflow, reduced motion, keyboard isolation, segment links and native draft",
  )
  await native()
  const back = p.getByRole("button", { name: "脑电工作台", exact: true }).first()
  await back.waitFor({ timeout: 15000 })
  await p
    .getByText(/已定位合成脑电/)
    .last()
    .waitFor()
  await delay(500)
  assert.equal(await panel().count(), 0, "replaying old calls opened a workspace")
  assert.match(await input.innerText(), /未发送的复核草稿/)
  await back.click()
  await loaded()
  assert.match(await compose().innerText(), /未发送的复核草稿/)
  await compose().fill("")
  assert.equal(await at("#verdict").innerText(), "暂缓")
  console.log(
    "PASS standard prompt and NPZ opened its workspace automatically, follow-up and native history agree",
  )
  await native()
  await back.waitFor()
  await task("这份是另一晚的脑电，帮我做睡眠分期。", join(folder, "samples/signal.csv"))
  await p.getByText("这份记录需要新建会话。", { exact: false }).last().waitFor({ timeout: 22000 })
  assert.equal(await panel().count(), 0)
  assert.equal(
    await p.locator("[data-sleep-result]").count(),
    1,
    "failed import must not create a chart action",
  )
  await back.click()
  await loaded()
  assert.equal(await at("#verdict").innerText(), "暂缓")
  assert.match(await at("#overview-stats").innerText(), /15 分/)
  console.log(
    "PASS a second upload has no access to previous staging tools, first review preserved",
  )
  const newStandard = async () => {
    await release()
    await p.getByText("新会话", { exact: true }).first().click()
    await seat.waitFor()
    assert.match(await seat.innerText(), /标准模式/)
  }
  await newStandard()
  const csvTask = "请分析这份睡眠脑电，查看分期时长。"
  const values = Array.from(
    { length: 30000 },
    (_, i) => Math.sin(i * 0.41) * 12 + Math.sin(i * 0.027) * 8,
  )
  await task(csvTask, {
    name: "eeg.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("eeg_uv\n" + values.join("\n") + "\n"),
  })
  await see("#rate-field", 30000)
  await at("#task").evaluate((e) => e.blur())
  assert.equal(await at("#rate").inputValue(), "")
  assert.equal(await at("#task").inputValue(), csvTask)
  await shot("confirm-rate")
  await at("#rate").fill("100")
  await click("#start")
  await loaded()
  await answer("已完成 CSV 分期")
  assert.match(await at("#overview-stats").innerText(), /5 分/)
  console.log("PASS ambiguous CSV waits for sampling rate and preserves the task")
  await newStandard()
  const request = "打开睡眠分期工作台，我想复核整晚脑电。"
  await task(request)
  await see("#intro", 30000)
  await at("#task").evaluate((el) => el.blur())
  await at("#task").evaluate(
    (el, t) =>
      new Promise((resolve, reject) => {
        let n = 0
        const timer = setInterval(() => {
          if (el.value === t || n++ >= 100) {
            clearInterval(timer)
            if (el.value === t) resolve(true)
            else reject(Error("task was not preserved"))
          }
        }, 50)
      }),
    request,
  )
  await hidden("#attachment")
  await at("#file").setInputFiles(join(folder, "samples/synthetic.npz"))
  await see("#attachment")
  assert.equal(await at("#task").inputValue(), request)
  await click("#start")
  await loaded()
  await answer("后附的合成记录已经定位到")
  await answer("请在工作台上传一份记录")
  assert.equal(await at("#epoch").inputValue(), "23")
  console.log(
    "PASS first request opens intake, later upload completes in the same standard session",
  )
  await newStandard()
  await task("用内置合成示例做睡眠分期，打开突变最明显的一段。")
  await loaded()
  await answer("内置合成示例已完成")
  assert.equal(await at("#epoch").inputValue(), "10")
  assert.match(await at("#record-name").innerText(), /合成示例/)
  await shot("automatic-demo")
  console.log("PASS an explicitly requested built-in example without a file or a launcher")
  await newStandard()
  await task("只讲一下什么是睡眠分期，不用处理数据。")
  await p
    .getByText("睡眠分期描述不同的睡眠阶段。", { exact: false })
    .last()
    .waitFor({ timeout: 16000 })
  assert.equal(await panel().count(), 0)
  assert.equal(await p.locator("[data-sleep-result]").count(), 0)
  await task("想知道昨晚各个阶段有多久，我一会儿发你文件。")
  await see("#intro", 20000)
  await hidden("#attachment")
  await native()
  await p.getByText("等待上传自己的文件。", { exact: false }).last().waitFor({ timeout: 16000 })
  // No filename signal, no trigger words. dsh can use its previous context.
  await task("在这儿，接着做。", {
    name: "001.npz",
    mimeType: "application/octet-stream",
    buffer: readFileSync(join(folder, "samples/synthetic.npz")),
  })
  await loaded()
  await answer("已按上文完成分期")
  assert.match(await at("#overview-stats").innerText(), /47\.5 分/)
  console.log(
    "PASS concept questions stay in chat, missing data cannot become a demo, generic follow-up attachment opens the result",
  )
  await native()
  await input.waitFor()
  await task("一共有几段？只需要告诉我数字。")
  await p.getByText("共有 120 段。", { exact: false }).last().waitFor({ timeout: 18000 })
  assert.equal(await panel().count(), 0)
  await task("把图切到前 15 分钟，打开 #23，查看邻段。")
  await loaded()
  await answer("已切到前 15 分钟并定位")
  await see('#context-tab[aria-pressed="true"]')
  await see('#bars button[data-jump="23"]')
  assert.equal(await at("#bars button").count(), 7)
  await shot("neighbors")
  await click("#scores")
  await hidden("#details")
  await native()
  await p.getByRole("button", { name: "脑电工作台", exact: true }).first().click()
  await loaded()
  await hidden("#details")
  await see('#duration [data-stage="N2"].selected')
  assert.equal(await at("#epoch").inputValue(), "23")
  assert.match(await at("#overview-stats").innerText(), /15 分/)
  console.log(
    "PASS a state read stays in the main conversation, a new chart action reopens that conversation's recording",
  )
}
async function installViaUI(folder) {
  const url = await start()
  await openWeb(url)
  await p.getByRole("button", { name: "插件", exact: true }).first().click()
  await p
    .getByRole("button", { name: /添加插件/ })
    .first()
    .click()
  const install = p.getByText("安装第三方插件", { exact: true })
  if (await install.isVisible()) await install.click()
  await p.locator('[aria-label="包名或地址"]').fill(folder)
  await p.getByRole("button", { name: "安装", exact: true }).last().click()
  const enable = p.getByRole("button", { name: "立即启用", exact: true })
  const confirm = p.getByText("安装插件", { exact: true }).first()
  await enable.or(confirm).first().waitFor({ timeout: 60000 })
  if (await confirm.isVisible())
    await p.getByRole("button", { name: "安装", exact: true }).last().click()
  await enable.waitFor({ timeout: 60000 })
  await shot("install")
  await enable.click()
  for (let i = 0; i < 180 && !bundles().includes(meta.name); i++) await delay(250)
  assert.deepEqual(bundles(), [...profile, meta.name])
  await delay(1800)
  await shot("installed")
  await stop()
  console.log("PASS official Web plugin manager installation from extracted ZIP directory")
}
// Use a long synthetic recording so the preview must remain interactive
// while extraction runs. A pure summary turn makes no follow-up tool call.
async function motionFlow(folder) {
  const long = join(qa, "eight-hours.npz")
  execFileSync(process.env.PYTHON || "python", [
    "-c",
    "import numpy as np,sys; a=np.load(sys.argv[1]); np.savez_compressed(sys.argv[2],nd_uv=np.tile(a['nd_uv'],(8,1)),fs=100)",
    join(folder, "samples/synthetic.npz"),
    long,
  ])
  await openWeb(await start())
  const preset = p.locator('[title="选择新任务使用的 Agent 预设"]')
  const input = p.locator("[contenteditable=true]:visible").last()
  const send = p.locator('[aria-label="发送消息"],button[title="发送消息"]').last()
  await preset.waitFor({ timeout: 18000 })
  const attach = async (file) => {
    await input.fill("帮我做睡眠分期，告诉我记录时长。")
    await p.locator('input[type="file"]').first().setInputFiles(file)
    await delay(1200)
    await send.click()
  }
  await p.evaluate(() => {
    const seen = (window.recordedMotion = { opening: [], closing: [], frames: [], reduced: [] })
    const start = performance.now()
    const measure = () => {
      const dock = document.querySelector("[data-sleep-conversation]")
      const mode = dock?.dataset.sleepMotion
      const frame = document.querySelector('iframe[title="睡眠分期"]')?.contentDocument
      if (mode) seen[mode].push(Math.round(dock.getBoundingClientRect().left))
      if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
        if (mode || frame?.getAnimations().some((a) => a.animationName === "plot-sweep"))
          seen.reduced.push(true)
      }
      if (performance.now() - start < 75000) requestAnimationFrame(measure)
    }
    window.addEventListener("message", (e) => {
      if (e.origin === location.origin && e.data?.op === "surface" && e.data.tag === "sleep-ui")
        seen.frames.push(e.data.epochs)
    })
    requestAnimationFrame(measure)
  })
  await attach(long)
  await see('#analysis[aria-busy="true"]', 30000)
  await see("#analysis[data-predicted]", 10000)
  assert.equal(await at("#analysis").evaluate((el) => el.inert), true)
  assert.equal(await at("#open-export").isVisible(), false)
  assert.equal(await chat().locator("[data-composer-seat]").count(), 1)
  await p.waitForFunction(() =>
    document
      .querySelector('iframe[title="睡眠分期"]')
      ?.contentDocument?.querySelector("#overview-stats")
      ?.textContent?.includes("/ 960"),
  )
  await see("#amplitudes")
  await p.waitForFunction(() => {
    const frame = document.querySelector('iframe[title="睡眠分期"]').contentDocument
    const phase = frame.querySelector("#overview-stats").textContent
    return parseInt(phase.match(/\d+/)?.[0]) >= 320
  })
  assert.equal(
    await at("#amplitudes").evaluate(
      (el) => el.clientWidth === el.ownerDocument.querySelector("#timeline").clientWidth,
    ),
    true,
  )
  await shot("progress")
  await loaded()
  await hidden("#amplitudes")
  await answer("共 480 分钟")
  assert.match(await at("#overview-stats").innerText(), /480 分/)
  assert.equal(await at("#analysis").evaluate((el) => el.inert), false)
  assert.equal(await at("#open-export").isVisible(), true)
  await native()
  await panel().waitFor({ state: "detached" })
  const first = await p.evaluate(() => window.recordedMotion)
  assert.ok(first.frames.includes(0) && first.frames.includes(960))
  assert.ok(first.opening.length >= 2 && first.opening.at(-1) > first.opening[0])
  assert.ok(first.closing.length >= 2 && first.closing.at(-1) < first.closing[0])
  console.log(
    "PASS verified live preview, native push and return, 960 synthetic epochs",
    first.opening.length,
    first.closing.length,
  )
  await p.emulateMedia({ reducedMotion: "reduce" })
  await p.locator("[data-sleep-result]").click()
  await loaded()
  await release()
  await p.getByText("新会话", { exact: true }).first().click()
  await preset.waitFor()
  await attach(long)
  await see('#analysis[aria-busy="true"]', 30000)
  await native()
  await panel().waitFor({ state: "detached" })
  await p.getByText("共 480 分钟。", { exact: false }).last().waitFor({ timeout: 40000 })
  assert.equal(await panel().count(), 0, "late tool result took over the main chat")
  await p.locator("[data-sleep-result]").click()
  await loaded()
  await release()
  console.log("PASS return during extraction does not reopen or lose the completed recording")
  await p.getByText("新会话", { exact: true }).first().click()
  await preset.waitFor()
  await p.route("**/sleep/api/progress", (route) => route.fulfill({ status: 204 }))
  await attach(join(folder, "samples/synthetic.npz"))
  await loaded()
  await answer("共 60 分钟")
  assert.match(await at("#overview-stats").innerText(), /60 分/)
  assert.deepEqual(await p.evaluate(() => window.recordedMotion.reduced), [])
  console.log("PASS reduced motion and final-result fallback without a stream")
}

async function analysisFlow(folder) {
  await openWeb(await start())
  const seat = p.locator('[title="选择新任务使用的 Agent 预设"]')
  await seat.waitFor({ timeout: 18000 })
  assert.match(await seat.innerText(), /标准模式/)
  await p.setViewportSize({ width: 1460, height: 925 })
  const input = p.locator("[contenteditable=true]:visible").last()
  await input.fill("先检查这份睡眠脑电的质量，暂不分期。")
  await p.locator("input[type=file]").first().setInputFiles(join(folder, "samples/synthetic.npz"))
  await delay(1100)
  await p.locator('[aria-label="发送消息"],button[title="发送消息"]').last().click()
  const done = async (kind, text) => {
    if (text) await answer(text)
    await see(`#analysis[data-kind="${kind}"]:not([data-updating]):not([aria-busy])`, 32000)
    await loaded()
    await see("#traces:not(.loading)")
    assert.equal(await at("#analysis-kind").inputValue(), kind)
    assert.equal(await chat().locator("[data-conversation-content]").count(), 1)
  }
  const ask = async (text) => {
    await compose().fill(text)
    await sendReply()
  }
  await done("quality", "有两段质量提示")
  assert.equal(await at("#keep").isVisible(), false)
  assert.equal(await at("#picks button").count(), 2)
  assert.equal(await at("#epoch").inputValue(), "10")
  await shot("analysis-quality")
  await ask("先看全程 δ 相对功率。")
  await done("spectrum", "全程 δ")
  await see("[data-band=delta].selected")
  assert.match(await at("#overview-stats").innerText(), /54\.8%/)
  await click("[data-band=sigma]")
  await see("[data-band=sigma].selected")
  await done("spectrum")
  assert.equal(await at("#study-stage").isVisible(), true)
  assert.equal(await at('#study-stage option[value="N2/device"]').count(), 1)
  assert.equal(await at('#study-stage option[value="N2"]').count(), 0)
  await at("#study-stage").selectOption("N2/device")
  await see("#analysis-kind:enabled")
  await see("#study-summary")
  assert.match(await at("#study-summary").innerText(), /对照/)
  await at("#study-stage").selectOption("all")
  await see("#analysis-kind:enabled")
  await shot("analysis-spectrum")
  await ask("做分期，排除质量提示，比较前后半 N2 的纺锤波候选密度，打开 #19 并准备导出。")
  await done("spindles", "已排除 1 段")
  assert.equal(await at("#epoch").inputValue(), "19")
  await see(".event-badge")
  await click(".event-badge")
  await see('[data-zoom="1"][aria-pressed="true"]')
  await click('[data-zoom="0"]')
  await p.mouse.move(1, 1)
  await shot("analysis-spindles")
  const read = async (ext) => {
    await click("#open-export")
    const get = p.waitForEvent("download", { timeout: 10000 })
    await click('[data-file="' + ext + '"]')
    const file = await get
    const data = readFileSync(await file.path(), "utf8")
    assert.doesNotMatch(data, /synthetic\.npz|\/Users\/|undefined|NaN/)
    writeFileSync(join(out, "synthetic-spindles." + (ext === "events" ? "events.csv" : ext)), data)
    return data
  }
  const report = await downloadReview("html")
  assert.match(report, /575\.36/)
  assert.match(report, /YASA 原判/)
  assert.doesNotMatch(report, /含人工复核/)
  assert.match(report, /17\.5/)
  writeFileSync(join(out, "synthetic-spindles.html"), report)
  const eventTable = await read("events")
  assert.equal(eventTable.trim().split(/\r?\n/).length, 50)
  assert.equal((await read("csv")).trim().split(/\r?\n/).length, 121)
  const result = JSON.parse(await read("json"))
  assert.equal(result.events.length, 49)
  assert.equal(result.rows.filter((v) => v.selected).length, 61)
  assert.equal(result.summary.stage_source, "YASA 原判")
  assert.equal(result.summary.all.count, 49)
  assert.equal(result.summary.stage, "N2")
  assert.equal(await at("#study-stage").inputValue(), "N2")
  await see('#study-clean[aria-pressed="true"]')
  await click("#study-clean")
  await see('#study-clean[aria-pressed="false"]')
  assert.match(await at("#study-summary").innerText(), /31 分/)
  await click("#study-clean")
  await see('#study-clean[aria-pressed="true"]')
  await at("#study-stage").selectOption("N3")
  await at("#analysis-kind:enabled").waitFor({ state: "attached" })
  await at("#analysis-kind").selectOption("slow_waves")
  await done("slow_waves")
  assert.match(await at("#overview-stats").innerText(), /54 次/)
  await shot("analysis-slow")
  await at("#analysis-kind").selectOption("spectrum")
  await done("spectrum")
  await click('[data-band="delta"]')
  await see('[data-band="delta"].selected')
  assert.match(await at("#overview-stats").innerText(), /81\.6%/)
  await shot("analysis-N3")
  await p.setViewportSize({ width: 430, height: 890 })
  await delay(400)
  await shot("analysis-mobile")
  assert.ok(await at("#board").evaluate((e) => e.scrollWidth <= e.clientWidth + 2))
  await p.setViewportSize({ width: 1460, height: 925 })
  await at("html").evaluate(
    (el) =>
      new Promise((resolve, reject) => {
        let attempts = 0
        const poll = () =>
          el.clientWidth > 815
            ? resolve(true)
            : ++attempts > 120
              ? reject(Error("board did not expand"))
              : setTimeout(poll, 40)
        poll()
      }),
  )
  await delay(450)
  if ((await at("#chat-toggle").getAttribute("aria-expanded")) === "false")
    await click("#chat-toggle")
  await chat().locator("[contenteditable=true]:visible").last().waitFor()
  await ask("列出 5 个值得复核的单导片段，保留原判。")
  await done("stage", "低置信度片段")
  assert.equal(await at("#suggested").count(), 0)
  assert.equal(await at("#epoch").inputValue(), "90")
  assert.equal(await at("#picks button").count(), 5)
  assert.equal(await at("#keep").innerText(), "保留 R")
  await shot("analysis-review")
  await click("#defer")
  await see("#undo")
  await at("#analysis-kind").selectOption("quality")
  await done("quality")
  await at("#analysis-kind").selectOption("stage")
  await done("stage")
  await click('[data-jump="90"]')
  await see("#undo")
  assert.equal(await at("#verdict").innerText(), "暂缓")
  console.log(
    "PASS raw QC, spectrum, stage-scoped events, 4 aligned exports, mobile, uncertainty and preserved review",
  )
}
async function main() {
  const pack = resolve(process.env.PLUGIN_TGZ ?? join(root, "dist", stem + ".tgz"))
  const streaming = process.argv.includes("--motion")
  const studies = process.argv.includes("--analysis")
  if (
    !process.argv.includes("--dialog") &&
    !process.argv.includes("--gui-only") &&
    !streaming &&
    !studies &&
    !process.argv.includes("--standard-only")
  ) {
    add(pack)
    assert.deepEqual(bundles(), [...profile, meta.name])
    const after = command("web", "--dump-config")
    assert.match(after, /preset-sleep-staging/)
    assert.match(after, /default: standard/)
    console.log("PASS direct archive install into empty Web profile")
    await enter()
    await offline()
    await uploads()
    await at("#local-task").selectOption("quality")
    await click('[data-sample="synthetic"]')
    await see("#attachment")
    await click("#compute-now")
    await loaded()
    await see('#analysis[data-kind="quality"]')
    assert.equal(await at("#keep").isVisible(), false)
    await release()
    assert.deepEqual(errors, [])
    await stop()
    remove()
    assert.deepEqual(bundles(), profile)
    assert.doesNotMatch(command("web", "--dump-config"), /sleep-staging/)
    console.log("PASS clean removal without changing defaults")
  }
  if (process.argv.includes("--offline-only")) return
  const folder = join(qa, "my plugins", meta.name)
  mkdirSync(folder, { recursive: true })
  execFileSync("tar", ["-xzf", pack, "-C", folder, "--strip-components=1"])
  if (process.argv.includes("--gui-only")) {
    await installViaUI(folder)
    await enter()
    await click('[data-sample="signal"]')
    await see("#attachment")
    await click("#compute-now")
    await loaded()
    await stop()
    remove()
    assert.deepEqual(bundles(), profile)
    console.log("PASS Web manager installation survives restart, computes and uninstalls")
    return
  }
  add(folder)
  assert.deepEqual(bundles(), [...profile, meta.name])
  console.log("PASS installation from the extracted folder with spaces")
  const standard = process.argv.includes("--standard-only")
  provider = await fixture(qa, env, studies ? "analysis" : streaming ? "stream" : standard)
  if (studies) await analysisFlow(folder)
  else if (streaming) await motionFlow(folder)
  else if (standard) await standardFlow(folder)
  else {
    await enter()
    await dialog(folder)
  }
  assert.deepEqual(errors, [])
  assert.deepEqual(provider.errors, [])
  console.log("PASS provider exchange", provider.seen.length, "requests")
  await stop()
  remove()
  assert.deepEqual(bundles(), profile)
}
try {
  await main()
} catch (e) {
  if (p && !p.isClosed()) {
    await shot("error").catch(() => {})
    if (await panel().count()) {
      console.error(
        "UI:",
        redact(
          await at("body")
            .innerText({ timeout: 1800 })
            .catch(() => ""),
        ).slice(0, 360),
      )
    }
  }
  console.error(redact(e.stack ?? String(e)).slice(0, 980))
  console.error("errors:", errors.slice(0, 5), provider?.seen, provider?.errors.slice(0, 2))
  console.error(
    "diagnostics:",
    redact(log)
      .split("\n")
      .filter((l) => /error|fail|sleep|warn|missing|reject/i.test(l))
      .slice(-12)
      .join("\n")
      .slice(-1250),
  )
  process.exitCode = 1
} finally {
  await stop()
  provider?.close()
  rmSync(qa, { recursive: true, force: true })
}
