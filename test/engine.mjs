/** Offline numerical and session invariants, independent of any real EEG or API key. */
import assert from "node:assert/strict"
import test, { after } from "node:test"
import { tmpdir } from "node:os"
import { execFileSync } from "node:child_process"
import { mkdtempSync, readFileSync, existsSync, rmSync, readdirSync, statSync } from "node:fs"
import { join, resolve } from "node:path"
import { inflateSync } from "node:zlib"
import { Readable } from "node:stream"
import { pathToFileURL } from "node:url"
import { adjusted } from "../engine/calibration.js"
import { deepModel, deepStage } from "../engine/deep.js"
import { Analysis, quality } from "../engine/analysis.js"
import { inspect, read, hash, maxSize, resample, plan, InputError } from "../engine/recording.js"
import { display, relativePower, bandPower } from "../engine/spectrum.js"

const repo = resolve(import.meta.dirname, "..")
const qa = mkdtempSync(join(tmpdir(), "sleep-engine-"))
const python = process.env.PYTHON || "python"
const name = JSON.parse(readFileSync(join(repo, "package.json")))
const dist = existsSync(join(repo, "samples/index.json")) ? repo : join(qa, name.name)
execFileSync(python, [join(repo, "build/input_cases.py"), qa])
if (dist !== repo)
  execFileSync(python, [
    "-m",
    "zipfile",
    "-e",
    join(repo, "../outputs/plugins", name.name + "-" + name.version + ".zip"),
    qa,
  ])
const { Runtime } = await import(pathToFileURL(join(dist, "runtime.js")))
const { candidate, exampleRequested, localFile } = await import(pathToFileURL(join(dist, "tools.js")))
const { mentions, requestedHmc } = await import(pathToFileURL(join(dist, "registry.js")))
const refs = JSON.parse(readFileSync(join(qa, "references.json")))
const data = (file) => readFileSync(join(qa, file))
const sample = (file) => readFileSync(join(dist, "samples", file))
const npz = (file) => {
  const buf = data(file + ".npz")
  return read(buf, inspect(buf, "npz"))
}
after(() => rmSync(qa, { recursive: true, force: true }))

test("dsh sees one capability for compatible inputs without a language or keyword gate", () => {
  const file = (name) => ({
    name,
    get data() {
      throw Error("early read")
    },
  })
  assert.ok(candidate([], "看看昨晚各阶段的占比"))
  assert.ok(candidate([], "Wie habe ich geschlafen?"))
  assert.ok(!candidate([], "  "))
  assert.ok(candidate([file("record.npz")], "文件在这，接着做"))
  assert.ok(candidate([file("record.csv")], "继续"))
  assert.ok(candidate([file("x.NPZ")], ""))
  assert.ok(candidate([file("a.edf")], "请分析"))
  assert.ok(candidate([file("a.edf"), file("b.npz")], "帮我分期这些脑电"))
  assert.ok(!candidate([file("readme.md")], "这有一篇 EEG 论文"))
  assert.ok(exampleRequested("用内置示例分析睡眠分期"))
  assert.ok(exampleRequested("Review synthetic EEG"))
  assert.ok(!exampleRequested("用我的数据分析睡眠分期"))
})
test("files attached by the desktop app are read from the path in the user message", async () => {
  const paths = (text) => mentions(text).map((m) => m.path)
  assert.deepEqual(paths("@/data/night.csv 采样率 100 Hz"), ["/data/night.csv"])
  assert.deepEqual(paths('看看 @"/data/my night.EDF" 的质量'), ["/data/my night.EDF"])
  assert.deepEqual(paths("@C:\\sleep\\a.npz，分期"), ["C:\\sleep\\a.npz"])
  assert.equal(mentions("@C:\\sleep\\a.npz")[0].name, "a.npz")
  assert.deepEqual(paths("@a.csv @a.csv @b.v2.edf"), ["a.csv", "b.v2.edf"])
  assert.deepEqual(paths("/data/night.csv me@site.csv @notes.md @a.csv.gz @a.csv/b"), [])
  const folder = resolve(import.meta.dirname, "../samples")
  const file = await localFile("synthetic.npz", async () => folder)
  const chunks = []
  for await (const chunk of file.source) chunks.push(chunk)
  assert.equal(file.bytes, sample("synthetic.npz").length)
  assert.equal(hash(Buffer.concat(chunks)), hash(sample("synthetic.npz")))
  assert.equal(await localFile(folder), null)
  assert.equal(await localFile(join(folder, "missing.csv")), null)
})
test("only the internal demonstration action stages a known sample without an upload", async () => {
  const rt = new Runtime(join(qa, "example-markers"))
  try {
    await rt.call("pending", "upload/signal")
    await assert.rejects(rt.call("pending", "demo/synthetic", { auto: true }), /导入/)
    assert.equal((await rt.call("pending", "pending")).format, "csv")
    const staged = await rt.call("demo", "demo/synthetic", { auto: true })
    assert.equal(staged.example, "synthetic")
    assert.equal(staged.workspace, "analysis")
    assert.equal(staged.summary.yasa.sleep_min, 47.5)
    assert.ok(rt.hasRecord("demo"))
    await assert.rejects(rt.call("demo", "demo/synthetic", { auto: true }), /已有分析/)
  } finally {
    await rt.close()
  }
})
test("the same example supports QC without staging and an explicit deep follow-up", async () => {
  const runtime = new Runtime(join(qa, "demo-followup"))
  const bytes = sample("synthetic.npz")
  try {
    const uploaded = await runtime.upload(Readable.from([bytes]), bytes.length, "case", "native/npz", {
      auto: true, task: "quality", hash: "sha256:" + hash(bytes),
    })
    assert.equal(uploaded.staged, false)
    assert.equal(uploaded.example, "synthetic")
    const staged = await runtime.call("case", "tool", {
      name: "sleep_stage", args: { engine: "deep" },
    })
    assert.equal(staged.engine, "deep")
    assert.equal(staged.automatic.sleep_min, 49)
    assert.equal(staged.yasa.sleep_min, 47.5)
    assert.equal(staged.strategy_epochs.deep, 120)
    const queue = await runtime.call("case", "tool", {
      name: "sleep_queue", args: { mode: "quality", count: 2 },
    })
    assert.deepEqual(queue.records.map(r => r.id).sort((a, b) => a - b), [10, 23])
  } finally {
    await runtime.close()
  }
})
test("NPZ handles endian, memory order, byte and Unicode labels, stored and deflated arrays", () => {
  const a = npz("plain"),
    b = npz("other")
  assert.deepEqual(a.wave, b.wave)
  assert.deepEqual(a.device, b.device)
  assert.deepEqual(a.device.slice(4, 7), ["R", "BAD", "R"])
  assert.equal(a.meta.epochs, 10)
  for (const x of ["gaps", "objects", "bad_labels", "nonfinite", "flat", "length", "rate", "short"])
    assert.throws(() => npz(x), InputError)
  const broken = data("plain.npz")
  broken[301] ^= 1
  assert.throws(() => read(broken, inspect(broken, "npz")), InputError)
  assert.throws(() => inspect(broken, "zip"), InputError)
})
test("polyphase resampling and relative powers match independent scipy references", () => {
  for (const [rate, [x, y]] of Object.entries(refs.resampled)) {
    const actual = resample(x, +rate)
    assert.equal(actual.length, y.length)
    assert.ok(Math.max(...actual.map((v, i) => Math.abs(v - y[i]))) < 0.00001, rate + " Hz")
  }
  const epoch = npz("plain").wave.subarray(0, 3000)
  const absolute = Object.values(bandPower(epoch).absolute)
  for (const [j, v] of absolute.entries()) assert.ok(Math.abs(v - refs.uv2[j]) < 1e-9)
  const power = Object.values(relativePower(epoch))
  for (const [i, p] of power.entries()) assert.ok(Math.abs(p - refs.power[i]) <= 0.0000051)
  const preview = display(epoch)
  assert.equal(inflateSync(Buffer.from(preview.wave, "base64")).length, 6000)
  assert.equal(inflateSync(Buffer.from(preview.heat, "base64")).length, 8460)
})
test("CSV rejects missing rates, bad samples, gaps and drops only an incomplete tail", () => {
  const series = Array.from({ length: 30073 }, (_, i) => (i / 100).toFixed(2) + "," + Math.sin(i))
  const buf = Buffer.from("\ufefftime_s,eeg_uv\r\n" + series.join("\r\n"))
  const info = inspect(buf, "csv")
  const record = read(buf, info, { rate: 100 })
  assert.equal(record.wave.length, 30000)
  assert.equal(record.meta.trim_s, 0.73)
  for (const rate of [undefined, 0, 63, 99, 1025, 99.5])
    assert.throws(() => read(buf, info, { rate }), InputError)
  for (const invalid of ["5.50,3", "0.01,NaN", "0.01,", "0.01,1,1", "0.01,1e999", ""]) {
    const bad = Buffer.from("time_s,eeg_uv\n0,1\n" + invalid + "\n" + series.slice(2).join("\n"))
    assert.throws(() => read(bad, info, { rate: 100 }), InputError)
  }
})

