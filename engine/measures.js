// One selection, one denominator. The chart and the language model read the
// same aggregates. Waveforms, channel strings and dense series stay in the UI.
import { check } from "./recording.js"
import { labels } from "./model.js"
import { bands, bandPower } from "./spectrum.js"
import { detect } from "./events.js"

const round = (v) => +v.toFixed(6)
const kinds = ["quality", "spectrum", "spindles", "slow_waves"]
const periods = ["all", ...labels, "NREM", "sleep"]
function within(stage, y) {
  return (
    stage === "all" ||
    stage === y ||
    (stage === "sleep" && labels.includes(y) && y !== "W") ||
    (stage === "NREM" && ["N1", "N2", "N3"].includes(y))
  )
}
function average(rows, field) {
  if (!rows.length) return null
  return Object.fromEntries(
    bands.map((b) => [b, round(rows.reduce((s, item) => s + item[field][b], 0) / rows.length)]),
  )
}

function sourceLabels(a, basis) {
  return basis === "device"
    ? a.other
    : a.staged
      ? basis === "reviewed"
        ? a.effective()
        : a.y
      : null
}

// Compare membership after exclusions, including epochs that have zero events.
// A previous snapshot is relevant only if the label source alone changed.
export function compareBasis(a, before, after) {
  const s = after.summary
  if (
    !before ||
    s.kind === "quality" ||
    s.stage === "all" ||
    before.summary.kind !== s.kind ||
    ["first", "last", "stage", "clean", "band"].some((k) => before.params[k] !== after.params[k])
  )
    return
  const previous = before.summary
  if (previous.basis === s.basis) {
    if (previous.basis_change && before.timeline.every((v, i) => v === after.timeline[i])) {
      s.basis_change = previous.basis_change
      after.priorSelected = before.priorSelected
    }
    return
  }
  const from = sourceLabels(a, previous.basis),
    to = sourceLabels(a, s.basis)
  if (!from || !to) return
  const label = (summary) =>
    summary.stage_source ?? (summary.basis === "yasa" ? "YASA 原判" : a.comparator)
  const prior = before.timeline.map((x) => x !== null)
  const entered = { count: 0, records: [] },
    left = { count: 0, records: [] }
  let shared = 0,
    priorSum = 0,
    currentSum = 0,
    enteredSum = 0,
    leftSum = 0
  const spectrum = s.kind === "spectrum"
  for (let i = s.all.first; i <= s.all.last; i++) {
    const old = prior[i],
      now = after.timeline[i] !== null
    if (!old && !now) continue
    const value = spectrum
      ? a.spectra[i].relative[s.band] * 100
      : (after.timeline[i] ?? before.timeline[i])
    if (old) priorSum += value
    if (now) currentSum += value
    if (old && now) {
      shared++
      continue
    }
    const group = now ? entered : left
    if (now) enteredSum += value
    else leftSum += value
    group.count++
    if (group.records.length < 12)
      group.records.push({
        epoch: i,
        from: from[i],
        to: to[i],
        ...(spectrum ? { relative_pct: round(value) } : { events: value }),
      })
  }
  check(
    shared + entered.count === s.all.epochs && shared + left.count === previous.all.epochs,
    "筛选范围已变化，请重新比较。",
  )
  const describe = (summary, sum) => {
    const { epochs, minutes } = summary.all
    return {
      basis: summary.basis,
      source: label(summary),
      epochs,
      minutes,
      ...(spectrum
        ? { relative_pct: epochs ? round(sum / epochs) : null }
        : { count: summary.all.count, per_min: summary.all.per_min }),
    }
  }
  const ready = s.all.epochs > 0 && previous.all.epochs > 0
  const difference = (scale) =>
    ready ? round(scale * (currentSum / s.all.epochs - priorSum / previous.all.epochs)) : null
  // Subtract the previous mean from each incoming/outgoing value, then
  // divide by the new size. The signed contributions sum to the change.
  // Each event count is per 30 s, so scale both terms by two for rates.
  const components = (group, sum, sign) => {
    const scale = spectrum ? 1 : 2
    const mean = group.count ? round((scale * sum) / group.count) : null
    const contribution = ready
      ? round(
          (sign * scale * (sum - (group.count * priorSum) / previous.all.epochs)) / s.all.epochs,
        )
      : null
    return {
      ...group,
      ...(spectrum
        ? { mean_relative_pct: mean, contribution_pp: contribution }
        : { per_min: mean, contribution_per_min: contribution }),
    }
  }
  const added = components(entered, enteredSum, 1)
  const removed = components(left, leftSum, -1)
  const unit = spectrum ? " 个百分点" : " 次/分"
  const term = (group) => {
    const n = spectrum ? group.contribution_pp : group.contribution_per_min
    return n == null ? "" : `（${n > 0 ? "+" : ""}${n}${unit}）`
  }
  after.priorSelected = prior
  s.basis_change = {
    stage: s.stage,
    kind: s.kind,
    band: s.band,
    first: s.all.first,
    last: s.all.last,
    clean: s.clean,
    from: describe(previous, priorSum),
    to: describe(s, currentSum),
    minutes_delta: s.all.minutes - previous.all.minutes,
    ...(spectrum ? { relative_delta_pp: difference(1) } : { rate_delta_per_min: difference(2) }),
    shared,
    entered: added,
    left: removed,
    explanation:
      `按${label(previous)} → ${label(s)}比较。保留 ${shared} 段，换入 ${added.count} 段${term(added)}，换出 ${removed.count} 段${term(removed)}。` +
      (ready
        ? "括号内是相对于切换前均值、按切换后总段数折算的带符号贡献，两项之和为总差值。"
        : "至少一组没有有效段，不能比较均值。"),
    truncated: entered.count > entered.records.length || left.count > left.records.length,
    note: "同一选区、同一期别与质控条件。段内 from 和 to 分别对应切换前和切换后的来源。原判专指 YASA。两方向各列前 12 段，计数含全部。差值用未舍入均值计算，空表示无法比较。",
  }
}

