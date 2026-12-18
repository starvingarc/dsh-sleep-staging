import { compareBasis, measure } from "./measures.js"
import { combine } from "./calibration.js"
import { deepStage } from "./deep.js"
import { check } from "./recording.js"
import { extract, labels, predict } from "./model.js"
import { display, quantile, relativePower } from "./spectrum.js"

const modes = {
  disagreement: "分期分歧",
  uncertainty: "低置信度",
  quality: "质量提示",
  transition: "分期转换",
  all: "按时间",
}
const hints = { flat: "平坦", clip_suspect: "疑似削顶", jump: "急跳" }
const limits =
  "睡眠脑电的研究性估计，分数未经个体校准。质量提示不代表原因，对照标签不是真值。不可用于临床诊断。"
const round = (value, digits = 5) => (Number.isFinite(value) ? Number(value.toFixed(digits)) : null)
const byStage = (fn) => Object.fromEntries(labels.map((k, i) => [k, fn(k, i)]))
const counts = (y) => byStage((k) => y.filter((v) => v === k).length)
const clock = (i) =>
  [Math.floor(i / 120), Math.floor(i / 2) % 60, (i % 2) * 30]
    .map((s) => String(s).padStart(2, "0"))
    .join(":")
// In the UI and files coordinates are relative to the whole recording.
// Group both coordinate systems explicitly for a model looking at one epoch.
function eventForAgent({ epoch, start_s, anchor_s, end_s, ...other }) {
  const relative = (s) => round(s - 30 * epoch, 2)
  return {
    epoch,
    within_epoch_s: {
      start: relative(start_s),
      anchor: relative(anchor_s),
      end: relative(end_s),
    },
    from_record_start_s: { start: start_s, anchor: anchor_s, end: end_s },
    ...other,
  }
}
const eventTimeNote =
  "within_epoch_s 是段内秒，跨段起止可越过 0 或 30。from_record_start_s 是距记录起点的秒数。"
function stats(y) {
  const epochs = counts(y)
  return {
    epochs,
    minutes: byStage((k) => epochs[k] / 2),
    sleep_min: (epochs.N1 + epochs.N2 + epochs.N3 + epochs.R) / 2,
    unscored_min: y.filter((k) => k === "BAD").length / 2,
    fraction_of_record_pct: byStage((k) => round((100 * epochs[k]) / y.length, 1)),
  }
}

// Quality is assessed on the unfiltered, physical 100 Hz trace. Never remove
// flagged epochs from denominators or guess the cause from a single channel.
export function quality(x) {
  const lo = Math.min(...x),
    hi = Math.max(...x)
  let run = 1,
    longest = 1,
    flatEnd = 1,
    clip = false,
    max = 0,
    offset = 0
  const diffs = new Float64Array(x.length - 1)
  for (let i = 1; i < x.length; i++) {
    const d = x[i] - x[i - 1]
    diffs[i - 1] = d
    if (Math.abs(d) > Math.abs(max)) {
      max = d
      offset = i - 1
    }
    run = d === 0 ? run + 1 : 1
    if (run > longest) {
      longest = run
      flatEnd = i + 1
    }
    if (run >= 10 && (x[i] === lo || x[i] === hi)) clip = true
  }
  const median = quantile(diffs.sort(), 0.5)
  const mad = quantile(diffs.map((d) => Math.abs(d - median)).sort(), 0.5)
  const flags = []
  if (hi - lo < 0.01 || longest >= 101) flags.push("flat")
  if (clip && hi - lo >= 0.01) flags.push("clip_suspect")
  const jump = Math.abs(max) > Math.max(10, 20 * 1.4826 * mad)
  if (jump) flags.push("jump")
  return {
    qc: flags.join(","),
    ptp: hi - lo,
    // Sample bounds use the same half-open time convention as the stage rows.
    ...(longest >= 101
      ? {
          longest_flat: {
            start_s: (flatEnd - longest) / 100,
            end_exclusive_s: flatEnd / 100,
          },
        }
      : {}),
    ...(jump
      ? {
          max_step: {
            start_s: offset / 100,
            end_s: (offset + 1) / 100,
            delta_uv: round(max, 3),
          },
        }
      : {}),
  }
}

