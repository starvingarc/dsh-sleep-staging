/** One serial CPU lane per dsh host. Inputs stay in memory until release,
 * expiry or shutdown. Only a hash of a chat-enabled session is persisted
 * to prevent accidentally joining an earlier transcript to a new recording. */
import { randomUUID } from "node:crypto"
import { parentPort, workerData } from "node:worker_threads"
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { Analysis, defaultEngine, deviceQuestion, singleLead } from "./analysis.js"
import { check, hash, inspect, plan, read, recognized, InputError, maxSize } from "./recording.js"

const jobs = new Map()
const idle = 2 * 60 * 60 * 1000
const root = workerData.directory
const marker = (sid) => join(root, hash(sid))
const retired = "该会话已有分析记录。请从睡眠分期工作台新建分析，每个会话只使用一份记录。"
const sampleRoot = new URL("../samples/", import.meta.url)
const examples = JSON.parse(readFileSync(new URL("index.json", sampleRoot), "utf8"))
const forget = () => {
  for (const [key, value] of jobs) if (Date.now() - value.latest > idle) jobs.delete(key)
}
// The host only needs ids to resolve which tools the current agent can see.
const records = () =>
  Array.from(jobs)
    .filter(([, j]) => j.work && !j.offline)
    .map(([key]) => key)
setInterval(() => {
  const size = jobs.size
  forget()
  if (size !== jobs.size) parentPort.postMessage({ records: records() })
}, 60 * 1000).unref()
// dsh reuses a blank session after an offline-only review. Persist a marker
// only when a model can access results. Active offline sessions are protected
// by the in-memory job and the per-record revision passed by the browser.
function bindChat(sid) {
  mkdirSync(root, { mode: 0o700, recursive: true })
  try {
    writeFileSync(marker(sid), "", { flag: "wx", mode: 0o600 })
  } catch (error) {
    if (error.code === "EEXIST") throw new InputError(retired)
    throw error
  }
}
function prepare(sid, job, options) {
  check(job.pending && !job.work, "请先选择一份记录。")
  check(typeof options.offline === "boolean", "请选择计算方式。")
  const rec = read(job.pending.data, job.pending.info, options)
  if (!options.offline) bindChat(sid)
  job.work = new Analysis(rec)
  job.work.instance = randomUUID()
  job.offline = options.offline
  delete job.pending
  return job.work
}
function upload(sid, op, args, bytes, send) {
  check(!jobs.get(sid)?.work && !existsSync(marker(sid)), retired)
  check(jobs.has(sid) || jobs.size < 6, "工作台已有 6 份记录，请先释放不再使用的分析。")
  const [origin, ext] = op.split("/")
  const demo = op === "demo/synthetic"
  if (demo) check(!jobs.has(sid), "请先完成当前文件的导入。")
  const sample =
    (origin === "upload" || demo) && Object.hasOwn(examples, ext) ? examples[ext] : null
  const data = sample ? readFileSync(new URL(sample.file, sampleRoot)) : bytes
  check(data && data.length > 0 && data.length <= maxSize, "请选择 256 MiB 以内的一份脑电文件。")
  let reserved = 0
  for (const [key, item] of jobs)
    if (key !== sid) {
      reserved += item.pending?.data.length ?? item.work?.rec.wave.byteLength ?? 0
      for (const v of Object.values(item.work?.rec.aux ?? {})) reserved += v.byteLength
      for (const v of item.work?.rec.extra ?? []) reserved += v.wave.byteLength
    }
  check(reserved + data.length <= maxSize * 1.5, "请先释放其他会话中的记录，再导入大文件。")
  const digest = hash(data)
  const native = origin === "native"
  if (native && !args.local) check("sha256:" + digest === args.hash, "dsh 附件摘要校验失败。")
  const example = Object.keys(examples).find((key) => examples[key].sha256 === digest) ?? null
  if (sample) check(example === ext, "内置示例校验失败，请重新安装插件。")
  const info = inspect(data, sample?.format ?? ext, example)
  if (info.format === "edf") info.recommended = plan(data, info)
  const job = { pending: { data, info }, latest: Date.now(), offline: true }
  jobs.set(sid, job)
  if (!native && !demo) return info
  const known =
    info.format === "edf" &&
    recognized(info.channels[0].name) &&
    (info.channels.length === 1 || /\bC[34]\b/i.test(info.channels[0].name))
  if (!example && info.format !== "npz" && !known)
    return {
      pending: true,
      format: info.format,
      workspace: "confirm",
      next: "请用户在工作台确认 EEG 导联或 CSV 采样率，再继续。请勿假设采样参数或使用其他工具读取文件。",
    }
  try {
    const task = args.task ?? "stage"
    check(
      ["stage", "quality", "spectrum", "spindles", "slow_waves"].includes(task),
      "不支持此分析。",
    )
    const analysis = prepare(sid, job, { offline: false, ...plan(data, info, args.route) })
    if (!args.auto) return analysis.rec.meta
    if (task !== "stage") {
      const summary = analysis.analyze(task, { band: args.band })
      return {
        ...analysis.rec.meta,
        workspace: "analysis",
        staged: false,
        summary,
        next:
          (example ? "本次为合成示例。" : "") +
          "已绘制对应图表。无需分期。可用 sleep_epoch 定位，按需继续独立分析。",
      }
    }
    analysis.askDevice = !example && singleLead(analysis.rec, info)
    // The deep model (default) is gain-free; only an explicit YASA request needs the device.
    const engine = args.engine ?? defaultEngine(analysis.rec)
    if (analysis.askDevice && engine === "yasa" && !args.device) {
      const summary = analysis.analyze("quality", {})
      return {
        ...analysis.rec.meta,
        workspace: "analysis",
        staged: false,
        need_device: true,
        summary,
        next: "已完成质控并显示图表。" + deviceQuestion,
      }
    }
    // Confirmation, a bad digest or an invalid recording never starts a stream.
    const progress = args.callId ? send : undefined
    progress?.({ total: analysis.n, example, format: info.format })
    analysis.action = "sleep_import"
    const result = analysis.stage(progress, { device: args.device, engine })
    analysis.pick({ count: 5 })
    return {
      ...analysis.rec.meta,
      workspace: "analysis",
      staged: true,
      summary: result,
      next:
        (example ? "这是内置合成示例，请在回答中标明。" : "") +
        (result.engine === "deep"
          ? "已完成分期并显示交互图表。自动方案为深度模型，不依赖设备增益，无需询问设备；YASA 原判仅作对照。"
          : "已完成 YASA 分期并显示交互图表。") +
        "用 sleep_queue 筛选、sleep_epoch 定位用户要查看的目标段、sleep_window 调整选区、sleep_export 准备导出。按期比较用 sleep_spectrum 或 sleep_events，优先复核用 sleep_queue 的 uncertainty 模式。无需命令行、读文件或重新绘图。按 summary.automatic.minutes 报各期分钟数，无此项时用 summary.yasa.minutes，段号从 #0 开始。模拟对照或设备标签不是真值。仅供研究，复核由用户决定。",
    }
  } catch (error) {
    jobs.delete(sid)
    throw error
  }
}

