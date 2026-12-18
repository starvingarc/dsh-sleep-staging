// Canvas is rendered from the same samples and palette as the reviewers' PNG.
const hypOrder = ["W", "R", "N1", "N2", "N3"]
const stageY = (s) => hypOrder.indexOf(s)
function context(canvas, ratio = window.devicePixelRatio || 1, background = "#fff") {
  const w = canvas.clientWidth,
    h = canvas.clientHeight
  if (!w || !h) return null
  const d = Math.min(3, Math.max(1, ratio))
  canvas.width = Math.round(w * d)
  canvas.height = Math.round(h * d)
  const g = canvas.getContext("2d")
  g.scale(d, d)
  g.lineCap = "butt"
  g.lineJoin = "round"
  g.fillStyle = background
  g.fillRect(0, 0, w, h)
  return { g, w, h }
}
function line(g, x, y, x2, y2, col, width = 1) {
  g.beginPath()
  g.moveTo(x, y)
  g.lineTo(x2, y2)
  g.lineWidth = width
  g.strokeStyle = col
  g.stroke()
}
function words(g, s, x, y, col = "#52627b", size = 12, align = "center", bold = false) {
  g.fillStyle = col
  g.textAlign = align
  g.textBaseline = "middle"
  g.font = `${bold ? 650 : 450} ${size}px "Inter","Arial","PingFang SC","Microsoft YaHei","Noto Sans CJK SC",sans-serif`
  g.fillText(s, x, y)
}
function displayScale(i) {
  return amplitudeScale(32767 * D.display.scale[i])
}
function amplitudeScale(maximum) {
  const v = Math.max(0.01, maximum)
  const step = Math.pow(10, Math.floor(Math.log10(v)))
  const limit = ([1, 1.25, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find((k) => k * step >= v) || 10) * step
  return {
    limit,
    unit: limit >= 1000 ? "mV" : "µV",
    divisor: limit >= 1000 ? 1000 : 1,
  }
}
function plane(canvas, joined = false) {
  const w = canvas.clientWidth,
    h = canvas.clientHeight
  const l = w < 450 ? 46 : 69,
    r = w < 450 ? 13 : 20,
    u = 12,
    b = h - (joined ? 8 : 28)
  return { w, h, l, r, u, b, width: w - l - r, height: b - u }
}
function ticks(g, w, l, r, b, start, dt, theme = {}) {
  const steps = w < 460 ? (dt === 10 ? 5 : 3) : dt === 10 ? 5 : 6
  for (let k = 0; k <= steps; k++) {
    const t = start + (k * dt) / steps,
      px = l + ((w - l - r) * k) / steps
    words(
      g,
      t + (k === steps ? " s" : ""),
      px,
      b + 16,
      theme.axis ?? "#4c5c73",
      w < 460 ? 10.5 : 12,
      k === steps ? "right" : "center",
    )
  }
}
function drawWave(canvas, i, zoom = 0, ratio, theme = {}) {
  const obj = context(canvas, ratio, theme.background)
  if (!obj) return
  const { g, w } = obj,
    { l, r, u, b, width, height } = plane(canvas, theme.joined)
  const { limit, unit, divisor } = displayScale(i)
  const start = zoom ? 10 * (zoom - 1) : 0,
    dt = zoom ? 10 : 30
  const value = (k) => Raw[i * 3000 + k] * D.display.scale[i]
  const y = (v) => b - ((v / limit + 1) * height) / 2
  const f = w < 450 ? 10 : 12
  for (let k = 0; k <= dt; k++) {
    const px = l + (width * k) / dt
    if (theme.joined && !zoom && k % 5) continue
    line(
      g,
      px,
      u,
      px,
      b,
      k % 5 === 0 ? (theme.major ?? "#d1dbe9") : (theme.minor ?? "#e9eef6"),
      0.85,
    )
  }
  for (let k = -2; k <= 2; k++) {
    const v = (limit * k) / 2
    line(
      g,
      l,
      y(v),
      w - r,
      y(v),
      k ? (theme.major ?? "#dbe3ef") : (theme.center ?? "#b9c6dd"),
      k ? 0.8 : 1,
    )
    words(
      g,
      fmt(v / divisor, Math.abs(v / divisor) % 1 ? 2 : 0),
      l - 9,
      y(v),
      theme.axis ?? "#425574",
      f,
      "right",
    )
  }
  if (w >= 450) {
    g.save()
    g.translate(11, (u + b) / 2)
    g.rotate(-Math.PI / 2)
    words(g, "幅值 (" + unit + ")", 0, 0, theme.axis ?? "#425574", 12)
    g.restore()
  }
  g.beginPath()
  for (let k = 0; k < dt * 100; k++) {
    const px = l + (k * width) / (dt * 100),
      py = y(value(start * 100 + k))
    if (!k) g.moveTo(px, py)
    else g.lineTo(px, py)
  }
  g.strokeStyle = theme.ink ?? "#172e55"
  g.lineWidth = w < 480 ? 0.85 : zoom ? 1.2 : 1
  g.stroke()
  if (!theme.joined) ticks(g, w, l, r, b, start, dt, theme)
}
let heatCache = { i: -1 }
function imageHeat(i, reverse = false) {
  if (heatCache.i === i && heatCache.reverse === reverse) return heatCache.el
  const c = document.createElement("canvas")
  c.width = 141
  c.height = 60
  const g = c.getContext("2d"),
    im = g.createImageData(141, 60)
  for (let y = 0; y < 60; y++)
    for (let x = 0; x < 141; x++) {
      const v = Heat[i * 8460 + (59 - y) * 141 + x],
        k = (y * 141 + x) * 4
      im.data.set(D.display.palette[reverse ? 255 - v : v], k)
      im.data[k + 3] = 255
    }
  g.putImageData(im, 0, 0)
  heatCache = { el: c, i, reverse }
  return c
}
function drawHeat(canvas, i, zoom = 0, ratio, theme = {}) {
  const obj = context(canvas, ratio, theme.background)
  if (!obj) return
  const { g, w } = obj,
    { l, r, u, b, width, height } = plane(canvas)
  const start = zoom ? 10 * (zoom - 1) : 0,
    dt = zoom ? 10 : 30
  const x = (t) => l + (width * (t - start)) / dt
  g.fillStyle = theme.blank ?? "#eff3f9"
  g.fillRect(l, u, width, height)
  const a = Math.max(start, 0.9),
    z = Math.min(start + dt, 29.1)
  g.imageSmoothingEnabled = true
  g.drawImage(
    imageHeat(i, theme.reverse),
    (a - 0.9) * 5,
    0,
    (z - a) * 5,
    60,
    x(a),
    u,
    x(z) - x(a),
    height,
  )
  for (const hz of [0.5, 5, 10, 15, 20, 25, 30]) {
    const yy = b - (height * (hz - 0.25)) / 30
    if (height < 102 && hz % 10 && hz !== 0.5) continue
    words(g, hz, l - 9, yy, theme.axis ?? "#425574", w < 450 ? 10 : 12, "right")
  }
  if (w >= 450) {
    g.save()
    g.translate(11, (u + b) / 2)
    g.rotate(-Math.PI / 2)
    words(g, "频率 (Hz)", 0, 0, theme.axis ?? "#425574", 12)
    g.restore()
  }
  ticks(g, w, l, r, b, start, dt, theme)
}
