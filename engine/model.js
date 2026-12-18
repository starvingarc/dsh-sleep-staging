// Inference for YASA EEG models with optional EOG and chin EMG. See model/NOTICE.md for the exact
// upstream versions. The classifier consists solely of numeric split/leaf data.
import { readFileSync } from "node:fs"
import { gunzipSync } from "node:zlib"
import { createHash } from "node:crypto"
import { filter, medianPSD, quantile } from "./spectrum.js"

export const labels = ["W", "N1", "N2", "N3", "R"]
const checksums = {
  eeg: "135fc35d0a505e05c6c069c48456ce4967e14b12bd1ebc564420de6cbe25eced",
  "eeg-eog": "4e819db60e8d4531e09ea197899241aab0dc6d8bd2b033901997fe22bb7011e6",
  "eeg-emg": "b82be3157ac4c23b993f618440ea9047452426facf52f7242fcaf49e8c06cda2",
  "eeg-eog-emg": "3ed88d17d9501580aa4ec76486cb34737f1d65c4a4607eae8bf15db872a84392",
}
const cache = new Map()
function classifier(model) {
  if (cache.has(model)) return cache.get(model)
  if (!Object.hasOwn(checksums, model)) throw Error("Unknown montage")
  const checksum = checksums[model]
  const bytes = readFileSync(new URL(`../model/${model}.json.gz`, import.meta.url))
  if (createHash("sha256").update(bytes).digest("hex") !== checksum)
    throw Error("Invalid packaged model")
  const m = JSON.parse(gunzipSync(bytes, { maxOutputLength: 5_000_000 }))
  // One typed array per column keeps the 126,000-node forest compact.
  const total = m.trees.reduce((sum, tree) => sum + tree.length, 0)
  const feature = new Int16Array(total),
    right = new Int32Array(total),
    value = new Float64Array(total)
  const roots = new Int32Array(m.trees.length)
  let index = 0
  for (const [i, tree] of m.trees.entries()) {
    const base = index
    roots[i] = base
    for (const [f, child, v] of tree) {
      feature[index] = f
      right[index] = base + child
      value[index++] = v
    }
  }
  const loaded = {
    feature,
    right,
    value,
    roots,
    fir: m.fir,
    keys: m.features,
    order: labels.map((k) => m.labels.indexOf(k)),
  }
  cache.set(model, loaded)
  return loaded
}

function higuchi(x) {
  const n = x.length
  let sx = 0,
    sy = 0,
    sxy = 0,
    sxx = 0
  for (let k = 1; k <= 10; k++) {
    let length = 0
    for (let m = 0; m < k; m++) {
      const steps = Math.floor((n - 1 - m) / k)
      let path = 0
      for (let i = m + k; i < n; i += k) path += Math.abs(x[i] - x[i - k])
      length += (path * (n - 1)) / (steps * k * k)
    }
    const a = -Math.log(k),
      b = Math.log(length / k)
    sx += a
    sy += b
    sxy += a * b
    sxx += a * a
  }
  return (10 * sxy - sx * sy) / (10 * sxx - sx * sx)
}

function descriptive(x) {
  const n = x.length,
    bins = new Uint32Array(8)
  let mean = 0
  for (let i = 0; i < n; i++) mean += x[i]
  mean /= n
  let sq = 0,
    cube = 0,
    fourth = 0,
    d1 = 0,
    d2 = 0,
    nzc = 0,
    turns = 0,
    prev = 0
  for (let i = 0; i < n; i++) {
    const dx = x[i] - mean,
      s = dx * dx
    sq += s
    cube += dx * s
    fourth += s * s
    if (i === 0) continue
    const v = x[i] - x[i - 1]
    d1 += v * v
    if (x[i] < 0 !== x[i - 1] < 0) nzc++
    if (i > 1) {
      d2 += (v - prev) ** 2
      if (v < 0 !== prev < 0) turns++
      // Rank three consecutive samples. Equal values retain their relative order.
      const order = (prev >= 0 ? 4 : 0) + (x[i] >= x[i - 2] ? 2 : 0) + (v >= 0 ? 1 : 0)
      bins[order]++
    }
    prev = v
  }
  const variance = sq / n
  const first = d1 / (n - 1) - ((x[n - 1] - x[0]) / (n - 1)) ** 2
  const second = d2 / (n - 2) - ((prev - (x[1] - x[0])) / (n - 2)) ** 2
  const hmob = Math.sqrt(first / variance)
  let entropy = 0
  for (const count of bins) if (count) entropy -= (count / (n - 2)) * Math.log(count / (n - 2))
  const sorted = x.slice().sort()
  return {
    std: Math.sqrt(sq / (n - 1)),
    iqr: quantile(sorted, 0.75) - quantile(sorted, 0.25),
    skew: cube / n / variance ** 1.5,
    kurt: fourth / n / (variance * variance) - 3,
    nzc,
    hmob,
    hcomp: Math.sqrt(second / first) / hmob,
    perm: entropy / Math.log(6),
    higuchi: higuchi(x),
    petrosian: Math.log(n) / (Math.log(n) + Math.log(n / (n + 0.4 * turns))),
  }
}

