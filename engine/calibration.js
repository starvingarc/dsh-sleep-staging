// Optional late fusion on an aligned montage. Never replace a missing primary
// epoch with a guess. The temporal model is for the HMC development domain.
import { readFileSync } from "node:fs"
import { check, hash } from "./recording.js"
import { labels, additionalEEG } from "./model.js"

let weights
function load() {
  if (weights) return weights
  const bytes = readFileSync(new URL("../model/hmc.json", import.meta.url))
  check(
    hash(bytes) === "2fe91942e5810037e15080f911406c39e107c6707115e42bac9529dcf316610e",
    "校准模型校验失败。",
  )
  weights = JSON.parse(bytes)
  check(weights.labels.join() === labels.join(), "校准模型标签不匹配。")
  return weights
}

// W, N1, N2, N3, R at t, t−1, t+1, previous five and following five epochs.
// Endpoints use available observations. A gap never contributes context.
export function adjusted(primary, i) {
  if (!primary[i]) return null
  const { offset, weights } = load()
  const side = (step, count) => {
    const sum = new Float64Array(5)
    let n = 0
    for (let j = i + step; n < count && primary[j]; j += step) {
      for (let k = 0; k < 5; k++) sum[k] += primary[j][k]
      n++
    }
    return n ? sum.map((v) => v / n) : primary[i]
  }
  const x = [...primary[i], ...side(-1, 1), ...side(1, 1), ...side(-1, 5), ...side(1, 5)].map((v) =>
    Math.log(0.001 + v),
  )
  const z = weights.map((row, k) => row.reduce((total, w, j) => total + w * x[j], offset[k]))
  const high = Math.max(...z)
  const exp = z.map((v) => Math.exp(v - high))
  const sum = exp.reduce((a, b) => a + b)
  return exp.map((v) => v / sum)
}

// Reuse every non-EEG column and classifier. Do not mix independently
// normalised segments or auxiliary channels from other recordings.
export function combine(extra, features, primary, first, profile) {
  const end = first + features.length
  const usable = extra.filter((r) => !r.blank.some((i) => i >= first && i < end))
  const more = usable.map((r) => additionalEEG(r.wave.subarray(first * 3000, end * 3000), features))
  const hmc = profile === "hmc" && features.model === "eeg-eog-emg" && more.length === 2
  return primary.map((p, i) => {
    if (!p) return { posterior: null, mode: "missing" }
    const votes = more.map((rows) => rows[i]).filter(Boolean)
    if (!votes.length) return { posterior: p, mode: "primary" }
    const fused = p.map(
      (v, k) => (v + votes.reduce((sum, row) => sum + row[k], 0)) / (1 + votes.length),
    )
    if (!hmc || votes.length !== 2) return { posterior: fused, mode: "fusion" }
    const local = adjusted(primary, i)
    return { posterior: fused.map((v, k) => (2 * v + local[k]) / 3), mode: "hmc" }
  })
}