function edf(names = ["EEG Fpz", "EEG C3", "EOG"], length = 300) {
  // Channels calibrated in mV. Only EEG entries should appear as EEG options.
  const n = names.length,
    head = 256 * (n + 1),
    seconds = length
  const buf = Buffer.alloc(head + seconds * 2 * n * 100)
  buf.fill(32, 0, head)
  for (const [i, v] of [
    [0, "0"],
    [8, "HEADER-ONLY"],
    [184, head],
    [192, "EDF+C"],
    [236, seconds],
    [244, 1],
    [252, n],
  ])
    buf.write(String(v), i)
  for (let i = 0; i < n; i++) {
    for (const [base, width, v] of [
      [0, 16, names[i]],
      [96, 8, "mV"],
      [104, 8, -0.1],
      [112, 8, 0.1],
      [120, 8, -1000],
      [128, 8, 1000],
      [216, 8, 100],
    ])
      buf.write(String(v), 256 + base * n + i * width)
    for (let j = 0; j < seconds; j++)
      for (let k = 0; k < 100; k++)
        buf.writeInt16LE((i + 1) * k, head + 2 * ((j * n + i) * 100 + k))
  }
  return buf
}
test("EDF requires lead choice, reads interleaved channels and checks physical scaling", () => {
  const buf = edf(),
    info = inspect(buf, "edf")
  assert.deepEqual(
    info.channels.map((c) => c.name),
    ["EEG C3", "EEG Fpz"],
  )
  assert.throws(() => read(buf, info), InputError)
  assert.throws(() => read(buf, info, { channel: 2 }), InputError)
  assert.throws(() => read(buf, info, { channel: 1, gain: 5 }), InputError)
  const rec = read(buf, info, { channel: 0 })
  assert.equal(rec.wave[1050], 10)
  assert.equal(rec.wave.at(-51), Math.fround(9.8))
  assert.ok(!JSON.stringify(new Analysis(rec).inspect()).includes("HEADER-ONLY"))
  assert.throws(() => inspect(buf.subarray(0, -1), "edf"), InputError)
  buf.write("EDF+D", 192)
  assert.throws(() => inspect(buf, "edf"), InputError)
})
test("plateau bounds distinguish a constant run from a low-amplitude trace", () => {
  const trace = Float32Array.from({ length: 3000 }, (_, i) => Math.sin(i) / 1000)
  assert.equal(quality(trace).qc, "flat")
  assert.equal(quality(trace).longest_flat, undefined)
  trace.fill(1, 52, 152)
  assert.equal(quality(trace).longest_flat, undefined)
  trace.fill(1, 152, 153)
  assert.deepEqual(quality(trace).longest_flat, {
    start_s: 0.52,
    end_exclusive_s: 1.53,
  })
  trace.fill(2, 2800)
  assert.deepEqual(quality(trace).longest_flat, {
    start_s: 28,
    end_exclusive_s: 30,
  })
})
test("quality picks up long plateaus, repeated extrema and sharp adjacent steps", () => {
  const trace = Float32Array.from({ length: 3000 }, (_, i) => Math.sin(i))
  trace.fill(0, 12, 113)
  trace.fill(200, 960, 970)
  const { qc, max_step } = quality(trace)
  assert.equal(qc, "flat,clip_suspect,jump")
  assert.ok([9.59, 9.69].includes(max_step.start_s))
})
test("one analysis backs tools, review, intervals and exports", () => {
  const buf = sample("synthetic.npz"),
    a = new Analysis(read(buf, inspect(buf, "npz", "synthetic")))
  assert.throws(() => a.focus(42), InputError)
  const check = a.inspect()
  assert.equal(check.flagged, 2)
  const s = a.stage()
  assert.equal(s.yasa.sleep_min, 47.5)
  assert.equal(s.comparable, 119)
  assert.equal(s.disagreements, 10)
  assert.equal(s.missing_other, 1)
  const first = a.pick({ count: 5 })
  assert.deepEqual(
    first.records.map((r) => r.id),
    [84, 97, 14, 87, 60],
  )
  assert.ok(
    first.records.every(
      (r, i, l) =>
        r.other !== "BAD" &&
        r.other !== r.yasa &&
        (!i || r.support_for_other >= l[i - 1].support_for_other),
    ),
  )
  const spread = a.pick({ count: 12, mode: "uncertainty", gap_minutes: 5 })
  assert.ok(
    spread.records.every((r, i, l) => l.slice(0, i).every((v) => Math.abs(v.id - r.id) >= 10)),
  )
  for (const args of [
    { count: 0 },
    { count: 201 },
    { first: 5, last: 3 },
    { mode: "bad" },
    { gap_minutes: -1 },
    { stage: "REM" },
  ])
    assert.throws(() => a.pick(args), InputError)
  const qc = a.pick({ mode: "quality", count: 2 }).records
  assert.deepEqual(
    qc.map((r) => r.id),
    [10, 23],
  )
  assert.deepEqual(qc[0].max_step, {
    start_s: 3.96,
    end_s: 3.97,
    delta_uv: -182.244,
  })
  assert.equal(qc[1].max_step, null)
  assert.equal(qc[0].longest_flat, undefined)
  assert.deepEqual(qc[1].longest_flat, { start_s: 6.4, end_exclusive_s: 7.9 })
  assert.deepEqual(a.tool("sleep_epoch", { epoch: 23 }).longest_flat, qc[1].longest_flat)
  const q = a.tool("sleep_window", { first: 0, last: 29 })
  assert.equal(q.total_min, 15)
  assert.equal(q.comparable, 29)
  const card = a.tool("sleep_epoch", { epoch: 10 })
  for (const k of ["sha", "lead", "display", "wave", "heat", "file", "samples"])
    assert.ok(!(k in card))
  assert.equal(card.features.max_step.delta_uv, -182.244)
  assert.equal(card.qc, "jump")
  assert.equal(card.nearby, undefined)
  assert.equal(card.features.rel_power, undefined)
  const evidence = a.tool("sleep_epoch", { epoch: 10, panel: "neighbors" })
  assert.deepEqual(
    evidence.nearby.map((r) => r.id),
    [7, 8, 9, 11, 12, 13],
  )
  assert.deepEqual(a.presentation().panel, {
    epoch: 10,
    name: "neighbors",
    revision: a.version,
  })
  assert.deepEqual(evidence.selection, [0, 29])
  assert.equal(evidence.features.rel_power, undefined)
  assert.deepEqual(evidence.features.max_step, card.features.max_step)
  assert.ok(a.tool("sleep_epoch", { panel: "bands" }).features.rel_power)
  assert.ok(a.tool("sleep_epoch", { panel: "scores" }).probabilities.W)
  assert.throws(() => a.tool("sleep_epoch", { epoch: 99, panel: "bad" }), InputError)
  assert.equal(a.selection, 10)
  assert.deepEqual(a.view, [0, 29])
  for (const i of [120, -1, 1.5, "9", NaN]) assert.throws(() => a.focus(i), InputError)
  assert.throws(
    () => a.tool("sleep_decide", { action: "change", epoch: 10, stage: "R" }),
    InputError,
  )
  assert.throws(() => a.decide({ action: "change", epoch: 10, stage: "W" }), InputError)
  a.decide({ action: "change", epoch: 10, stage: "N3" })
  assert.equal(a.summary().after_review.sleep_min, 48)
  assert.equal(a.summary().yasa.sleep_min, 47.5)
  assert.equal(a.summary(30, 119).changed, 0)
  assert.match(a.csv(), /change,N3/)
  assert.match(a.report(), /改判 N3/)
  a.decide({ action: "undo", epoch: 10 })
  assert.equal(a.summary().changed, 0)
  assert.equal(a.focus(64).id, 64)
  assert.deepEqual(a.view, [0, 119])
})
test("a named device profile scales only the staged EEG and stays reversible before review", () => {
  const plain = syntheticAnalysis()
  const base = plain.stage()
  assert.equal(base.gain, 1)
  assert.equal(base.device, "unknown")
  assert.equal(base.gain_note, undefined)
  const a = syntheticAnalysis()
  const wave = Float32Array.from(a.rec.wave)
  const scaled = a.stage(null, { device: "neuradock" })
  assert.equal(scaled.gain, 5)
  assert.equal(scaled.device, "neuradock")
  assert.match(scaled.gain_note, /NeuraDock/)
  assert.deepEqual(a.rec.wave, wave)
  assert.notDeepEqual(a.y, plain.y)
  assert.equal(a.effective().length, plain.y.length)
  // Same profile keeps the result; switching back restages from the raw signal.
  assert.equal(a.tool("sleep_stage", { device: "neuradock" }).gain, 5)
  assert.deepEqual(a.tool("sleep_stage", { device: "other" }).yasa, base.yasa)
  assert.throws(() => a.stage(null, { device: "guess" }), InputError)
  a.decide({ epoch: 3, action: "keep" })
  assert.throws(() => a.stage(null, { device: "neuradock" }), InputError)
  // A single-lead import asks for the device before an agent may stage it.
  const asked = syntheticAnalysis()
  asked.askDevice = true
  assert.throws(() => asked.tool("sleep_stage", {}), /用的是什么设备/)
  assert.equal(asked.tool("sleep_stage", { device: "unknown" }).gain, 1)
  assert.equal(asked.tool("sleep_stage", {}).device, "unknown")
})
test("no valid comparison means uncertainty and no disagreement result", () => {
  const a = new Analysis(read(sample("signal.csv"), inspect(sample("signal.csv"), "csv", "signal")))
  assert.equal(a.stage().disagreements, null)
  assert.equal(a.summary().compare_with, null)
  assert.throws(() => a.pick({ mode: "disagreement" }), InputError)
  assert.equal(a.pick({ count: 2 }).strategy, "低置信度")
  assert.equal(a.pick({ mode: "quality" }).available, 2)
  assert.match(a.report(), /无有效对照/)
})
test("only a matching, verified import streams final normalized stage labels", async () => {
  const runtime = new Runtime(join(qa, "stream-markers"))
  const sid = "stream-check",
    callId = "live-123",
    options = { auto: true, callId }
  const frames = [],
    foreign = [],
    removed = [],
    late = []
  const dispose = [
    runtime.watch("another", callId, (e) => foreign.push(e)),
    runtime.watch(sid, "other-turn", (e) => foreign.push(e)),
    runtime.watch(sid, callId, (e) => frames.push(e)),
  ]
  assert.throws(() => runtime.watch(sid, "", () => {}), /调用无效/)
  runtime.watch(sid, callId, (e) => removed.push(e))()
  try {
    const bytes = sample("synthetic.npz")
    await assert.rejects(
      runtime.upload(Readable.from([bytes]), bytes.length, sid, "native/npz", {
        ...options,
        hash: "mismatch",
      }),
    )
    assert.deepEqual(frames, [null])
    frames.length = 0
    let listenLate = false
    dispose.push(
      runtime.watch(sid, callId, (e) => {
        frames.push(e)
        if (!listenLate && e?.scanned) {
          listenLate = true
          // Subscribe between frames. Only an active job can be replayed.
          queueMicrotask(() => dispose.push(runtime.watch(sid, callId, (f) => late.push(f))))
        }
      }),
    )
    const response = await runtime.upload(Readable.from([bytes]), bytes.length, sid, "native/npz", {
      ...options,
      hash: "sha256:" + hash(bytes),
    })
    assert.equal(response.workspace, "analysis")
    assert.equal(frames[0].total, 120)
    assert.equal(frames.at(-1), null)
    assert.deepEqual(late, frames)
    assert.ok(frames.length <= 51)
    let scanned = 0
    const actual = [],
      peaks = []
    for (const frame of frames.slice(1, -1)) {
      if (frame.scanned) {
        assert.ok(frame.scanned > scanned)
        peaks.push(...frame.peaks)
        assert.equal(peaks.length, frame.scanned)
        assert.ok(frame.peaks.every((v) => v >= 0 && v <= frame.peakMax + 0.001))
        scanned = frame.scanned
      } else {
        assert.equal(scanned, frames[0].total)
        assert.equal(frame.offset, actual.length)
        actual.push(...frame.labels)
      }
    }
    assert.deepEqual(actual, (await runtime.call(sid, "state")).labels)
    const check = await runtime.call(sid, "tool", {
      name: "sleep_queue",
      args: { mode: "quality", count: 2 },
    })
    assert.deepEqual(
      check.records.map((r) => peaks[r.id]),
      check.records.map((r) => r.ptp_uv),
    )
    assert.doesNotMatch(JSON.stringify(frames), /wave|heat|lead|sha256|path|decision|scores/)
    dispose.push(runtime.watch(sid, callId, (e) => removed.push(e)))
    assert.deepEqual(removed, [])
    assert.deepEqual(foreign, [])
  } finally {
    for (const stop of dispose) stop()
    await runtime.close()
  }
})
test("packed worker enforces session isolation, explicit consent and verifiable attachments", async () => {
  const dir = join(qa, "markers"),
    rt = new Runtime(dir)
  const a = "new-100",
    b = "new-200",
    buf = sample("synthetic.npz")
  try {
    assert.throws(() => rt.call("../bad", "status"))
    await assert.rejects(rt.upload(Readable.from([buf]), maxSize + 1, a, "upload/npz"))
    await assert.rejects(rt.upload(Readable.from([buf]), buf.length + 1, a, "upload/npz"))
    await assert.rejects(
      rt.upload(Readable.from([buf]), buf.length, a, "native/npz", {
        hash: "wrong",
      }),
    )
    await rt.call(b, "upload/signal")
    const old = await rt.call(b, "prepare", { offline: true })
    await rt.call(b, "release", { instance: old.instance })
    assert.equal((await rt.call(b, "status")).retired, false)
    await rt.call(a, "upload/synthetic")
    await rt.call(a, "prepare", { offline: true })
    assert.equal(rt.hasRecord(a), false)
    await assert.rejects(rt.call(a, "tool", { name: "sleep_info" }), /仅计算/)
    await assert.rejects(rt.call(b, "state"), /记录/)
    await assert.rejects(rt.call(a, "upload/signal"), /已有分析/)
    await rt.call(a, "consent", { enable_chat: true })
    assert.equal(rt.hasRecord(a), true)
    const result = await rt.call(a, "tool", { name: "sleep_info" })
    assert.equal(result.epochs, 120)
    assert.equal(result.sha, undefined)
    assert.equal(result.lead, undefined)
    const meta = await rt.upload(Readable.from([buf]), buf.length, b, "native/npz", {
      hash: "sha256:" + hash(buf),
    })
    assert.equal(meta.example, "synthetic")
    await assert.rejects(rt.call(b, "release", { instance: old.instance }), /已释放或替换/)
    assert.equal((await rt.call(b, "status", { instance: old.instance })).expired, true)
    assert.equal((await rt.call(b, "status")).ready, true)
    await rt.call(b, "tool", { name: "sleep_stage" })
    await assert.rejects(rt.call(b, "consent", { image: true, epoch: 4 }), /改变/)
    await rt.call(b, "release")
    assert.equal(rt.hasRecord(b), false)
    assert.equal(rt.hasRecord(a), true)
    assert.equal((await rt.call(b, "status")).retired, true)
    assert.equal((await rt.call(a, "status")).ready, true)
    await assert.rejects(rt.call(b, "upload/signal"), /已有分析/)
  } finally {
    await rt.close()
  }
  const second = new Runtime(dir)
  try {
    assert.equal((await second.call(a, "status")).retired, true)
    for (const key of readdirSync(dir)) {
      assert.match(key, /^[a-f0-9]{64}$/)
      assert.equal(statSync(join(dir, key)).size, 0)
    }
  } finally {
    await second.close()
  }
})