// Simpson integral on [a,b], including both edges. A final quadratic
// correction is needed for 0.4–1 Hz (four frequency bins).
function integral(p, a, b) {
  const stop = b - ((b - a) % 2)
  let s = p[a] + p[stop]
  for (let j = a + 1; j < stop; j++) s += p[j] * ((j - a) % 2 ? 4 : 2)
  return 0.2 * (s / 3 + (b === stop ? 0 : (5 * p[b] + 8 * p[b - 1] - p[b - 2]) / 12))
}
function spectral(x) {
  const p = medianPSD(x)
  const total = integral(p, 2, 150)
  const [sdelta, fdelta, theta, alpha, sigma, beta] = [2, 5, 20, 40, 60, 80].map(
    (a, i) => integral(p, a, [5, 20, 40, 60, 80, 150][i]) / total,
  )
  let abspow = (p[2] + p[150]) / 2
  for (let i = 3; i < 150; i++) abspow += p[i]
  const d = sdelta + fdelta
  return {
    sdelta,
    fdelta,
    theta,
    alpha,
    sigma,
    beta,
    dt: d / theta,
    ds: d / sigma,
    db: d / beta,
    at: alpha / theta,
    abspow: abspow * 0.2,
  }
}
function scaledMean(series, centred) {
  const n = series.length,
    rolled = new Float64Array(n)
  for (let i = 0; i < n; i++) {
    let weight = 0,
      sum = 0
    const start = centred ? i - 7 : i - 3,
      end = centred ? i + 7 : i
    for (let j = Math.max(0, start); j <= Math.min(n - 1, end); j++) {
      const w = centred ? 8 - Math.abs(i - j) : 1
      if (!Number.isFinite(series[j])) continue
      weight += w
      sum += w * series[j]
    }
    rolled[i] = weight ? sum / weight : NaN
  }
  const sorted = rolled.filter(Number.isFinite).sort()
  const median = quantile(sorted, 0.5),
    span = quantile(sorted, 0.95) - quantile(sorted, 0.05)
  const scale = span < 10 * Number.EPSILON ? 1 : span
  return rolled.map((v) => (v - median) / scale)
}
function fill(columns, kind, samples, onRow, { fir, keys }) {
  const filtered = filter(samples, fir)
  const n = samples.length / 3000
  const rows = Array.from({ length: n }, (_, i) => {
    const x = filtered.subarray(i * 3000, (i + 1) * 3000)
    const row = { ...descriptive(x), ...spectral(x) }
    onRow?.(i + 1)
    return row
  })
  for (const name of Object.keys(rows[0])) {
    const feature = kind + "_" + name
    if (!keys.includes(feature)) continue
    const values = Float64Array.from(rows, (r) => r[name])
    columns[feature] = values
    columns[feature + "_c7min_norm"] = scaledMean(values, true)
    columns[feature + "_p2min_norm"] = scaledMean(values, false)
  }
}
export function extract(samples, onRow, aux = {}) {
  const kinds = ["eeg", ...["eog", "emg"].filter((kind) => aux[kind])]
  const model = kinds.join("-")
  const cfg = classifier(model),
    n = samples.length / 3000
  const columns = {
    time_norm: Float64Array.from({ length: n }, (_, i) => i / (n - 1)),
    time_hour: Float64Array.from({ length: n }, (_, i) => i / 120),
  }
  for (const [index, kind] of kinds.entries()) {
    const wave = kind === "eeg" ? samples : aux[kind]
    if (wave.length !== samples.length) throw RangeError("Unaligned channels")
    fill(
      columns,
      kind,
      wave,
      onRow && ((i) => onRow(Math.floor((index * n + i) / kinds.length))),
      cfg,
    )
  }
  const rows = Array.from({ length: n }, (_, i) =>
    Float32Array.from(cfg.keys, (key) => columns[key][i]),
  )
  rows.model = model
  return rows
}

export function predict(features, model = "eeg") {
  const { feature, right, value, roots, order } = classifier(model)
  if (!features.every(Number.isFinite)) throw RangeError("Non-finite EEG features")
  const sums = new Float64Array(5)
  for (let i = 0; i < roots.length; i++) {
    let j = roots[i]
    while (feature[j] >= 0) j = features[feature[j]] <= value[j] ? j + 1 : right[j]
    sums[i % 5] += value[j]
  }
  const largest = Math.max(...sums)
  const unscaled = sums.map((s) => Math.exp(s - largest))
  const sum = unscaled.reduce((s, v) => s + v, 0)
  return order.map((i) => unscaled[i] / sum)
}

// Recompute the EEG columns for another synchronous lead. The clock,
// EOG and EMG features are identical to those of the primary run.
export function additionalEEG(samples, features) {
  const cfg = classifier(features.model)
  if (samples.length !== 3000 * features.length) throw RangeError("Unaligned EEG")
  const columns = {}
  fill(columns, "eeg", samples, null, cfg)
  const indexes = cfg.keys.map((key, j) => [key, j]).filter(([key]) => key.startsWith("eeg_"))
  return features.map((row, i) => {
    const copy = row.slice()
    for (const [key, j] of indexes) copy[j] = columns[key][i]
    return copy.every(Number.isFinite) ? predict(copy, features.model) : null
  })
}
