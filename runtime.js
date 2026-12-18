import { Worker } from "node:worker_threads"
import { maxSize, check, InputError } from "./engine/recording.js"

export const validSession = (s) => typeof s === "string" && /^[a-zA-Z0-9.:_-]{1,150}$/.test(s)
const stopped = "本次分析已中断，请重新创建分析。"

export class Runtime {
  #active = new Map()
  #listeners = new Set()
  #sequence = 0
  #reserved = 0
  #worker = null
  #records = new Set()
  hasRecord(sid) {
    return this.#records.has(sid)
  }
  constructor(directory) {
    this.directory = directory
  }

  // Bound all concurrent attachment and browser uploads before reading any bytes.
  async upload(source, length, sid, op, args = {}, signal) {
    check(
      Number.isSafeInteger(length) && length > 0 && length <= maxSize,
      "请选择非空文件，不超过 256 MiB。",
    )
    check(this.#reserved + length <= maxSize, "已有文件正在读取，请稍后再试。")
    this.#reserved += length
    try {
      const data = new ArrayBuffer(length)
      const buffer = new Uint8Array(data)
      let pos = 0
      for await (const chunk of source) {
        signal?.throwIfAborted()
        check(pos + chunk.byteLength <= length, "文件长度不符。")
        buffer.set(chunk, pos)
        pos += chunk.byteLength
      }
      check(pos === length, "文件数据不完整，请重新上传。")
      signal?.throwIfAborted()
      return await this.call(sid, op, args, data)
    } finally {
      this.#reserved -= length
    }
  }

  // One short-lived observer per live Web panel. The worker can win the
  // network race, so replay its bounded prefix only while that call is active.
  watch(sid, callId, send) {
    check(
      validSession(sid) && typeof callId === "string" && callId.length > 0 && callId.length <= 512,
      "会话或调用无效。",
    )
    check(this.#listeners.size < 24, "预览连接过多。")
    const observer = (job, frame) => {
      if (job.sid !== sid || job.callId !== callId) return
      if (!frame) this.#listeners.delete(observer)
      send(frame)
    }
    this.#listeners.add(observer)
    for (const job of this.#active.values())
      for (const frame of job.frames ?? []) observer(job, frame)
    return () => this.#listeners.delete(observer)
  }

  call(sid, op, args = {}, bytes) {
    check(validSession(sid), "dsh 会话无效。")
    check(this.#active.size < 48, "当前交互较多，请稍后再试。")
    if (!this.#worker) this.#start()
    const id = ++this.#sequence
    return new Promise((resolve, reject) => {
      const callId =
        (op.startsWith("native/") || op === "demo/synthetic") && args.auto ? args.callId : undefined
      this.#active.set(id, { resolve, reject, sid, callId, frames: callId ? [] : null })
      try {
        this.#worker.postMessage({ id, sid, op, args, bytes }, bytes ? [bytes] : [])
      } catch (e) {
        this.#active.delete(id)
        reject(e)
      }
    })
  }
  #start() {
    const worker = new Worker(new URL("./engine/worker.js", import.meta.url), {
      workerData: { directory: this.directory },
      execArgv: [],
      env: {},
      resourceLimits: { maxOldGenerationSizeMb: 512 },
    })
    this.#worker = worker
    worker.on("message", ({ id, error, value, status, records, progress }) => {
      if (worker !== this.#worker) return
      if (records) this.#records = new Set(records)
      const req = this.#active.get(id)
      if (!req) return
      if (progress) {
        if (req.frames && req.frames.length < 50) {
          req.frames.push(progress)
          for (const listener of this.#listeners) listener(req, progress)
        }
        return
      }
      if (req.callId) for (const listener of this.#listeners) listener(req, null)
      this.#active.delete(id)
      if (error) req.reject(Object.assign(new InputError(error), { status }))
      else req.resolve(value)
    })
    const lost = () => {
      if (worker !== this.#worker) return
      this.#worker = null
      this.#records.clear()
      for (const req of this.#active.values()) {
        if (req.callId) for (const listener of this.#listeners) listener(req, null)
        req.reject(new InputError(stopped))
      }
      this.#active.clear()
    }
    worker.on("error", lost)
    worker.on("exit", lost)
  }
  close() {
    return this.#worker?.terminate()
  }
}
