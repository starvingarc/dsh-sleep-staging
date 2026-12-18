// Shared display quantization, waveform and spectrogram renderer with the sealed viewer.
const $ = (s) => document.querySelector(s),
  all = (s) => [...document.querySelectorAll(s)]
const fmt = (v, n = 1) => Number(v).toFixed(n).replace(/\.0+$/, "")
const stamp = (i) => {
  const t = i * 30
  return [Math.floor(t / 3600), Math.floor(t / 60) % 60, t % 60]
    .map((x) => String(x).padStart(2, "0"))
    .join(":")
}
const elapsed = (n) => {
  const t = n * 30
  return (
    (t >= 3600 ? Math.floor(t / 3600) + " 小时 " : "") +
      (t % 3600 >= 60 ? (Math.floor(t / 60) % 60) + " 分 " : "") +
      (t % 60 ? "30 秒" : "") || "0 分"
  )
}
const numberPct = (x) => (x == null || !Number.isFinite(x) ? "—" : (100 * x).toFixed(1) + "%")
const stageColor = { W: "#ad7929", R: "#a25a89", N1: "#439785", N2: "#3678c2", N3: "#5454a0" }
const stageName = { W: "清醒", R: "快速眼动", N1: "N1", N2: "N2", N3: "N3" }
const col = (k) =>
  getComputedStyle(document.documentElement)
    .getPropertyValue("--" + k)
    .trim()
let D,
  Raw,
  Heat,
  zoom = 0,
  cards,
  spanDrag