function syntheticAnalysis() {
  const b = sample("synthetic.npz")
  return new Analysis(read(b, inspect(b, "npz", "synthetic")))
}
test("raw analyses preserve the recording grid and distinguish excluded epochs from zero counts", () => {
  const a = syntheticAnalysis()
  assert.throws(() => a.measurements(), InputError)
  assert.throws(() => a.tool("sleep_spectrum", { stage: "N2" }), InputError)
  assert.throws(() => a.tool("sleep_events", { event: "invalid" }), InputError)
  const quality = a.tool("sleep_quality", {})
  assert.deepEqual(quality.all.counts, { flat: 1, jump: 1, clip_suspect: 0 })
  assert.equal(quality.focus, 10)
  assert.equal(quality.all.minutes, 60)
  assert.equal(a.staged, false)
  const p = a.tool("sleep_spectrum", { band: "delta" })
  assert.equal(p.all.mean_relative.delta, 0.547562)
  assert.equal(p.all.minutes, 60)
  assert.equal(a.measurements().rows.length, 120)
  assert.equal(a.tool("sleep_window", { first: 10, last: 23 }).all.epochs, 14)
  assert.equal(a.measurements().rows[0].epoch, 10)
  const comp = a.tool("sleep_spectrum", { stage: "NREM", basis: "device" })
  assert.equal(comp.all.missing_labels, 1)
  assert.equal(a.staged, false)
  const ev = a.tool("sleep_events", { event: "spindles" })
  assert.deepEqual(
    ev.halves.map((x) => x.count),
    [18, 33],
  )
  assert.equal(a.detail(19).events[0].anchor_s, 575.67)
  const [event] = a.tool("sleep_epoch", { epoch: 19 }).events
  assert.deepEqual(event.within_epoch_s, {
    start: 5.36,
    anchor: 5.67,
    end: 5.88,
  })
  assert.deepEqual(event.from_record_start_s, {
    start: 575.36,
    anchor: 575.67,
    end: 575.88,
  })
  assert.equal(ev.examples[0].event.start_s, undefined)
  assert.ok(ev.examples[0].event.within_epoch_s)
  assert.equal(
    a.presentation().study.summary.examples[0].event.start_s,
    ev.examples[0].event.from_record_start_s.start,
  )
  assert.equal(a.measurements().events.find((v) => v.epoch === 19).start_s, 575.36)
  assert.equal(a.measurements().events.length, 51)
  assert.ok(!a.staged)
  a.tool("sleep_stage", {})
  const n2 = a.tool("sleep_events", {
    event: "spindles",
    clean: true,
    stage: "N2",
  })
  assert.deepEqual(
    n2.halves.map((x) => [x.minutes, x.count, x.per_min]),
    [
      [13, 18, 1.384615],
      [17.5, 31, 1.771429],
    ],
  )
  assert.equal(n2.all.count, 49)
  assert.equal(n2.stage_source, "YASA 原判")
  assert.equal(n2.changed_in_range, 0)
  assert.equal(n2.all.excluded, 1)
  const m = a.measurements()
  assert.equal(m.rows[23].events, null)
  assert.equal(m.rows.filter((x) => x.selected).length, 61)
  assert.ok(m.rows.some((x) => x.events === 0))
  assert.equal(
    m.rows.reduce((t, x) => t + (x.events ?? 0), 0),
    m.events.length,
  )
  assert.ok(!JSON.stringify(m).includes("nd_uv"))
  assert.ok(!a.presentation().study.events)
  const n3 = a.tool("sleep_events", { event: "slow_waves", stage: "N3" })
  assert.deepEqual(
    n3.halves.map((x) => [x.epochs, x.count, x.per_min]),
    [
      [17, 54, 6.352941],
      [1, 0, 0],
    ],
  )
  const none = a.tool("sleep_window", { first: 0, last: 0 })
  assert.equal(none.all.count, null)
  assert.equal(none.all.per_min, null)
  assert.equal(none.halves.length, 0)
  assert.equal(a.measurements().events.length, 0)
  assert.throws(() => a.analyze("spectrum", { stage: "invalid" }), InputError)
  assert.throws(() => a.analyze("spindles", { clean: 1 }), InputError)
  assert.throws(() => a.tool("sleep_spectrum", { first: 9, last: 3 }), InputError)
})
test("a change of staging source accounts for both directions after exclusions", () => {
  const a = syntheticAnalysis()
  a.stage()
  const raw = a.y.slice()
  // Construct a fixed label comparison. Only the source of labels changes.
  a.method = Array(a.n).fill("fusion")
  a.adjustedScores = a.p
  a.other = a.y.slice()
  a.comparator = "多导融合"
  a.other[13] = "W"
  a.other[15] = "W"
  a.other[84] = "N1"
  a.other[91] = "R"
  const args = { stage: "N1" }
  const initial = a.analyze("spectrum", args)
  assert.equal(initial.all.epochs, 5)
  assert.equal(initial.basis_change, undefined)
  const prior = a.measurements()
  const orig = a.analyze("spectrum", { ...args, basis: "yasa" })
  const change = orig.basis_change
  assert.equal(change.shared, 4)
  assert.deepEqual(
    change.entered.records.map((r) => r.epoch),
    [13, 15, 91],
  )
  assert.deepEqual(
    change.left.records.map((r) => [r.epoch, r.from, r.to]),
    [[84, "N1", "W"]],
  )
  assert.equal(change.from.source, "多导融合")
  assert.equal(change.to.source, "YASA 原判")
  assert.equal(change.minutes_delta, 1)
  assert.ok(
    Math.abs(
      change.entered.contribution_pp + change.left.contribution_pp - change.relative_delta_pp,
    ) < 0.000002,
  )
  assert.ok(change.entered.contribution_pp < 0)
  assert.ok(change.left.contribution_pp > 0)
  assert.match(change.explanation, /多导融合 → YASA 原判/)
  assert.ok(
    Math.abs(
      change.relative_delta_pp -
        100 * (orig.all.mean_relative.delta - initial.all.mean_relative.delta),
    ) < 0.00011,
  )
  assert.equal(a.tool("sleep_info", {}).study.basis_change, change)
  const next = a.measurements()
  assert.deepEqual(
    next.rows.map((r) => r.prior_selected),
    prior.rows.map((r) => r.selected),
  )
  assert.equal(a.presentation().study.priorSelected, undefined)
  assert.equal(a.tool("sleep_spectrum", { ...args, basis: "yasa" }).basis_change, change)
  const reverse = a.analyze("spectrum", args).basis_change
  assert.equal(reverse.entered.count, 1)
  assert.equal(reverse.left.count, 3)
  assert.equal(reverse.minutes_delta, -1)
  assert.equal(reverse.relative_delta_pp, -change.relative_delta_pp)
  assert.deepEqual(a.y, raw)
  assert.deepEqual(a.decisions, {})
  const queue = a.pick({ mode: "disagreement", stage: "N1" })
  assert.ok(queue.stage_note)
  assert.deepEqual(queue.basis_change, reverse)
  assert.equal(a.inspect().study, undefined)
  a.analyze("spectrum", args)
  a.analyze("spectrum", { ...args, basis: "yasa" })
  a.decide({ action: "change", epoch: 13, stage: "N2" })
  assert.equal(a.measurements().summary.basis_change, undefined)
  assert.equal(a.measurements().rows[0].prior_selected, undefined)
  for (const patch of [
    { clean: true },
    { band: "theta" },
    { stage: "N2" },
    { first: 5 },
    { last: 90 },
  ]) {
    a.analyze("spectrum", args)
    assert.equal(
      a.analyze("spectrum", { ...args, basis: "yasa", ...patch }).basis_change,
      undefined,
    )
  }
})
test("masked event counts keep zero-event epochs, missing rates and bounded examples", () => {
  const a = syntheticAnalysis()
  a.stage()
  a.other = Array(a.n).fill("W")
  const params = { stage: "N2", clean: true }
  const base = a.analyze("spindles", params)
  const empty = a.analyze("spindles", { ...params, basis: "device" })
  const change = empty.basis_change
  assert.equal(change.to.epochs, 0)
  assert.equal(change.to.per_min, null)
  assert.equal(change.rate_delta_per_min, null)
  assert.equal(change.left.contribution_per_min, null)
  assert.equal(change.entered.per_min, null)
  assert.equal(change.left.count, base.all.epochs)
  assert.equal(change.left.records.length, 12)
  assert.equal(change.truncated, true)
  assert.ok(change.left.records.some((r) => r.events === 0))
  const ledger = a.measurements().rows.filter((r) => r.prior_selected)
  assert.equal(ledger.length, base.all.epochs)
  assert.ok(ledger.every((r) => !r.selected && !r.qc))
  a.other = a.y.slice()
  a.other[19] = "W"
  a.other[23] = "N1"
  const event = a.analyze("spindles", { ...params, basis: "device" })
  const delta = a.analyze("spindles", params).basis_change
  assert.equal(delta.shared, 60)
  assert.equal(delta.entered.contribution_per_min, delta.rate_delta_per_min)
  assert.equal(delta.entered.per_min, 2)
  assert.equal(delta.entered.count, 1)
  assert.equal(delta.entered.records[0].events, 1)
  assert.ok(Math.abs(delta.rate_delta_per_min - (base.all.per_min - event.all.per_min)) < 0.000002)
})
test("low confidence flags never stand in for human decisions", () => {
  const a = syntheticAnalysis()
  a.stage()
  const before = a.y.slice()
  const response = a.tool("sleep_queue", { mode: "uncertainty", count: 5 })
  assert.deepEqual(
    response.records.map((x) => x.id),
    [90, 15, 91, 84, 88],
  )
  assert.ok(response.records.every((x) => !("suggestion" in x)))
  assert.deepEqual(a.effective(), before)
  const raw = a.tool("sleep_spectrum", { stage: "N2", basis: "yasa" })
  a.decide({ action: "change", epoch: 78, stage: "N1" })
  assert.equal(a.measurements().summary.all.epochs, raw.all.epochs)
  const reviewed = a.tool("sleep_spectrum", { stage: "N2" })
  assert.equal(reviewed.all.epochs, raw.all.epochs - 1)
  assert.equal(reviewed.changed_in_range, 1)
  assert.match(reviewed.stage_source, /改判 1 段/)
  assert.equal(a.tool("sleep_window", { first: 0, last: 60 }).changed_in_range, 0)
  a.tool("sleep_spectrum", { stage: "N2" })
  assert.equal(a.measurements().rows[78].selected, false)
  a.decide({ action: "undo", epoch: 78 })
  assert.equal(a.measurements().summary.all.epochs, raw.all.epochs)
  assert.equal(a.measurements().summary.stage_source, "YASA 原判")
  a.decide({ action: "defer", epoch: 78 })
  assert.equal(a.measurements().summary.changed_in_range, 0)
  assert.deepEqual(a.y, before)
  assert.deepEqual(a.effective(), before)
  assert.match(a.csv(), /effective,model,automatic,method/)
})
test("route keeps true chin channels separate, selects intact EEG and drops unavailable auxiliary data", () => {
  const buf = edf(["EEG C4-M1", "EEG C3-M2", "EOG E1-M2", "EMG chin", "EMG LEG", "ECG"], 660)
  const info = inspect(buf, "edf")
  assert.equal(info.channels.length, 2)
  assert.equal(info.auxiliary.emg.length, 1)
  assert.equal(info.auxiliary.eog.length, 1)
  assert.deepEqual(plan(buf, info), { channel: 0, eog: 0, emg: 0 })
  assert.deepEqual(plan(buf, info, "eeg"), { channel: 0, eog: -1, emg: -1 })
  assert.throws(() => plan(buf, info, "random"), InputError)
  const n = 6,
    head = 256 * (n + 1)
  const flat = (i, epoch) => {
    for (let j = epoch * 30; j < (epoch + 1) * 30; j++)
      buf.fill(0, head + (j * n + i) * 200, head + (j * n + i + 1) * 200)
  }
  flat(0, 10)
  assert.deepEqual(plan(buf, info), { channel: 1, eog: 0, emg: 0 })
  assert.equal(plan(buf, info, "first").channel, 0)
  flat(2, 3)
  const a = new Analysis(read(buf, info, { channel: 0 }))
  const summary = a.stage()
  assert.equal(a.y[10], "BAD")
  assert.equal(summary.yasa.unscored_min, 0.5)
  assert.deepEqual(summary.model_epochs, {
    "eeg-emg": 10,
    missing: 1,
    "eeg-eog-emg": 11,
  })
  assert.deepEqual(a.summary(1, 2).model_epochs, { "eeg-emg": 2 })
  assert.equal(a.detail(10).features.rel_power.delta, null)
  assert.equal(a.detail(10).score, null)
  assert.equal(a.presentation().scores[10], null)
  assert.ok(!JSON.stringify(a.inspect()).includes("E1-M2"))
  assert.throws(() => a.decide({ epoch: 10, action: "change", stage: "W" }), InputError)
  const power = a.tool("sleep_spectrum", {})
  assert.equal(power.all.epochs, 21)
  assert.equal(power.all.excluded, 1)
  assert.equal(a.measurements().rows[10].delta_fraction, null)
  const z = a.tool("sleep_events", {
    event: "slow_waves",
    first: 10,
    last: 10,
  })
  assert.equal(z.all.minutes, 0)
  assert.equal(z.all.count, null)
  const csv = a.csv().trim().split(/\r?\n/)
  assert.equal(csv.length, 23)
  assert.equal(csv[11].split(",")[4], "BAD")
  const low = edf(["EEG C3", "EOG", "EMG submental"])
  low.write("1       ", 256 + 216 * 3 + 2 * 8)
  const packed = Buffer.concat([
    low.subarray(0, 1024),
    ...Array.from({ length: 300 }, (_, j) => low.subarray(1024 + j * 600, 1024 + j * 600 + 402)),
  ])
  const details = inspect(packed, "edf")
  assert.deepEqual(details.excluded, [{ role: "emg", rate: 1, reason: "rate" }])
  assert.equal(plan(packed, details).emg, -1)
})