// Software gain applied to the EEG before YASA, by recording device. Only a
// device the user has named changes it. NeuraDock uses the public NeuraDock tutorial's
// fixed replay gain. It is a published setting, not a calibration estimated here.
export const devices = { unknown: 1, other: 1, neuradock: 5 }
// Staging models. "deep" (default): the frozen gain-free network becomes the automatic scheme and YASA
// stays as the original call for comparison and review queues. "yasa": the 0.3.6 behaviour.
export const engines = { deep: "深度模型", yasa: "YASA" }
// Fusion and HMC calibration build on YASA scores. The built-in synthetic example demonstrates the
// simulated comparison track; a network trained on real EEG says nothing about a synthetic signal.
export const defaultEngine = (rec) => (rec.meta.profile || rec.meta.example ? "yasa" : "deep")
// A single-lead file carries no reliable device information. Ask once, never guess.
export const deviceQuestion =
  "这是单条脑电的记录，分期前需要知道记录设备。请只用一句话问用户：用的是什么设备、电极戴在哪（例如额头、头顶或耳后），不知道也可以。得到回答后用 sleep_stage 并设 device：NeuraDock 头带用 neuradock，其他设备用 other，不知道用 unknown。"
export const singleLead = (rec, info) =>
  !rec.meta.profile && (info.format !== "edf" || info.channels.length === 1)