async function uncompress(encoded, Type) {
  const source = Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0))
  const stream = new Blob([source]).stream().pipeThrough(new DecompressionStream("deflate"))
  return new Type(await new Response(stream).arrayBuffer())
}
async function loadTrace(data) {
  const [raw, heat] = await Promise.all([
    uncompress(data.wave, Int16Array),
    uncompress(data.heat, Uint8Array),
  ])
  if (raw.length !== 3000 || heat.length !== 8460) throw Error("信号未完整加载。")
  return { raw, heat }
}
function showTrace(data, payload) {
  D = { display: data }
  Raw = payload.raw
  Heat = payload.heat
  heatCache = { i: -1 }
  plotTrace()
}
function markedWave(canvas, part, ratio, theme = {}) {
  drawWave(canvas, 0, part, ratio, theme)
  const step = current?.features.max_step,
    flat = current?.longest_flat
  if ((!step && !flat && !current?.events?.length) || current.id !== work.focus) return
  const start = part ? 10 * (part - 1) : 0,
    dt = part ? 10 : 30
  const g = canvas.getContext("2d")
  const { l, width, u, b } = plane(canvas, theme.joined)
  if (current.events?.length) {
    g.save()
    for (const event of current.events) {
      const a = Math.max(0, event.start_s - current.id * 30 - start)
      const z = Math.min(dt, event.end_s - current.id * 30 - start)
      if (z <= a) continue
      const x = l + (width * a) / dt,
        span = (width * (z - a)) / dt
      g.fillStyle = portable && !ratio ? col("blue") : "#3779da"
      g.globalAlpha = 0.12
      g.fillRect(x, u, span, b - u)
      g.globalAlpha = 0.9
      g.fillRect(x, u, span, 2)
    }
    g.restore()
  }
  if (flat) {
    const from = Math.max(flat.start_s, start),
      to = Math.min(flat.end_exclusive_s, start + dt)
    if (to > from) {
      const left = l + (width * (from - start)) / dt,
        w = (width * (to - from)) / dt
      g.save()
      g.fillStyle = theme.warn ?? "#b26414"
      g.fillRect(left, u, w, 2)
      g.globalAlpha = 0.11
      g.fillRect(left, u + 2, w, b - u - 2)
      g.restore()
    }
  }
  if (!step || step.start_s < start || step.start_s >= start + dt) return
  const x = l + (width * (step.start_s - start)) / dt
  g.save()
  g.strokeStyle = g.fillStyle = theme.warn ?? "#b26414"
  g.lineWidth = 1.2
  g.setLineDash([4, 3])
  g.beginPath()
  g.moveTo(x, u)
  g.lineTo(x, b)
  g.stroke()
  g.beginPath()
  g.moveTo(x, u)
  g.lineTo(x - 4, u - 7)
  g.lineTo(x + 4, u - 7)
  g.fill()
  g.restore()
}
function plotTrace() {
  if (!Raw || !D || $("#workspace").hidden) return
  const dark = document.documentElement.classList.contains("dark")
  const theme = portable
    ? {
        background: col("bg"),
        axis: col("muted"),
        major: col("line"),
        minor: col("hover"),
        center: col("edge"),
        ink: col("trace"),
        blank: col("sub"),
        warn: col("warn"),
        joined: true,
        reverse: dark,
      }
    : dark
      ? {
          background: col("bg"),
          axis: col("muted"),
          major: "#39414c",
          minor: "#2b3139",
          center: "#535e70",
          ink: "#c2d6ff",
          blank: "#29313e",
          warn: col("warn"),
        }
      : {}
  markedWave($("#wave"), zoom, undefined, theme)
  drawHeat($("#heat"), 0, zoom, undefined, theme)
}
function plotPreviews() {
  if (!cards) return
  for (const [name, samples] of Object.entries(cards)) {
    const canvas = $("#preview-" + name),
      g = canvas.getContext("2d")
    canvas.width = 400
    canvas.height = 68
    g.beginPath()
    g.strokeStyle = name === primarySample ? col("blue") : col("green")
    g.lineWidth = 1.8
    for (let i = 0; i < samples.length; i++) {
      g.lineTo(i * 2, 34 + samples[i] * 2)
    }
    g.stroke()
  }
}
function timelineArea(c = $("#timeline")) {
  const w = c.clientWidth,
    h = c.clientHeight
  const preview = portable && incoming
  const [first, last] = preview ? [0, preview.total - 1] : work.view,
    count = last - first + 1,
    lanes = preview
      ? [["YASA", preview.labels]]
      : work.study
        ? [["study", work.study.timeline]]
        : laneData()
  const inline = portable && c === $("#timeline") && lanes.length === 1
  const left =
      !preview && work.study
        ? work.study.summary.kind === "spectrum" && inline
          ? w < 450
            ? 113
            : 142
          : 62
        : lanes.length === 2
          ? w < 490
            ? 58
            : 68
          : inline
            ? w < 450
              ? 76
              : 98
            : 29,
    end = w - (inline ? 18 : 11),
    wide = end - left
  const laneH = (h - 39) / lanes.length
  return {
    c,
    inline,
    w,
    h,
    first,
    last,
    count,
    lanes,
    left,
    end,
    wide,
    laneH,
    x: (i) => left + ((i - first) / count) * wide,
    y: (j, s) =>
      12 + laneH * j + ((laneH - (lanes.length === 2 ? (portable ? 20 : 12) : 5)) * s) / 4,
  }
}
function shortSource(name) {
  return (
    { 多导融合: "融合", "HMC 校准": "HMC", 主导联回退: "回退", "YASA 原判": "原判" }[name] ?? name
  )
}
function laneData() {
  const original = ["YASA", work.labels],
    other = [
      work.summary.compare_with === "模拟对照" ? "模拟" : work.summary.compare_with,
      work.other,
    ]
  return {
    yasa: [original],
    other: [other],
    // The upper trace drives the totals, selection marker and stage links.
    // A manual change affects the current labels only. Both automatic
    // methods remain available separately via the view selector.
    both: work.selected_model
      ? [
          [work.summary.changed ? "复核后" : shortSource(work.selected_model), work.effective],
          original,
        ]
      : [original, other],
    final: [[work.selected_model ? "最终" : "复核后", work.effective]],
  }[$("#lane").value]
}
function drawTraceLine(g, a, p, j, top, ink) {
  const { x, y, first, last } = a
  g.beginPath()
  let prev = -1
  for (let i = first; i <= last; i++) {
    const k = stageY(p[i])
    if (k < 0) {
      prev = -1
      continue
    }
    if (prev < 0) g.moveTo(x(i), y(j, k))
    else if (prev !== k) g.lineTo(x(i), y(j, k))
    if (i === last || p[i + 1] !== p[i]) g.lineTo(x(i + 1), y(j, k))
    prev = k
  }
  g.strokeStyle = ink
  g.lineWidth = top ? 1.65 : 1.4
  g.stroke()
}
function drawTimeline(printCanvas) {
  const preview = portable && !printCanvas && incoming
  if ((!work?.staged && !work?.study && !preview) || $("#workspace").hidden) return
  const area = timelineArea(printCanvas),
    { c, w, h, first, last, count, lanes, left, end, wide, x, y } = area
  const obj = context(c, printCanvas ? 2.5 : undefined)
  if (!obj) return
  const { g } = obj
  const ink = printCanvas
    ? (k) =>
        ({
          muted: "#57677e",
          line: "#d9e1eb",
          blue: "#1c5ec7",
          bg: "#ffffff",
          green: "#0b826c",
          warn: "#b85f19",
        })[k]
    : col
  const muted = ink("muted"),
    border = ink("line"),
    blue = ink("blue")
  g.fillStyle = ink("bg")
  g.fillRect(0, 0, w, h)
  const narrow = w < 490
  const steps = Math.max(2, Math.floor(wide / (narrow ? 77 : 96)))
  const interval =
    [1, 2, 4, 6, 10, 15, 20, 30, 60, 120, 240, 360, 480, 720, 1440].find(
      (v) => v * steps >= count,
    ) || count
  const xLabel = (i, align) => {
    const full = stamp(i)
    words(
      g,
      full.endsWith(":00") ? full.slice(0, -3) : full,
      x(i),
      h - 10,
      muted,
      narrow ? 10 : 11,
      align,
    )
  }
  xLabel(first, "center")
  for (let i = Math.floor(first / interval + 1) * interval; i <= last; i += interval) {
    const px = x(i)
    if (px - left < 43 || end - px < 75) continue
    if (!area.inline) line(g, px, 6, px, h - 25, border, 0.8)
    xLabel(i, "center")
  }
  if (wide >= 90) xLabel(last + 1, "right")
  if (spanDrag && !printCanvas) {
    const [a, b] = spanDrag
    g.fillStyle = "rgba(64,122,220,.12)"
    g.fillRect(x(Math.min(a, b)), 4, x(Math.max(a, b) + 1) - x(Math.min(a, b)), h - 25)
  }
  const shown = portable && !printCanvas && sweep ? sweep.fraction : 1
  if (!preview && work.study) return paintStudy(g, area, ink, shown)
  lanes.forEach(([name, p], j) => {
    if (lanes.length === 2)
      words(g, name, 0, y(j, 2), j ? muted : blue, narrow ? 9 : 11, "left", true)
    for (let s = 0; s < hypOrder.length; s++) {
      const py = y(j, s)
      if (!area.inline) words(g, hypOrder[s], left - 8, py, muted, narrow ? 10 : 11, "right")
      line(g, left, py, end, py, border, 0.75)
    }
    if (shown < 1) {
      g.save()
      g.beginPath()
      g.rect(left - 1, 0, 1 + wide * shown, h)
      g.clip()
    }
    drawTraceLine(
      g,
      area,
      p,
      j,
      !j,
      j
        ? muted
        : portable && !printCanvas
          ? blue
          : !printCanvas && document.documentElement.classList.contains("dark")
            ? "#bbd1fd"
            : "#284c7c",
    )
    if (shown < 1) g.restore()
  })
  if (preview) {
    const done = preview.labels.length
    // Keep the stage area empty until predictions exist. The epoch
    // amplitudes below it already indicate how far extraction has gone.
    if (done && done < count) {
      const head = x(Math.min(done, count * shown))
      line(g, head, 6, head, h - 25, blue, 1)
    }
    return
  }
  if (shown < 1 || (!printCanvas && portable && $("#analysis").hasAttribute("data-awaiting-focus")))
    return
  const base = h - 26
  for (const i of work.queue?.ids ?? []) {
    if (i < first || i > last) continue
    const px = x(i + 0.5)
    line(g, px, base - 2, px, base + 3, work.decisions[i] ? ink("green") : ink("warn"), 2)
  }
  for (const [k, d] of Object.entries(work.decisions)) {
    const i = +k
    if (i >= first && i <= last && d.action === "change")
      line(g, x(i + 0.5), 4, x(i + 0.5), 8, ink("green"), 3)
  }
  const i = work.focus
  if (i < first || i > last) return
  const now = x(i + 0.5)
  const width = Math.max(6, wide / count)
  g.fillStyle = "rgba(63,124,218,.10)"
  g.fillRect(now - width / 2, 4, width, h - 26)
  line(g, now, 6, now, h - 23, blue, 1.5)
  g.beginPath()
  const stage = stageY(lanes[0][1][i])
  const point = portable && !printCanvas && stage >= 0
  g.arc(now, point ? y(0, stage) : 5.5, point ? 4.5 : 3, 0, 2 * Math.PI)
  if (point) {
    g.strokeStyle = ink("bg")
    g.lineWidth = 3
    g.stroke()
  }
  g.fillStyle = blue
  g.fill()
}
function indexAt(e) {
  const { c, first, last, wide, left, count } = timelineArea()
  return Math.min(
    last,
    Math.max(
      first,
      first + Math.floor(((e.clientX - c.getBoundingClientRect().left - left) * count) / wide),
    ),
  )
}
function tooltip(t, x, y, text) {
  t.textContent = text
  t.hidden = false
  t.style.left = Math.max(0, Math.min(x, t.parentElement.clientWidth - t.offsetWidth)) + "px"
  t.style.top = Math.max(0, y) + "px"
}
function bindPlots() {
  const c = $("#timeline"),
    tip = $("#tip")
  let drag = null
  c.onpointerdown = (e) => {
    if (e.button !== 0) return
    c.setPointerCapture(e.pointerId)
    drag = { i: indexAt(e), px: e.clientX }
  }
  c.onpointermove = (e) => {
    const i = indexAt(e),
      px = e.clientX - c.getBoundingClientRect().left
    if (drag && Math.abs(drag.px - e.clientX) > 5) {
      spanDrag = [drag.i, i]
      drawTimeline()
      tooltip(tip, px + 10, 8, stamp(Math.min(drag.i, i)) + " – " + stamp(Math.max(drag.i, i) + 1))
    } else {
      tooltip(
        tip,
        px + 10,
        9,
        work.study
          ? studyLabel(i)
          : `#${i}　${stamp(i)}\nYASA ${work.labels[i]}${comparisonText(work.summary.compare_with, work.other[i])}`,
      )
    }
  }
  c.onpointerup = (e) => {
    if (!drag) return
    const a = drag.i,
      b = indexAt(e),
      range = !!spanDrag && a !== b
    drag = spanDrag = null
    tip.hidden = true
    drawTimeline()
    if (range) changeWindow(Math.min(a, b), Math.max(a, b))
    else selectEpoch(b)
  }
  c.onpointercancel = () => {
    drag = spanDrag = null
    tip.hidden = true
    drawTimeline()
  }
  c.onpointerleave = () => {
    tip.hidden = true
  }
  for (const chart of [$("#wave"), $("#heat")]) {
    chart.onpointermove = (e) => {
      if (!Raw) return
      const box = chart.getBoundingClientRect(),
        q = plane(chart, portable && chart.id === "wave")
      const off = e.clientX - box.left,
        rel = (off - q.l) / q.width
      if (rel < 0 || rel > 1) {
        hideCursor()
        return
      }
      const start = zoom ? 10 * (zoom - 1) : 0,
        dt = zoom ? 10 : 30
      const k = Math.min(2999, Math.floor((start + dt * rel) * 100))
      const x = $("#cross")
      x.style.left = off + "px"
      x.hidden = false
      const val =
        chart.id === "wave"
          ? fmt(Raw[k] * D.display.scale[0], 2) + " µV"
          : fmt(
              Math.min(30, Math.max(0.5, ((q.b - e.clientY + box.top) / q.height) * 30 + 0.25)),
              1,
            ) + " Hz"
      tooltip($("#readout"), off + 10, chart.offsetTop + 12, fmt(k / 100, 2) + " s · " + val)
    }
    chart.onpointerleave = hideCursor
  }
  function hideCursor() {
    $("#readout").hidden = $("#cross").hidden = true
  }
  // A drawer transition can resize all three canvases in the same frame.
  // Repaint each plot once, including height-only changes in the details view.
  const resize = new ResizeObserver((entries) => {
    const resized = entries.map((entry) => entry.target.id)
    if (resized.includes("timeline")) drawTimeline()
    if (resized.includes("wave") || resized.includes("heat")) plotTrace()
  })
  for (const id of ["#timeline", "#wave", "#heat"]) resize.observe($(id))
}