test("accuracy-first requests use only supported leads, default staging and source controls remain separate", () => {
  const base = ["EEG C4-M1", "EEG C3-M2", "EEG F4-M1", "EOG E1-M2", "EMG chin"]
  const buf = edf(base, 690)
  const info = inspect(buf, "edf")
  const adaptive = plan(buf, info, "adaptive")
  assert.deepEqual(adaptive, plan(buf, info, "fusion"))
  assert.equal(adaptive.profile, "fusion")
  assert.equal(plan(buf, info).profile, undefined)
  assert.equal(plan(buf, info, "eeg").eog, -1)
  for (const names of [
    base.slice(0, 1),
    base.slice(0, 2),
    ["EEG Fpz", "EEG C3-M2"],
    [...base, "F4-M1"],
    [...base, "C4-M1"],
  ]) {
    const sample = edf(names)
    const entry = inspect(sample, "edf")
    assert.deepEqual(plan(sample, entry, "adaptive"), plan(sample, entry))
  }
  for (const format of ["npz", "csv"]) assert.deepEqual(plan(buf, { format }, "adaptive"), {})
})
test("multilead reports distinguish the measured primary EEG from additional votes without exporting EDF headers", () => {
  for (const [primary, other] of [
    ["C4-M1", "C3-M2"],
    ["C3-M2", "C4-M1"],
  ]) {
    const buf = edf(["EEG " + primary, other, "EEG F4-M1", "EEG PRIVATE"], 690)
    const info = inspect(buf, "edf")
    const choice = plan(buf, info, "adaptive")
    const rec = read(buf, info, choice)
    assert.equal(rec.meta.primary_eeg, primary)
    assert.deepEqual(rec.meta.extra_eeg, [other, "F4-M1"])
    const tool = new Analysis(rec).inspect()
    assert.equal(tool.primary_eeg, primary)
    assert.deepEqual(tool.extra_eeg, rec.meta.extra_eeg)
    assert.doesNotMatch(JSON.stringify(tool), /PRIVATE|HEADER-ONLY/)
    const basic = read(buf, info, { ...plan(buf, info), channel: 3 })
    assert.equal(basic.meta.primary_eeg, undefined)
    assert.doesNotMatch(JSON.stringify(basic.meta), /PRIVATE|HEADER-ONLY/)
  }
})
test("site-specific calibration needs an affirmative source and request in this turn", () => {
  for (const text of [
    "这份记录来自 HMC 1.1，请用同中心校准分期，保留 YASA 原判。",
    "来自HMC 1.1，使用校准，不要改判。",
    "Recording from HMC v1.1. Please calibrate.",
  ])
    assert.ok(requestedHmc(text), text)
  for (const text of [
    "HMC 1.1 是什么？",
    "这个文件来自 HMC 1.1",
    "来源未知，试试 HMC 1.1 校准",
    "如果来自 HMC 1.1 就校准",
    "我不确定它来自 HMC 1.1。可以校准吗",
    "并非来自 HMC 1.1，请勿校准",
    "这份数据来自 HMC 1.1，不要校准",
    "来自 HMC 1.10，请校准",
    "Not from HMC 1.1, no calibration",
    "HMC 1.1 calibration for best accuracy",
    "记录来自其他中心，通道和 HMC 1.1 相同。请校准。",
  ])
    assert.ok(!requestedHmc(text), text)
})

