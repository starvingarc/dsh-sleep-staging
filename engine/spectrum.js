// All transforms operate at 100 Hz in µV. Window lengths are fixed by the
// model and the existing viewer. Zero-padding the analysis windows to a power
// of two would change their bin centres, so use Bluestein for the short DFTs.
import { deflateSync } from "node:zlib"

const orders = new Map()
function fft(real, imag, inverse = false) {
  const n = real.length
  let plan = orders.get(n)
  if (!plan) {
    const cos = new Float64Array(n / 2),
      sin = new Float64Array(n / 2),
      swaps = []
    for (let i = 0, j = 0; i < n; ++i) {
      if (i < n / 2) {
        cos[i] = Math.cos((2 * Math.PI * i) / n)
        sin[i] = Math.sin((2 * Math.PI * i) / n)
      }
      if (i < j) swaps.push(i, j)
      let bit = n >> 1
      for (; bit && j & bit; bit >>= 1) j ^= bit
      j |= bit
    }
    orders.set(n, (plan = { cos, sin, swaps }))
  }
  const { cos, sin, swaps } = plan
  for (let k = 0; k < swaps.length; k += 2) {
    const i = swaps[k],
      j = swaps[k + 1]
    const r = real[i],
      m = imag[i]
    real[i] = real[j]
    imag[i] = imag[j]
    real[j] = r
    imag[j] = m
  }
  for (let h = 1; h < n; h <<= 1) {
    const step = n / (2 * h)
    for (let begin = 0; begin < n; begin += 2 * h) {
      for (let i = begin, k = 0; i < begin + h; ++i, k += step) {
        const j = i + h,
          c = cos[k],
          s = inverse ? sin[k] : -sin[k]
        const r = c * real[j] - s * imag[j],
          m = s * real[j] + c * imag[j]
        real[j] = real[i] - r
        imag[j] = imag[i] - m
        real[i] += r
        imag[i] += m
      }
    }
  }
  if (inverse)
    for (let i = 0; i < n; ++i) {
      real[i] /= n
      imag[i] /= n
    }
}
function convolve(x, y, a, b) {
  fft(x, y)
  for (let i = 0; i < x.length; i++) {
    const r = x[i] * a[i] - y[i] * b[i]
    y[i] = y[i] * a[i] + x[i] * b[i]
    x[i] = r
  }
  fft(x, y, true)
}

// Symmetric odd FIR, one pass in centred (zero-phase) alignment. Reflect
// about the endpoint values at the two recording edges, never within a night.
export function filter(samples, taps) {
  const n = 4096,
    edge = (taps.length - 1) / 2,
    valid = n - 2 * edge
  const a = new Float64Array(n),
    b = new Float64Array(n)
  const x = new Float64Array(n),
    y = new Float64Array(n)
  a.set(taps)
  fft(a, b)
  const result = new Float64Array(samples.length),
    last = samples.length - 1
  for (let base = 0; base <= last; base += valid) {
    for (let i = 0; i < n; ++i) {
      const j = base + i - edge
      x[i] =
        j < 0
          ? 2 * samples[0] - samples[-j]
          : j > last
            ? 2 * samples[last] - samples[2 * last - j]
            : samples[j]
    }
    y.fill(0)
    convolve(x, y, a, b)
    result.set(x.subarray(2 * edge, 2 * edge + Math.min(valid, last + 1 - base)), base)
  }
  return result
}

// Return a windowed one-sided PSD up to 30 Hz without its DC bin.
export function periodogram(n, hamming = false, detrend = true) {
  const size = 2 ** Math.ceil(Math.log2(2 * n - 1))
  const a = new Float64Array(size),
    b = new Float64Array(size)
  const x = new Float64Array(size),
    y = new Float64Array(size)
  const r = new Float64Array(n),
    m = new Float64Array(n)
  const bins = Math.round(n * 0.3)
  let energy = 0
  for (let i = 0; i < n; i++) {
    const alpha = hamming ? 0.54 : 0.5
    const weight = alpha - (1 - alpha) * Math.cos((2 * Math.PI * i) / n)
    energy += weight * weight
    const phase = (Math.PI * ((i * i) % (2 * n))) / n
    a[i] = Math.cos(phase)
    b[i] = Math.sin(phase)
    if (i > 0) {
      a[size - i] = a[i]
      b[size - i] = b[i]
    }
    r[i] = weight * a[i]
    m[i] = -weight * b[i]
  }
  fft(a, b)
  const scale = 2 / (100 * energy)
  return (wave, offset, write) => {
    let mean = 0
    if (detrend) for (let i = 0; i < n; ++i) mean += wave[offset + i]
    mean /= n
    x.fill(0, n)
    y.fill(0, n)
    for (let i = 0; i < n; ++i) {
      const v = wave[offset + i] - mean
      x[i] = v * r[i]
      y[i] = v * m[i]
    }
    convolve(x, y, a, b)
    // The omitted final chirp has unit magnitude.
    for (let k = 1; k <= bins; ++k) write(k, scale * (x[k] * x[k] + y[k] * y[k]))
  }
}

