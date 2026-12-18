// Offline event intervals at 100 Hz. Based on the default detection criteria of
// YASA 0.7.0 (BSD-3-Clause, see model/LICENSE-YASA). No hypnogram enters the
// detector. Selection and stage filters run afterwards on the event anchor.
import { readFileSync } from "node:fs"
import { check, hash } from "./recording.js"
import { periodogram, filter } from "./spectrum.js"

const bytes = readFileSync(new URL("../model/events.json", import.meta.url))
if (hash(bytes) !== "4614ef8a0eaacfdf265ee98db5636773f888ffa0073427b79bcb86c520d7502c")
  throw Error("Unexpected filter coefficients")
const taps = JSON.parse(bytes)
const stft = periodogram(200, false, false)
function trimmedStd(x, fraction) {
  const sorted = x.slice().sort()
  const end = Math.floor(x.length * fraction)
  let mean = 0,
    m2 = 0
  for (let i = end; i < x.length - end; i++) {
    const delta = sorted[i] - mean
    mean += delta / (i - end + 1)
    m2 += delta * (sorted[i] - mean)
  }
  return Math.sqrt(m2 / (x.length - 2 * end - 1))
}

// Not-a-knot cubic interpolation on the (clipped at the ends) window centres.
// Solve for interior second derivatives, eliminating the two outer knots.
function cubic(t, y, n) {
  const m = t.length - 1
  const h = Float64Array.from({ length: m }, (_, i) => t[i + 1] - t[i])
  const u = new Float64Array(m + 1),
    c = new Float64Array(m + 1)
  for (let i = 1; i < m; i++) {
    const a = h[i - 1],
      b = h[i]
    let lower = a,
      diag = 2 * (a + b),
      upper = b
    if (i === 1) {
      diag += a * (1 + a / b)
      upper -= (a * a) / b
      lower = 0
    }
    if (i === m - 1) {
      diag += b * (1 + b / a)
      lower -= (b * b) / a
      upper = 0
    }
    const den = diag - lower * u[i - 1]
    u[i] = upper / den
    c[i] = (6 * ((y[i + 1] - y[i]) / b - (y[i] - y[i - 1]) / a) - lower * c[i - 1]) / den
  }
  for (let i = m - 2; i > 0; i--) c[i] -= u[i] * c[i + 1]
  c[0] = c[1] + (h[0] / h[1]) * (c[1] - c[2])
  c[m] = c[m - 1] + (h[m - 1] / h[m - 2]) * (c[m - 1] - c[m - 2])
  const out = new Float64Array(n)
  let j = 0
  for (let i = Math.ceil(t[0]); i < n && i <= t[m]; i++) {
    while (j < m - 1 && i > t[j + 1]) j++
    const v = (i - t[j]) / h[j],
      w = 1 - v
    out[i] =
      w * y[j] +
      v * y[j + 1] +
      ((h[j] * h[j]) / 6) * ((w * w * w - w) * c[j] + (v * v * v - v) * c[j + 1])
  }
  return out
}

function sigmaFraction(x) {
  const padded = new Float64Array(x.length + 200)
  padded.set(x, 100)
  const times = [],
    ratios = []
  for (let i = 0; i <= x.length; i += 20) {
    let total = 0,
      band = 0
    stft(padded, i, (k, v) => {
      if (k >= 2) total += v
      if (k >= 24 && k <= 30) band += v
    })
    times.push(i)
    ratios.push(total ? band / total : 0)
  }
  return cubic(times, ratios, x.length)
}