test("fusion reuses auxiliary features, preserves gaps and keeps the unadjusted output", () => {
  const names = ["EEG C4-M1", "EEG C3-M2", "EEG F4-M1", "EOG E1-M2", "EMG chin"]
  const make = () => edf(names, 690)
  const buf = make(),
    info = inspect(buf, "edf")
  assert.equal(plan(buf, info).profile, undefined)
  assert.throws(() => read(buf, info, plan(buf, info, "hmc")), InputError)
  assert.throws(() => plan(buf, { format: "npz" }, "fusion"), InputError)
  const data = read(buf, info, plan(buf, info, "fusion"))
  assert.deepEqual(data.meta.extra_eeg, ["C3-M2", "F4-M1"])
  const a = new Analysis(data)
  const results = a.stage()
  assert.equal(results.selected_model, "多导融合")
  assert.equal(results.changed, 0)
  assert.deepEqual(a.effective(), a.other)
  const runs = [0, 1, 2].map((channel) => {
    const z = new Analysis(read(buf, info, { channel }))
    z.stage()
    return z.p
  })
  assert.deepEqual(a.p, runs[0])
  for (const [i, row] of a.adjustedScores.entries()) {
    assert.ok(row)
    row.forEach((v, k) =>
      assert.ok(Math.abs(v - runs.reduce((s, r) => s + r[i][k], 0) / 3) < 1e-12),
    )
  }
  const automatic = a.automatic.slice()
  const target = automatic[0] === "N1" ? "W" : "N1"
  a.decide({ epoch: 0, action: "change", stage: target })
  assert.equal(a.effective()[0], target)
  assert.deepEqual(a.automatic, automatic)
  assert.equal(a.summary().changed, 1)
  assert.equal(a.analyze("spectrum", { stage: target }).changed_in_range, 1)
  const report = a.measurements()
  assert.equal(report.rows[0].effective, target)
  assert.equal(report.rows[0].automatic, automatic[0])
  a.decide({ epoch: 0, action: "undo" })
  assert.equal(a.summary().changed, 0)
  assert.deepEqual(a.effective(), automatic)
  const csv = a.csv().trim().split("\r\n")
  const header = csv[0].split(",")
  assert.equal(csv.length, 24)
  for (const field of ["automatic", "method", "yasa", "effective", "p_W", "automatic_p_W"])
    assert.ok(header.includes(field))
  assert.ok(csv.slice(1).every((r) => r.split(",").length === header.length))
  const broken = read(buf, info, plan(buf, info, "fusion"))
  broken.blank = [11]
  for (const lead of broken.extra) lead.blank = [2]
  const b = new Analysis(broken)
  assert.deepEqual(b.stage().strategy_epochs, { deep: 0, hmc: 0, fusion: 11, primary: 11, missing: 1 })
  assert.equal(b.effective()[11], "BAD")
  assert.deepEqual(b.p[3], b.adjustedScores[3])
})
test("optional local calibration respects hard gaps, current epoch and finite posteriors", () => {
  const left = [0.1, 0.2, 0.4, 0.2, 0.1],
    right = [0.2, 0.3, 0.1, 0.2, 0.2]
  const row = adjusted([left, null, right], 0)
  assert.deepEqual(row, adjusted([left], 0))
  assert.equal(adjusted([left, null, right], 1), null)
  assert.ok(Math.abs(row.reduce((a, b) => a + b) - 1) < 1e-12)
  assert.notDeepEqual(row, adjusted([left, right], 0))
  const x = syntheticAnalysis()
  x.stage()
  assert.equal(x.summary().automatic, undefined)
  assert.equal(x.presentation().selected_model, undefined)
})
// Same generator as the NumPy reference (MINSTD is exact in float64).
function deepSignal(epochs, seed) {
  const n = epochs * 3000,
    noise = new Float64Array(3 * n)
  let state = seed
  for (let i = 0; i < 3 * n; i++) {
    state = (state * 48271) % 2147483647
    noise[i] = state / 2147483647 - 0.5
  }
  const eeg = new Float32Array(n),
    eog = new Float32Array(n),
    emg = new Float32Array(n)
  for (let t = 0; t < n; t++) {
    const e = Math.floor(t / 3000)
    const amp = 10 + 30 * (0.5 + 0.5 * Math.sin((2 * Math.PI * e) / 20))
    eeg[t] =
      amp * Math.sin((2 * Math.PI * 1.5 * t) / 100) +
      8 * Math.sin((2 * Math.PI * 10 * t) / 100) * (e % 5 === 0) +
      15 * noise[t]
    eog[t] = 20 * Math.sin((2 * Math.PI * 0.3 * t) / 100) + 5 * noise[n + t]
    emg[t] = (5 + 10 * (e % 7 < 2)) * noise[2 * n + t]
  }
  return { eeg, eog, emg }
}
const argmax = (r) => r.indexOf(Math.max(...r))
test("the deep stager reproduces the NumPy reference and ignores a constant gain", () => {
  const { meta } = deepModel()
  const { eeg, eog, emg } = deepSignal(meta.check.epochs, meta.check.seed)
  for (const [mode, got] of [
    ["single", deepStage(eeg)],
    ["psg", deepStage(eeg, eog, emg)],
  ]) {
    const want = meta.check[mode]
    assert.equal(got.length, want.length)
    let worst = 0
    for (const [i, row] of got.entries()) {
      assert.equal(argmax(row), argmax(want[i]), mode + " #" + i)
      for (let k = 0; k < 5; k++) worst = Math.max(worst, Math.abs(row[k] - want[i][k]))
    }
    assert.ok(worst < 1e-5, mode + " max difference " + worst)
  }
  const base = deepStage(eeg),
    scaled = deepStage(Float32Array.from(eeg, (v) => v * 5))
  let worst = 0
  for (const [i, row] of base.entries())
    for (let k = 0; k < 5; k++) worst = Math.max(worst, Math.abs(row[k] - scaled[i][k]))
  assert.ok(worst < 1e-4, "gain changed probabilities by " + worst)
})
test("the deep model is the default automatic scheme for uploads and needs no device question", () => {
  const buf = sample("synthetic.npz")
  const a = new Analysis(read(buf, inspect(buf, "npz")))
  a.askDevice = true
  const s = a.tool("sleep_stage", {})
  assert.equal(s.engine, "deep")
  assert.equal(s.selected_model, "深度模型")
  assert.equal(s.compare_with, "深度模型")
  assert.equal(s.gain, 1)
  assert.equal(s.strategy_epochs.deep + s.strategy_epochs.missing, a.n)
  assert.ok(s.strategy_epochs.deep > 100)
  assert.equal(s.device_check.compare_with, "设备")
  assert.ok(s.device_check.comparable > 100)
  assert.match(s.engine_note, /不依赖设备增益/)
  assert.equal(s.automatic.sleep_min + s.automatic.minutes.W + s.automatic.unscored_min, s.total_min)
  // Confidence and stage filters follow the automatic scheme.
  const q = a.pick({ mode: "uncertainty", count: 3 })
  const auto = q.records.map((r) => r.automatic_score)
  assert.deepEqual(auto, [...auto].sort((x, y) => x - y))
  assert.ok(a.pick({ mode: "all", stage: "N2", count: 200 }).records.every((r) => r.automatic === "N2"))
  assert.match(a.csv(), /,deep,/)
  // YASA on request: back to the device comparison, which needs the device answer.
  const b = new Analysis(read(buf, inspect(buf, "npz")))
  b.askDevice = true
  assert.throws(() => b.tool("sleep_stage", { engine: "yasa" }), /用的是什么设备/)
  const y = b.tool("sleep_stage", { engine: "yasa", device: "unknown" })
  assert.equal(y.engine, "yasa")
  assert.equal(y.compare_with, "设备")
  assert.equal(y.automatic, undefined)
  assert.deepEqual(y.yasa, s.yasa)
  // Switching models before any review restages; afterwards it is refused.
  assert.equal(b.tool("sleep_stage", { engine: "deep" }).selected_model, "深度模型")
  assert.equal(b.tool("sleep_stage", { engine: "yasa" }).compare_with, "设备")
  b.decide({ epoch: 5, action: "keep" })
  assert.throws(() => b.stage(null, { engine: "deep" }), InputError)
  assert.throws(() => b.stage(null, { engine: "lightgbm" }), InputError)
})