function dispatch({ id, sid, op, args, bytes }) {
  forget()
  if (op.startsWith("upload/") || op.startsWith("native/") || op === "demo/synthetic")
    return upload(sid, op, args, bytes ? Buffer.from(bytes) : null, (progress) =>
      parentPort.postMessage({ id, progress }),
    )
  const job = jobs.get(sid),
    w = job?.work
  if (args.instance !== undefined && args.instance !== w?.instance) {
    if (op === "status") return { ready: false, expired: true, retired: true }
    throw new InputError("这份记录已释放或替换，请重新打开工作台。")
  }
  if (op === "release") {
    jobs.delete(sid)
    return { ok: true }
  }
  if (op === "status")
    return job
      ? {
          ready: !!w,
          offline: job.offline,
          version: w?.version ?? -1,
          busy: "",
          calls: 0,
          error: "",
          image: null,
        }
      : { ready: false, expired: true, retired: existsSync(marker(sid)) }
  check(job, "本会话没有记录或已释放，请在睡眠分期工作台选择文件或示例。")
  job.latest = Date.now()
  if (op === "pending") return job.pending?.info ?? {}
  if (op === "prepare") return prepare(sid, job, args).presentation()
  check(w, "请在工作台确认采样参数后再分析。")
  switch (op) {
    case "state":
      return w.presentation()
    case "consent":
      if (args.enable_chat === true && job.offline) {
        bindChat(sid)
        job.offline = false
      }
      if (args.image === true) {
        check(!job.offline, "请先开启模型对话。")
        check(w.staged || w.study, "请先完成分析。")
        check(args.epoch === w.selection, "所选段已改变，请先确认当前片段。")
      }
      return { ok: true }
    case "tool":
      check(!job.offline, "此记录选择了仅计算。请在工作台中明确开启对话。")
      return w.tool(args.name, args.args ?? {})
    case "detail":
      return w.detail(args.epoch, true)
    case "export/measurements":
      return w.measurements()
    case "export/csv":
      return w.csv()
    case "export/md":
      return w.report()
    case "analyze":
      w.analyze(args.kind, args)
      break
    case "compute":
      {
        const follow = !!w.study
        const focus = w.selection,
          [first, last] = w.view
        w.stage()
        if (!w.queue) w.pick({ count: 5, first, last })
        if (follow) w.selection = focus
      }
      break
    case "decision":
      w.decide(args)
      break
    case "select":
      w.focus(args.epoch)
      break
    case "window":
      w.tool("sleep_window", args)
      break
    case "filter":
      w.pick(args)
      break
    default:
      throw new InputError("未知操作。")
  }
  w.action = op
  return w.presentation()
}
parentPort.on("message", (message) => {
  const { id } = message
  try {
    parentPort.postMessage({ id, value: dispatch(message), records: records() })
  } catch (error) {
    const known = error instanceof InputError
    parentPort.postMessage({
      id,
      error: known ? error.message : "计算失败，请核对插件完整性、数据格式及 dsh 目录权限。",
      status: known ? 400 : 500,
      records: records(),
    })
  }
})