const modelPSD = periodogram(500, true),
  reviewPSD = periodogram(400),
  chartPSD = periodogram(200)
const medianBias = Array.from({ length: 5 }, (_, i) => 1 / (3 + 2 * i) - 1 / (2 + 2 * i)).reduce(
  (s, v) => s + v,
  1,
)
export function medianPSD(epoch) {
  const values = Array.from({ length: 151 }, () => new Float64Array(11))
  for (let j = 0; j < 11; j++)
    modelPSD(epoch, j * 250, (k, v) => {
      values[k][j] = v
    })
  return Float64Array.from(values, (row) => row.sort()[5] / medianBias)
}
export const bands = ["delta", "theta", "alpha", "sigma", "beta"]
export function bandPower(epoch) {
  const sums = [0, 0, 0, 0, 0]

  function bin(k, v) {
    if (k >= 2 && k < 120) sums[k < 16 ? 0 : k < 32 ? 1 : k < 48 ? 2 : k < 64 ? 3 : 4] += v
  }
  for (let offset = 0; offset <= 2600; offset += 200) reviewPSD(epoch, offset, bin)
  const total = sums.reduce((a, b) => a + b, 0)
  return {
    relative: Object.fromEntries(bands.map((k, i) => [k, total ? sums[i] / total : 0])),
    absolute: Object.fromEntries(bands.map((k, i) => [k, (sums[i] * 0.25) / 14])),
  }
}
export function relativePower(epoch) {
  return Object.fromEntries(
    Object.entries(bandPower(epoch).relative).map(([k, v]) => [k, +v.toFixed(5)]),
  )
}
export function quantile(sorted, p) {
  const q = p * (sorted.length - 1),
    i = Math.floor(q)
  return sorted[i] + (q - i) * (sorted[Math.ceil(q)] - sorted[i])
}

// Single sequential scale. Heat retains the original per-epoch dB
// normalization. Only the displayed RGB lookup table changes.
const stops = [
  [0, 241, 246, 254],
  [55, 212, 229, 251],
  [108, 161, 197, 244],
  [154, 100, 154, 229],
  [198, 56, 110, 196],
  [233, 35, 72, 150],
  [255, 17, 39, 89],
]
const palette = Array.from({ length: 256 }, (_, k) => {
  const j = Math.max(
    1,
    stops.findIndex(([x]) => x >= k),
  )
  const a = stops[j - 1],
    b = stops[j]
  return [1, 2, 3].map((c) => Math.floor(a[c] + ((b[c] - a[c]) * (k - a[0])) / (b[0] - a[0])))
})
function pack(data) {
  return deflateSync(data).toString("base64")
}
export function display(epoch) {
  const raw = Buffer.alloc(6000),
    db = new Float64Array(60 * 141)
  const median = quantile(epoch.slice().sort(), 0.5)
  const factor = Math.max(1e-6, Math.max(...epoch) - median, median - Math.min(...epoch)) / 32767
  for (let i = 0; i < epoch.length; i++)
    raw.writeInt16LE(Math.round((epoch[i] - median) / factor), 2 * i)
  for (let t = 0; t < 141; t++)
    chartPSD(epoch, 20 * t, (k, v) => {
      db[141 * (k - 1) + t] = 10 * Math.log10(Math.max(v, 1e-12))
    })
  const sorted = db.slice().sort(),
    low = quantile(sorted, 0.04),
    high = quantile(sorted, 0.998)
  const heat = Uint8ClampedArray.from(db, (v) => ((v - low) * 255) / Math.max(1, high - low))
  return { scale: [factor], palette, wave: pack(raw), heat: pack(heat) }
}