export class Analysis {
  constructor(rec) {
    this.rec = rec
    this.n = rec.meta.epochs
    this.invalid = new Set(rec.blank ?? [])
    this.study = null
    this.comparator = rec.device?.some((k) => k !== "BAD")
      ? rec.meta.example
        ? "模拟对照"
        : "设备"
      : null
    // With the deep model the comparison track becomes YASA versus the model; the device
    // labels then stay in the CSV and in summary.device_check only.
    this.deviceComparator = this.comparator
    this.other = rec.device ?? Array(this.n).fill("BAD")
    this.view = [0, this.n - 1]
    this.selection = 0
    this.queue = null
    this.decisions = {}
    this.version = 0
    this.action = ""
    this.exportReady = false
  }
  get staged() {
    return !!this.y
  }
  valid(i) {
    check(Number.isInteger(i) && i >= 0 && i < this.n, `段号范围为 #0 到 #${this.n - 1}。`)
    return i
  }
  bounds(first = 0, last = this.n - 1) {
    check(this.valid(first) <= this.valid(last), "起始段不能晚于结束段。")
    return [first, last]
  }
  samples(i) {
    return this.rec.wave.subarray(i * 3000, (i + 1) * 3000)
  }
  inspect() {
    if (!this.flags) {
      this.flags = Array.from({ length: this.n }, (_, i) => quality(this.samples(i)))
      for (const id of this.invalid) {
        this.flags[id].qc = "flat"
        this.flags[id].longest_flat = { start_s: 0, end_exclusive_s: 30 }
        delete this.flags[id].max_step
      }
      this.qc = this.flags.map((f) => f.qc)
      this.version++
    }
    return {
      ...this.rec.meta,
      flagged: this.qc.filter(Boolean).length,
      active_analysis: this.study?.summary.kind ?? (this.staged ? "stage" : "quality"),
      ...(this.study ? { study: { ...this.study.summary, examples: undefined } } : {}),
      unscored: this.staged ? this.y.filter((k) => k === "BAD").length : null,
      model_epochs: this.models,
      qc_counts: Object.fromEntries(
        Object.entries(hints).map(([k, v]) => [v, this.qc.filter((s) => s.includes(k)).length]),
      ),
      staged: this.staged,
      focus: this.selection,
      view: this.view,
      compare_with: this.comparator,
      queue: this.queue?.ids.slice(0, 12) ?? null,
      queue_scope: this.queue
        ? {
            first: this.queue.first,
            last: this.queue.last,
            mode: this.queue.mode,
            stage: this.queue.stage,
            count: this.queue.count,
            gap_minutes: this.queue.gap_minutes,
          }
        : null,
      reviews: Object.keys(this.decisions).length,
      review_here: this.decisions[this.selection] ?? null,
    }
  }
  stage(progress, { device, engine } = {}) {
    const chosen = device ?? this.device ?? "unknown"
    check(Object.hasOwn(devices, chosen), "请选择有效的记录设备。")
    check(
      devices[chosen] === 1 || !this.rec.meta.profile,
      "NeuraDock 设备档案只用于单导分期，请改用常规分期。",
    )
    // Multi-EEG fusion and the HMC calibration are built on YASA scores; they keep YASA as the automatic scheme.
    const using = engine ?? this.engine ?? defaultEngine(this.rec)
    check(Object.hasOwn(engines, using), "请选择有效的分期模型。")
    check(using === "yasa" || !this.rec.meta.profile, "多导融合和 HMC 校准基于 YASA，请改用 engine=yasa。")
    if (this.staged && (devices[chosen] !== this.gain || using !== this.engine)) {
      check(!Object.keys(this.decisions).length, "已有人工复核记录，不能更换设备档案或分期模型。请新建会话。")
      this.y = null
      this.queue = null
      this.method = null
      this.exportReady = false
    }
    this.device = chosen
    this.gain = devices[chosen]
    this.engine = using
    if (!this.staged) {
      this.inspect()
      const batch = Math.ceil(this.n / 24)
      const peakMax = progress && Math.max(...this.flags.map((f) => f.ptp))
      let scanned = 0
      const publish = (n) => {
        if (!progress || n <= scanned || (n - scanned < batch && n < this.n)) return
        progress({
          scanned: n,
          peakMax,
          peaks: this.flags.slice(scanned, n).map((f) => round(f.ptp, 3)),
        })
        scanned = n
      }
      // A completely flat EEG epoch is a break, never a wake or sleep label.
      // Only use a companion channel when aligned and present for this entire run.
      const p = Array(this.n).fill(null)
      const deep = this.engine === "deep"
      const alternatives = this.rec.meta.profile || deep ? Array(this.n).fill(null) : null
      const model = Array(this.n).fill("missing")
      let first = 0
      for (const end of [...this.invalid, this.n]) {
        if (end - first >= 10) {
          const crop = (x) => x.subarray(3000 * first, 3000 * end)
          const aux = Object.fromEntries(
            Object.entries(this.rec.aux ?? {})
              .filter(([k]) => !this.rec.chosen[k].missing.some((i) => i >= first && i < end))
              .map(([k, v]) => [k, crop(v)]),
          )
          const eeg = crop(this.rec.wave)
          const features = extract(
            this.gain === 1 ? eeg : Float32Array.from(eeg, (v) => v * this.gain),
            progress && ((i) => publish(first + i)),
            aux,
          )
          for (const [j, row] of features.entries()) {
            if (!row.every(Number.isFinite)) continue
            const scores = predict(row, features.model)
            if (!scores.every(Number.isFinite)) continue
            p[first + j] = scores
            model[first + j] = features.model
          }
          if (deep) {
            // Same run and the same companion channels as YASA. No gain: the network is scale-free.
            const rows = deepStage(eeg, aux.eog ?? null, aux.emg ?? null)
            for (const [j, row] of rows.entries())
              alternatives[first + j] = row.every(Number.isFinite)
                ? { posterior: row, mode: "deep" }
                : p[first + j] && { posterior: p[first + j], mode: "primary" }
          } else if (alternatives) {
            const rows = combine(
              this.rec.extra,
              features,
              p.slice(first, end),
              first,
              this.rec.meta.profile,
            )
            for (const [j, row] of rows.entries()) alternatives[first + j] = row
          }
        }
        first = end + 1
      }
      publish(this.n)
      this.p = p
      this.model = model
      this.models = Object.fromEntries(
        [...new Set(model)].map((k) => [k, model.filter((v) => v === k).length]),
      )
      this.score = p.map((scores) => (scores ? Math.max(...scores) : null))
      this.y = p.map((scores, i) => (scores ? labels[scores.indexOf(this.score[i])] : "BAD"))
      if (alternatives) {
        this.method = alternatives.map((v) => v?.mode ?? "missing")
        this.adjustedScores = alternatives.map((v) => v?.posterior ?? null)
        this.other = this.adjustedScores.map((row) =>
          row ? labels[row.indexOf(Math.max(...row))] : "BAD",
        )
        this.comparator = this.method.includes("deep")
          ? "深度模型"
          : this.method.includes("hmc")
            ? "HMC 校准"
            : this.method.includes("fusion")
              ? "多导融合"
              : "主导联回退"
      } else {
        // Back to the recording's own comparison track after a switch from the deep model.
        this.method = null
        this.adjustedScores = null
        this.other = this.rec.device ?? Array(this.n).fill("BAD")
        this.comparator = this.deviceComparator
      }
      this.support = this.other.map((v, i) =>
        v === "BAD" || !p[i] ? null : p[i][labels.indexOf(v)],
      )
      if (progress)
        for (let offset = 0; offset < this.n; offset += batch)
          progress({ offset, labels: (deep ? this.automatic : this.y).slice(offset, offset + batch) })
      this.version++
    }
    if (this.study) {
      this.study = null
      this.version++
    }
    return this.summary()
  }
  analyze(kind, args = {}, preserve = false) {
    const study = measure(this, kind, args)
    // A live selection follows edits. Do not imply a human has reviewed
    // anything just because the view follows the current stage labels.
    if (study.summary.basis === "reviewed") {
      const { first, last } = study.summary.all
      const edits = Object.entries(this.decisions).filter(
        ([k, d]) => +k >= first && +k <= last && d.action === "change",
      ).length
      study.summary.changed_in_range = edits
      const source = this.method ? this.comparator : "YASA 原判"
      study.summary.stage_source = edits ? source + " · 选区内改判 " + edits + " 段" : source
    }
    compareBasis(this, this.study, study)
    this.study = study
    this.view = [study.summary.all.first, study.summary.all.last]
    if (!preserve || this.selection < this.view[0] || this.selection > this.view[1])
      this.selection = study.ids[0] ?? this.view[0]
    this.action = "sleep_" + (kind === "slow_waves" || kind === "spindles" ? "events" : kind)
    this.exportReady = false
    this.version++
    const output = { ...study.summary, focus: this.selection }
    if (study.events.length) {
      output.examples = output.examples.map((v) =>
        v.event ? { ...v, event: eventForAgent(v.event) } : v,
      )
      output.notes += eventTimeNote
    }
    return output
  }
  requireStage() {
    check(this.staged, "请先运行 sleep_stage 完成分期。")
  }
  get automatic() {
    return this.method ? this.other : this.y
  }
  effective() {
    return this.automatic.map((v, i) => this.decisions[i]?.stage ?? v)
  }
  summary(first, last, show = false) {
    this.requireStage()
    const [a, b] = this.bounds(first, last)
    if (show) {
      this.view = [a, b]
      if (this.selection < a || this.selection > b) this.selection = a
      this.version++
    }
    const y = this.y.slice(a, b + 1),
      c = this.other.slice(a, b + 1),
      e = this.effective().slice(a, b + 1)
    const qc = this.qc.slice(a, b + 1).filter(Boolean).length
    const auto = this.automatic.slice(a, b + 1)
    const changed = auto.filter((v, i) => v !== e[i]).length
    const comparable = c.filter((v, i) => v !== "BAD" && y[i] !== "BAD").length
    const disagreements = c.filter((v, i) => v !== "BAD" && y[i] !== "BAD" && y[i] !== v).length
    const reviewed = Object.entries(this.decisions).filter(([i]) => +i >= a && +i <= b)
    return {
      first: a,
      last: b,
      start: clock(a),
      end_exclusive: clock(b + 1),
      total_min: y.length / 2,
      gain: this.gain ?? 1,
      device: this.device ?? "unknown",
      ...(this.gain > 1
        ? {
            gain_note: `按 NeuraDock 头带设备档案，脑电乘以 ${this.gain} 后再分期（NeuraDock 公开教程的固定增益，未独立校准）。`,
          }
        : {}),
      engine: this.engine,
      ...(this.engine === "deep"
        ? {
            engine_note:
              "自动方案为冻结的深度模型（双分支卷积加双向 GRU，公开数据训练），按整夜对数域中心化，不依赖设备增益，无需询问设备。yasa 为对照用的原判。模型可能漏判 N3、少判 N1，结果需人工复核。",
          }
        : {}),
      yasa: stats(y),
      ...(this.method
        ? {
            automatic: stats(auto),
            selected_model: this.comparator,
            strategy_epochs: Object.fromEntries(
              ["deep", "hmc", "fusion", "primary", "missing"].map((k) => [
                k,
                this.method.slice(a, b + 1).filter((x) => x === k).length,
              ]),
            ),
            method_note:
              "automatic 为选用方案，yasa 为主导联原判。两者差异不属于人工改判。使用自动结果报告时长，after_review 存在时为人工改判后的结果。",
          }
        : {}),
      model_epochs: Object.fromEntries(
        Object.keys(this.models)
          .map((k) => [k, this.model.slice(a, b + 1).filter((m) => k === m).length])
          .filter(([, n]) => n),
      ),
      compare_with: this.comparator,
      comparison: this.comparator ? counts(c) : null,
      comparison_unit: this.comparator ? "段（30 秒）" : null,
      comparable,
      missing_other: c.filter((v) => v === "BAD").length,
      disagreements: this.comparator ? disagreements : null,
      disagreement_pct: comparable ? round((disagreements * 100) / comparable, 1) : null,
      transitions: y.filter((v, i) => i > 0 && v !== "BAD" && y[i - 1] !== "BAD" && v !== y[i - 1])
        .length,
      qc,
      changed,
      pending: reviewed.filter(([, v]) => v.action === "defer").length,
      reviewed: reviewed.length,
      ...(changed ? { after_review: stats(e) } : {}),
      ...(this.engine === "deep" && this.deviceComparator
        ? { device_check: this.deviceCheck(a, b) }
        : {}),
      example: this.rec.meta.example,
      quality_summary: `所查范围内有 ${qc} 段质量提示，共 ${y.length} 段。未分期的 ${stats(y).unscored_min} 分钟保留在记录内，不计为睡眠。`,
    }
  }
  // Agreement of the automatic scheme with the recording's own device (or simulated) labels.
  deviceCheck(a, b) {
    const d = this.rec.device.slice(a, b + 1),
      auto = this.automatic.slice(a, b + 1)
    const comparable = d.filter((v, i) => v !== "BAD" && auto[i] !== "BAD").length
    const same = d.filter((v, i) => v !== "BAD" && auto[i] !== "BAD" && v === auto[i]).length
    return {
      compare_with: this.deviceComparator,
      comparable,
      agreement_pct: comparable ? round((same * 100) / comparable, 1) : null,
      note: "设备或模拟标签不是真值，只作参照。",
    }
  }
  row(i) {
    this.valid(i)
    return {
      id: i,
      at: clock(i),
      end_exclusive: clock(i + 1),
      yasa: this.y?.[i] ?? null,
      model: this.model?.[i] ?? null,
      score: round(this.score?.[i]),
      ...(this.method
        ? {
            automatic: this.other[i],
            method: this.method[i],
            automatic_score: this.adjustedScores[i]
              ? round(Math.max(...this.adjustedScores[i]))
              : null,
          }
        : {}),
      other: this.other[i],
      support_for_other: round(this.support?.[i], 8),
      qc: this.qc[i],
      ...(this.flags[i].longest_flat ? { longest_flat: this.flags[i].longest_flat } : {}),
      review: this.decisions[i] ?? null,
    }
  }
  pick({
    mode = this.comparator ? "disagreement" : "uncertainty",
    count = 10,
    stage = "all",
    first,
    last,
    gap_minutes = 0,
  } = {}) {
    this.requireStage()
    const [a, b] = this.bounds(first, last)
    check(typeof mode === "string" && Object.hasOwn(modes, mode), "未知筛选方式。")
    check(
      mode !== "disagreement" || this.comparator,
      "没有有效对照，无法计算分歧。请按低置信度、分期转换或质量提示筛选。",
    )
    check(stage === "all" || labels.includes(stage), "请选择有效分期。")
    check(Number.isInteger(count) && count >= 1 && count <= 200, "请把名单数量设在 1 到 200 之间。")
    check(
      Number.isInteger(gap_minutes) && gap_minutes >= 0 && gap_minutes <= 1440,
      "最小间隔需为 0 至 1440 分钟的整数。",
    )
    const candidates = []
    // With the deep model, stage filters, confidence and transitions follow the automatic scheme;
    // disagreement still ranks by YASA's support for the automatic label.
    const deep = this.engine === "deep"
    const y = deep ? this.other : this.y
    const score = deep ? this.adjustedScores.map((r) => (r ? Math.max(...r) : null)) : this.score
    for (let i = a; i <= b; i++) {
      if (stage !== "all" && y[i] !== stage) continue
      if (["uncertainty", "transition"].includes(mode) && y[i] === "BAD") continue
      if (mode === "transition" && y[i - 1] === "BAD") continue
      if (mode === "disagreement" && (this.support[i] === null || this.y[i] === this.other[i]))
        continue
      if (mode === "quality" && !this.qc[i]) continue
      if (mode === "transition" && (!i || y[i] === y[i - 1])) continue
      const rank =
        mode === "disagreement"
          ? this.support[i]
          : mode === "quality"
            ? -this.flags[i].ptp
            : mode === "all"
              ? i
              : score[i]
      candidates.push({ i, rank })
    }
    candidates.sort((a, b) => a.rank - b.rank || a.i - b.i)
    const ids = []
    for (const { i } of candidates) {
      if (ids.every((j) => Math.abs(j - i) >= 2 * gap_minutes)) ids.push(i)
      if (ids.length === count) break
    }
    const contrast = this.study?.summary.basis_change
    this.study = null
    this.queue = {
      mode,
      stage,
      count,
      first: a,
      last: b,
      available: candidates.length,
      gap_minutes,
      ids,
    }
    this.view = [a, b]
    this.selection = ids[0] ?? (this.selection < a || this.selection > b ? a : this.selection)
    this.version++
    return {
      strategy: modes[mode],
      ...(mode === "disagreement" && stage !== "all"
        ? {
            stage_note: deep
              ? "此名单只筛选深度模型的期别，无法说明双向换入和换出。"
              : "此名单只筛选主导联 YASA 的期别，无法说明双向换入和换出。",
          }
        : {}),
      ...(mode === "disagreement" &&
      contrast &&
      (stage === "all" || stage === contrast.stage) &&
      contrast.first === a &&
      contrast.last === b
        ? { basis_change: contrast }
        : {}),
      available: candidates.length,
      selected: ids.length,
      gap_minutes,
      requested: count,
      compare_with: this.comparator,
      focus: ids[0] ?? null,
      records: ids.slice(0, 12).map((i) => ({
        ...this.row(i),
        ...(mode === "quality"
          ? {
              ptp_uv: round(this.flags[i].ptp, 3),
              max_step: this.flags[i].max_step ?? null,
            }
          : {}),
      })),
      ...(mode === "quality"
        ? {
            quality_note:
              "每条记录对应一个 30 秒片段。jump 急跳，按 max_step 的 |delta_uv| 比较相邻采样变化，空表示未检出。flat 平坦，longest_flat 是段内最长连续等值区间（秒，右端不含）。没有时间时只报提示。clip_suspect 疑似削顶，ptp_uv 峰峰值。",
          }
        : {}),
      shown_on_chart: ids.length,
    }
  }
  focus(i = this.selection) {
    check(this.staged || this.study, "请先读取一份记录。")
    this.selection = this.valid(i)
    if (i < this.view[0] || i > this.view[1]) {
      if (this.study)
        this.analyze(
          this.study.summary.kind,
          { ...this.study.params, first: 0, last: this.n - 1 },
          true,
        )
      else this.view = [0, this.n - 1]
    }
    this.version++
    return this.detail(i)
  }
  detail(i, show = false) {
    check(this.staged || this.study, "请先读取一份记录。")
    this.valid(i)
    const x = this.samples(i),
      mean = x.reduce((s, v) => s + v, 0) / x.length
    const { qc, ptp, max_step } = this.flags[i]
    const features = {
      epoch_id: i,
      start_s: i * 30,
      ptp_uv: round(ptp, 3),
      rms_uv: round(Math.sqrt(x.reduce((s, v) => s + (v - mean) ** 2, 0) / x.length), 3),
      rel_power: this.invalid.has(i)
        ? Object.fromEntries(["delta", "theta", "alpha", "sigma", "beta"].map((k) => [k, null]))
        : relativePower(x),
      recovery: this.rec.meta.example ? "合成信号" : "上传信号",
      qc,
      ...(max_step ? { max_step } : {}),
    }
    const nearby = []
    for (let j = Math.max(0, i - 3); j < Math.min(i + 4, this.n); j++)
      if (j !== i) nearby.push(this.row(j))
    return {
      ...this.row(i),
      compare_with: this.comparator,
      features,
      probabilities: this.p?.[i] ? byStage((k, j) => round(this.p[i][j])) : null,
      events: this.study?.events.filter((e) => e.epoch === i) ?? [],
      nearby,
      ...(show
        ? { display: display(x) }
        : {
            limits,
            nearby_note: `nearby 不含当前 #${i}。当前段质量提示为${qc || "无"}。请分别说明，不要把邻段合并成含当前段的连续范围。`,
          }),
    }
  }
  decide({ epoch, action, stage }) {
    this.requireStage()
    const i = this.valid(epoch)
    check(["undo", "keep", "change", "defer"].includes(action), "未知的复核操作。")
    check(this.automatic[i] !== "BAD" || ["defer", "undo"].includes(action), "未分期片段仅可暂缓。")
    const oldStage = this.decisions[i]?.stage
    if (action === "undo") delete this.decisions[i]
    else {
      if (action === "change")
        check(
          labels.includes(stage) && stage !== this.automatic[i],
          "请选择与当前自动分期不同的分期。",
        )
      this.decisions[i] = { action, stage: action === "change" ? stage : null }
    }
    this.version++
    this.exportReady = false
    if (this.study && (oldStage ?? null) !== (this.decisions[i]?.stage ?? null)) {
      delete this.study.summary.basis_change
      delete this.study.priorSelected
    }
    if (this.study?.params.basis === "reviewed" && this.study.params.stage !== "all")
      this.analyze(this.study.summary.kind, this.study.params, true)
  }
  presentation() {
    const { meta, lead, sha } = this.rec
    return {
      instance: this.instance,
      meta: { ...meta, lead, sha, auxiliary: this.rec.detail ?? {} },
      study: this.study && { ...this.study, events: undefined, priorSelected: undefined },
      missing: [...this.invalid],
      ...(this.method ? { automatic: this.automatic, selected_model: this.comparator } : {}),
      qc: this.qc,
      focus: this.selection,
      view: this.view,
      staged: this.staged,
      queue: this.queue,
      decisions: this.decisions,
      export_ready: this.exportReady,
      version: this.version,
      action: this.action,
      panel: this.panel,
      ...(this.flags ? { inspection: this.inspect() } : {}),
      ...(this.staged
        ? {
            summary: this.summary(),
            current: this.summary(...this.view),
            labels: this.y,
            other: this.other,
            scores: this.score.map((v) => round(v)),
            effective: this.effective(),
          }
        : {}),
    }
  }
  tool(name, args) {
    this.action = name
    switch (name) {
      case "sleep_quality":
        return this.analyze("quality", args)
      case "sleep_spectrum":
        return this.analyze("spectrum", args)
      case "sleep_events":
        check(["spindles", "slow_waves"].includes(args.event), "请选择事件类型。")
        return this.analyze(args.event, args)
      case "sleep_info":
        return this.inspect()
      case "sleep_stage":
        // Only YASA depends on the amplitude scale, so only YASA needs the device question.
        check(
          !this.askDevice ||
            (args?.engine ?? this.engine ?? defaultEngine(this.rec)) !== "yasa" ||
            args?.device ||
            this.device,
          deviceQuestion,
        )
        return this.stage(null, args)
      case "sleep_queue":
        return this.pick(args)
      case "sleep_window":
        if (this.study)
          return this.analyze(this.study.summary.kind, {
            ...this.study.params,
            first: args.first,
            last: args.last,
          })
        return this.summary(args.first, args.last, true)
      case "sleep_epoch": {
        const panel = args.panel
        check(
          panel === undefined || ["scores", "neighbors", "bands", "wave"].includes(panel),
          "未知片段视图。",
        )
        if (panel === "scores") this.requireStage()
        const detail = this.focus(args.epoch)
        if (panel)
          this.panel = {
            name: panel,
            epoch: detail.id,
            revision: this.version,
          }
        const result = {
          ...this.row(detail.id),
          example: this.rec.meta.example,
          features: { max_step: detail.features.max_step ?? null },
          selection: [...this.view],
          events: detail.events.slice(0, 12).map(eventForAgent),
          ...(detail.events.length ? { event_time_note: eventTimeNote } : {}),
          event_count: detail.events.length,
          guidance:
            "图表已定位。只回答用户要求的数值。质量提示无法确定成因或解释模型归因。只有用户可保留、改判或暂缓，禁止代办或承诺代办。",
        }
        if (panel === "neighbors")
          return {
            ...result,
            nearby: detail.nearby,
            nearby_note: detail.nearby_note,
            shown:
              "已展开前后最多各三段，记录边界处按实际数量显示。统计范围保持不变。任务已完成，无需再调用 sleep_window 放大。",
          }
        if (panel === "scores") return { ...result, probabilities: detail.probabilities, limits }
        if (panel === "bands") return { ...result, features: detail.features, limits }
        return result
      }
      case "sleep_export":
        if (this.study) {
          this.exportReady = true
          this.version++
          return {
            available: ["HTML", "CSV", "JSON"],
            selection: this.view,
            focus: this.selection,
            kind: this.study.summary.kind,
            next: "已准备当前选区的分析结果，可在下载图标选择图文报告或数值表。",
          }
        }
        this.requireStage()
        this.exportReady = true
        this.version++
        return {
          available: ["HTML", "Markdown", "CSV"],
          selection: this.view,
          focus: this.selection,
          review: this.decisions[this.selection] ?? null,
          total_epochs: this.n,
          next: "已准备好下载。点击对话下方的下载图标可选格式，CSV 始终含全程。只需回复选区、用户询问的结果及复核状态。defer 表示暂缓，不能当作已确认。",
        }
      default:
        check(false, "未知工具。")
    }
  }
  measurements() {
    check(this.study, "请先选择质控、频谱或事件检测。")
    const { summary, params, timeline, events } = this.study
    const rows = []
    for (let i = params.first; i <= params.last; i++) {
      const selected = timeline[i] !== null
      rows.push({
        epoch: i,
        start_s: i * 30,
        selected,
        ...(this.study.priorSelected ? { prior_selected: this.study.priorSelected[i] } : {}),
        qc: this.qc[i],
        ptp_uv: round(this.flags[i].ptp, 3),
        ...(this.staged
          ? {
              yasa: this.y[i],
              review: this.decisions[i]?.action ?? "",
              ...(this.method ? { automatic: this.automatic[i], method: this.method[i] } : {}),
              effective: this.decisions[i]?.stage ?? this.automatic[i],
            }
          : {}),
        ...(this.comparator ? { comparison: this.other[i] } : {}),
        ...(summary.kind === "spectrum"
          ? Object.fromEntries(
              ["delta", "theta", "alpha", "sigma", "beta"].flatMap((k) => [
                [k + "_fraction", selected ? round(this.spectra[i].relative[k], 8) : null],
                [k + "_uv2", selected ? round(this.spectra[i].absolute[k], 8) : null],
              ]),
            )
          : {}),
        ...(["slow_waves", "spindles"].includes(summary.kind) ? { events: timeline[i] } : {}),
      })
    }
    return {
      schema: 1,
      summary,
      rows,
      events,
      sha256: this.rec.sha,
      source: this.rec.meta,
    }
  }
  csv() {
    this.requireStage()
    const rows = [
      [
        "epoch",
        "start",
        "end_exclusive",
        "source",
        "yasa",
        ...labels.map((k) => "p_" + k),
        "comparison",
        "other",
        "qc",
        "rank",
        "review",
        "effective",
        "model",
        "automatic",
        "method",
        ...labels.map((k) => "automatic_p_" + k),
      ],
    ]
    const ranks = new Map(this.queue?.ids.map((id, i) => [id, i + 1]))
    const final = this.effective()
    for (let i = 0; i < this.n; i++)
      rows.push([
        i,
        clock(i),
        clock(i + 1),
        this.rec.meta.example ? "synthetic" : "upload",
        this.y[i],
        ...(this.p[i]?.map((v) => round(v, 8)) ?? Array(5).fill("")),
        this.comparator ?? "",
        this.other[i] === "BAD" ? "" : this.other[i],
        this.qc[i].replaceAll(",", "|"),
        ranks.get(i) ?? "",
        this.decisions[i]?.action ?? "",
        final[i],
        this.model[i],
        this.automatic[i],
        this.method?.[i] ?? (this.y[i] === "BAD" ? "missing" : "primary"),
        ...((this.adjustedScores ?? this.p)[i]?.map((v) => round(v, 8)) ?? Array(5).fill("")),
      ])
    // Only closed-vocabulary and numeric cells. Never use a user filename or EDF header.
    return "\ufeff" + rows.map((r) => r.join(",")).join("\r\n") + "\r\n"
  }
  report() {
    const s = this.summary(),
      final = s.after_review ?? s.automatic ?? s.yasa
    const rows = [
      "# 睡眠分期与复核",
      "",
      this.rec.meta.example ? "合成示例，仅用于演示。" : "用户导入记录。",
      `${Object.keys(this.models)
        .filter((k) => k !== "missing")
        .join(" / ")
        .toUpperCase()}，${s.total_min} 分钟，${this.n} 段。YASA 估计睡眠 ${s.yasa.sleep_min} 分钟，最终 ${final.sleep_min} 分钟。`,
      ...(s.automatic
        ? [
            `自动方案 ${s.selected_model}，估计睡眠 ${s.automatic.sleep_min} 分钟。CSV 逐段保留主导联、自动和最终结果。`,
          ]
        : []),
      `质量提示 ${s.qc} 段，未分期 ${s.yasa.unscored_min} 分钟。分期转换 ${s.transitions} 次。已操作 ${s.reviewed} 段，改判 ${s.changed} 段，暂缓 ${s.pending} 段。`,
      this.comparator
        ? `与${this.comparator}分歧 ${s.disagreements} / ${s.comparable}，排除 ${s.missing_other} 段缺失对照。`
        : "无有效对照，未计算分歧。",
      "",
      "| 分期 | YASA 分钟 | 占记录 | 最终分钟 |",
      "| --- | ---: | ---: | ---: |",
      ...labels.map(
        (k) =>
          `| ${k} | ${s.yasa.minutes[k]} | ${s.yasa.fraction_of_record_pct[k]}% | ${final.minutes[k]} |`,
      ),
    ]
    const ids = [
      ...new Set([...(this.queue?.ids ?? []), ...Object.keys(this.decisions).map(Number)]),
    ]
    if (ids.length) {
      rows.push(
        "",
        "## 候选与复核",
        this.queue ? modes[this.queue.mode] + "，按筛选顺序列出，再附其他已复核片段。" : "",
        "",
        "| 段号 | 起点 | YASA | 最高分 | 自动 | 对照 | 质量提示 | 决定 |",
        "| --- | --- | --- | --- | --- | --- | --- | --- |",
      )
      for (const i of ids) {
        const d = this.decisions[i]
        rows.push(
          `| #${i} | ${clock(i)} | ${this.y[i]} | ${this.score[i] === null ? "—" : round(this.score[i] * 100, 1) + "%"} | ${this.automatic[i]} | ${this.other[i] === "BAD" ? "—" : this.other[i]} | ${
            this.qc[i]
              ? this.qc[i]
                  .split(",")
                  .map((k) => hints[k])
                  .join("、")
              : "—"
          } | ${!d ? "—" : d.action === "change" ? "改判 " + d.stage : d.action === "keep" ? "保留" : "暂缓"} |`,
        )
      }
    }
    rows.push(
      "",
      `原始采样率 ${this.rec.meta.rate} Hz，统一为 100 Hz。尾部不足 30 秒的 ${this.rec.meta.trim_s} 秒未纳入。段号从 #0 起，时间相对记录起点。`,
      limits,
      "",
    )
    return rows.join("\n")
  }
}