export function measure(a, kind, params = {}) {
  const { first, last, stage = "all", basis = "reviewed", clean = false, band = "delta" } = params
  const [start, end] = a.bounds(first, last)
  check(kinds.includes(kind) && periods.includes(stage), "请核对分析类型和睡眠期。")
  check(
    ["reviewed", "yasa", "device"].includes(basis) && typeof clean === "boolean",
    "请核对分期来源和质量选项。",
  )
  check(bands.includes(band), "请选择有效频带。")
  a.inspect()
  if (stage !== "all" && basis !== "device") a.requireStage()
  if (stage !== "all" && basis === "device") check(a.comparator, "本记录没有可用的设备分期。")
  const source = sourceLabels(a, basis)
  const event = ["spindles", "slow_waves"].includes(kind)
  if (kind === "spectrum") {
    a.spectra ??= Array(a.n)
    for (let i = start; i <= end; i++)
      if (!a.invalid.has(i)) a.spectra[i] ??= bandPower(a.samples(i))
  }
  let detected,
    excluded = new Set(a.invalid)
  if (event) {
    a.eventCache ??= {}
    detected = a.eventCache[kind] ??= detect(a.rec.wave, [...a.invalid], kind)
    for (const id of detected.dropped) excluded.add(id)
  }
  const accepted = Array(a.n).fill(false)
  const timeline = Array(a.n).fill(null)
  for (let i = start; i <= end; i++) {
    if (!within(stage, source?.[i])) continue
    if (kind !== "quality" && (excluded.has(i) || (clean && a.qc[i]))) continue
    accepted[i] = true
    timeline[i] =
      kind === "quality"
        ? round(a.flags[i].ptp)
        : kind === "spectrum"
          ? round(a.spectra[i].relative[band] * 100)
          : 0
  }
  const events = event ? detected.events.filter((e) => accepted[e.epoch]) : []
  for (const e of events) timeline[e.epoch]++
  function group(lo, hi) {
    const ids = []
    let matches = 0,
      unusable = 0,
      missing_labels = 0
    for (let i = lo; i <= hi; i++) {
      if (stage !== "all" && !labels.includes(source?.[i])) missing_labels++
      if (within(stage, source?.[i])) {
        matches++
        if (excluded.has(i)) unusable++
      }
      if (accepted[i]) ids.push(i)
    }
    const n = ids.length
    const stats = {
      first: lo,
      last: hi,
      epochs: n,
      minutes: n / 2,
      matched: matches,
      excluded: matches - n,
      unusable,
      missing_labels,
      flagged: ids.filter((i) => a.qc[i]).length,
    }
    if (kind === "quality") {
      stats.counts = Object.fromEntries(
        ["flat", "jump", "clip_suspect"].map((k) => [
          k,
          ids.filter((i) => a.qc[i].includes(k)).length,
        ]),
      )
    } else if (kind === "spectrum") {
      const rows = ids.map((i) => a.spectra[i])
      stats.mean_relative = average(rows, "relative")
      stats.mean_uv2 = average(rows, "absolute")
    } else {
      const count = ids.reduce((s, i) => s + timeline[i], 0)
      stats.count = n ? count : null
      stats.per_min = n ? round((2 * count) / n) : null
    }
    return stats
  }
  const split = start + Math.floor((end + 1 - start) / 2)
  const all = group(start, end)
  const halves = start === end ? [] : [group(start, split - 1), group(split, end)]
  const ids = timeline
    .map((v, i) => i)
    .filter((i) => accepted[i] && (kind === "quality" ? !!a.qc[i] : !event || timeline[i] > 0))
  ids.sort((i, j) =>
    kind === "quality"
      ? Math.abs(a.flags[j].max_step?.delta_uv ?? 0) -
          Math.abs(a.flags[i].max_step?.delta_uv ?? 0) || timeline[j] - timeline[i]
      : timeline[j] - timeline[i],
  )
  const examples = ids.slice(0, 6).map((i) => ({
    epoch: i,
    value: timeline[i],
    qc: a.qc[i],
    ...(kind === "quality"
      ? { max_step: a.flags[i].max_step ?? null, longest_flat: a.flags[i].longest_flat ?? null }
      : {}),
    ...(event ? { event: events.find((e) => e.epoch === i) } : {}),
  }))
  const summary = {
    kind,
    stage,
    basis: stage === "all" ? "none" : basis,
    clean: kind === "quality" ? false : clean,
    band: kind === "spectrum" ? band : undefined,
    example: a.rec.meta.example,
    staged: a.staged,
    all,
    halves,
    examples,
    notes:
      "相对记录起点的 30 秒段，首尾段均含。前后半按所选时间范围分割后再筛分期。无有效段时指标为空。" +
      (kind === "quality"
        ? "时间线为峰峰值 µV。提示不能确定成因。"
        : kind === "spectrum"
          ? "按段等权。相对功率为 0 到 1，绝对功率为 µV²，Welch 4 秒 Hann 窗，重叠一半。频带左闭右开 0.5–4、4–8、8–12、12–16、16–30 Hz。"
          : "连续信号全程检测候选，再按" +
            (kind === "spindles" ? "最大滑动 RMS" : "负峰") +
            "所在段计数。密度为每有效分钟候选数。"),
  }
  return {
    summary,
    timeline,
    events,
    ids: ids.slice(0, 200),
    params: { first: start, last: end, stage, basis, clean, band },
  }
}