function spindles(wave) {
  const n = wave.length
  const broad = filter(wave, taps.broad),
    sigma = filter(wave, taps.sigma)
  const times = [],
    corr = [],
    rms = []
  for (let j = 0; j < n / 10; j++) {
    const begin = Math.max(0, Math.trunc((j * 0.1 - 0.15) * 100)),
      end = Math.min(n - 1, Math.trunc((j * 0.1 + 0.15) * 100))
    let a = 0,
      b = 0,
      aa = 0,
      bb = 0,
      ab = 0
    for (let i = begin; i < end; i++) {
      const x = sigma[i],
        y = broad[i]
      a += x
      b += y
      aa += x * x
      bb += y * y
      ab += x * y
    }
    const count = end - begin
    const denom = Math.sqrt((aa - (a * a) / count) * (bb - (b * b) / count))
    corr.push(denom > 0 ? (ab - (a * b) / count) / denom : 0)
    rms.push(Math.sqrt(aa / count))
    times.push((begin + end) / 2)
  }
  const power = sigmaFraction(broad),
    r = cubic(times, corr, n),
    level = cubic(times, rms, n)
  const threshold = Math.min(
    10,
    level.reduce((a, b) => a + b, 0) / n + 1.5 * trimmedStd(level, 0.1),
  )
  const votes = new Uint8Array(n)
  for (let i = 0; i < n; i++)
    votes[i] = +(power[i] >= 0.2) + +(r[i] >= 0.65) + +(level[i] >= threshold)
  let first = -1,
    last = -1,
    sum = 0
  const events = []
  function finish() {
    if (last - first <= 50 || last - first >= 200) return
    let anchor = first
    for (let k = first + 1; k <= last; k++) if (level[k] > level[anchor]) anchor = k
    events.push({ first, last, anchor })
  }
  for (let i = -4; i < n; i++) {
    sum += (votes[i + 4] ?? 0) - (votes[i - 6] ?? 0)
    if (sum <= 20 || i < 0) continue
    if (first < 0 || i - last >= 50) {
      finish()
      first = i
    }
    last = i
  }
  finish()
  return events
}

function slowWaves(wave) {
  const data = filter(wave, taps.slow),
    neg = [],
    pos = [],
    zc = []
  for (let i = 0; i < data.length - 1; i++) {
    const v = data[i],
      a = data[i - 1],
      b = data[i + 1]
    if (v > 0 !== b > 0) zc.push(i)
    if (v < a && v < b && v <= -40 && v >= -200) neg.push(i)
    if (v > a && v > b && v >= 10 && v <= 150) pos.push(i)
  }
  const rows = []
  let j = 0,
    l = 0,
    h = 0
  for (const anchor of neg) {
    while (pos[j] < anchor) j++
    if (j >= pos.length) break
    const peak = pos[j]
    const amplitude = data[peak] - data[anchor]
    if (amplitude <= 75 || amplitude >= 350) continue
    while (zc[l] < anchor) l++
    while (zc[h] < peak) h++
    if (!l || h !== l + 1 || h >= zc.length) continue
    const first = zc[l - 1],
      mid = zc[l],
      last = zc[h]
    if (
      mid <= anchor ||
      last <= peak ||
      mid - first <= 30 ||
      mid - first >= 150 ||
      last - mid <= 10 ||
      last - mid >= 100
    )
      continue
    rows.push({ first, last, anchor, ptp_uv: +amplitude.toFixed(3) })
  }
  let valid = rows
  for (const k of ["first", "last"])
    valid = valid.filter((r, i, a) => r[k] !== a[i - 1]?.[k] && r[k] !== a[i + 1]?.[k])
  return valid
}

export function detect(wave, missing, type) {
  check(["spindles", "slow_waves"].includes(type), "请选择纺锤波或慢波。")
  const result = [],
    dropped = []
  let start = 0
  for (const end of [...missing, wave.length / 3000]) {
    if (end > start) {
      const segment = wave.subarray(start * 3000, end * 3000)
      const std = trimmedStd(segment, 0.05)
      if (std <= 0.1 || std >= 1000) {
        for (let k = start; k < end; k++) dropped.push(k)
      } else {
        const rows = type === "spindles" ? spindles(segment) : slowWaves(segment)
        for (const { first, last, anchor, ...extra } of rows)
          result.push({
            epoch: start + Math.floor(anchor / 3000),
            start_s: (start * 3000 + first) / 100,
            anchor_s: (start * 3000 + anchor) / 100,
            end_s: (start * 3000 + last) / 100,
            duration_s: (last - first) / 100,
            ...extra,
          })
      }
    }
    start = end + 1
  }
  return { events: result, dropped }
}
