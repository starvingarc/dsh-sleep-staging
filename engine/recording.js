import { createHash } from "node:crypto"
import { check, readNPZ } from "./npz.js"
export { check, InputError } from "./npz.js"

export const maxSize = 256 * 1024 ** 2
export const validRate = (x) => Number.isInteger(x) && x >= 64 && x <= 1024
export const hash = (data) => createHash("sha256").update(data).digest("hex")
function duration(seconds) {
  check(seconds >= 300 && seconds <= 86400, "请选择连续 5 分钟至 24 小时的脑电记录。")
}
function number(s) {
  check(
    /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(s) && Number.isFinite(+s),
    "发现缺失或非数值数据。",
  )
  return +s
}
function csv(buf, rate) {
  check(validRate(rate), "请提供 64 到 1024 Hz 的整数采样率。")
  const first = buf.indexOf(10)
  check(first > 0 && first <= 100, "CSV 缺少表头。")
  const heading = buf
    .toString("utf8", 0, first)
    .replace(/^\uFEFF/, "")
    .trim()
  const times = heading === "time_s,eeg_uv"
  check(times || heading === "eeg_uv", "CSV 首行应为 eeg_uv 或 time_s,eeg_uv。")
  let length = 0
  for (let i = first + 1; i < buf.length; i++) if (buf[i] === 10) length++
  if (buf.at(-1) !== 10) length++
  check(length <= 20_000_000, "CSV 最多 2,000 万行。")
  duration(length / rate)
  const samples = new Float64Array(length)
  let start = first + 1,
    origin
  for (let i = 0; i < length; i++) {
    let end = buf.indexOf(10, start)
    if (end === -1) end = buf.length
    check(end > start && end - start <= 160, "CSV 存在空行或异常长的行。")
    const line = buf.toString("latin1", start, end).trim()
    start = end + 1
    let value = line
    if (times) {
      const cut = line.indexOf(",")
      check(cut > 0, "CSV 时间列缺失。")
      const t = number(line.slice(0, cut).trim())
      if (i === 0) origin = t
      check(
        Math.abs((t - origin) * rate - i) <= 0.05,
        "时间列不连续或采样率不匹配，请按连续时段分开导入。",
      )
      value = line.slice(cut + 1).trim()
    }
    samples[i] = number(value)
  }
  return { samples, rate, lead: "eeg_uv" }
}
// Only explicit eye and chin signals qualify. Names stay in the local UI.
// Keep low-rate envelopes visible in the exclusions, never upsample them as EMG.
function kind(name) {
  if (
    /EKG|ECG|ANNOTATION|TRIGGER|MARKER|RESP|SAO2|SPO2|FLOW|SNORE|AIRFLOW|POSITION|LIGHT|TEMP|THOR|ABD|LEG|TIB|PULSE|BREATH/i.test(
      name,
    )
  )
    return null
  if (/EOG|\b(?:E1|E2|LOC|ROC)\b/i.test(name)) return "eog"
  if (/CHIN|SUBMENT|MENTALIS|MENTON/i.test(name)) return "emg"
  if (/EMG/i.test(name)) return null
  return "eeg"
}
export function recognized(name) {
  return /\bEEG\b|\b(?:C[34z]|FP[12z]|F[3478z]|O[12z]|P[3478z])\b/i.test(name)
}
export function channels(buf) {
  const field = (start, width) => buf.toString("latin1", start, start + width).trim()
  const bad = "EDF 文件头或数据记录不完整。"
  check(buf.length >= 256 && field(0, 8) === "0", "请选择 EDF 或连续 EDF+ 文件。")
  check(!field(192, 44).startsWith("EDF+D"), "暂不拼接间断的 EDF+D 记录。")
  const n = number(field(252, 4)),
    seconds = number(field(244, 8)),
    records = number(field(236, 8))
  const header = 256 * (1 + n)
  check(
    Number.isInteger(n) &&
      n >= 1 &&
      n <= 256 &&
      number(field(184, 8)) === header &&
      buf.length > header &&
      seconds > 0 &&
      seconds <= 120,
    bad,
  )
  const get = (i, base, width) => field(256 + base * n + width * i, width)
  const counts = Array.from({ length: n }, (_, i) => number(get(i, 216, 8)))
  check(
    counts.every((v) => Number.isInteger(v) && v > 0),
    bad,
  )
  const stride = 2 * counts.reduce((a, b) => a + b, 0),
    total = (buf.length - header) / stride
  check(Number.isInteger(total) && (records === -1 || total === records), bad)
  duration(total * seconds)
  const found = [],
    auxiliary = { eog: [], emg: [] },
    excluded = []
  let offset = header
  for (const [i, count] of counts.entries()) {
    const name = get(i, 0, 16),
      unit = get(i, 96, 8),
      rate = Math.round(count / seconds)
    const begin = offset
    offset += 2 * count
    const role = kind(name)
    if (!role || !name) continue
    if (
      !["uV", "µV", "mV", "V"].includes(unit) ||
      !validRate(rate) ||
      Math.abs(rate * seconds - count) > 1e-6
    ) {
      if (role !== "eeg" || recognized(name))
        excluded.push({
          role,
          rate: count / seconds,
          reason: !["uV", "µV", "mV", "V"].includes(unit) ? "unit" : "rate",
        })
      continue
    }
    const group = role === "eeg" ? found : auxiliary[role]
    check(
      /^[\x20-\x7e\xa0-\xff]+$/.test(name) && !group.some((ch) => ch.name === name),
      "EDF 导联名重复或无效。",
    )
    const low = number(get(i, 104, 8)),
      high = number(get(i, 112, 8)),
      min = number(get(i, 120, 8)),
      max = number(get(i, 128, 8))
    check(min >= -32768 && max <= 32767 && min < max && high !== low, bad)
    const factor = unit === "V" ? 1e6 : unit === "mV" ? 1000 : 1
    const scale = (high - low) / (max - min)
    group.push({
      name,
      unit,
      rate,
      // Cheap native-unit prescan. No downsampling or model involved.
      flatEpochs() {
        if (count * total > 32_000_000) return Infinity
        const width = 30 * rate
        let flat = 0
        for (let a = 0; a + width <= count * total; a += width) {
          const first = begin + Math.floor(a / count) * stride + 2 * (a % count)
          const v = buf.readInt16LE(first)
          let equal = true
          for (let j = 1; j < width; j++) {
            const k = a + j
            if (buf.readInt16LE(begin + Math.floor(k / count) * stride + 2 * (k % count)) !== v) {
              equal = false
              break
            }
          }
          if (equal) flat++
        }
        return flat
      },
      read() {
        check(count * total <= 32_000_000, "单导联最多 3,200 万点。请先裁剪或降采样。")
        const samples = new Float64Array(count * total)
        for (let j = 0; j < total; j++) {
          let pos = begin + j * stride
          for (let k = 0; k < count; k++, pos += 2)
            samples[j * count + k] = ((buf.readInt16LE(pos) - min) * scale + low) * factor
        }
        return { samples, rate, lead: name }
      },
    })
  }
  check(found.length, "未找到带电压单位的导联。请选择 64 到 1024 Hz 的 EEG。")
  const priority = (name) =>
    (/\bC[34]\b/i.test(name) ? 10 : 0) + (/EEG/i.test(name) ? 2 : 0) + (/CZ/i.test(name) ? 1 : 0)
  found.auxiliary = auxiliary
  found.excluded = excluded
  return found.sort((a, b) => priority(b.name) - priority(a.name))
}
function bessel(x) {
  let a = 1,
    b = 1
  for (let i = 1; i <= 20; i++) {
    a *= (x * x) / (4 * i * i)
    b += a
  }
  return b
}
// A rational polyphase low-pass following scipy.signal.resample_poly's
// default 10*max(up,down) half width and Kaiser beta=5, zero outside the input.
export function resample(data, rate) {
  if (rate === 100) return Float32Array.from(data)
  let a = 100,
    b = rate
  while (b) {
    const rem = a % b
    a = b
    b = rem
  }
  const up = 100 / a,
    down = rate / a,
    max = Math.max(up, down),
    half = 10 * max
  const kernel = new Float64Array(2 * half + 1)
  let sum = 0
  for (let k = -half; k <= half; k++) {
    const v = (Math.PI * k) / max
    const h = (k ? Math.sin(v) / v : 1) * bessel(5 * Math.sqrt(1 - (k / half) ** 2))
    kernel[half + k] = h
    sum += h
  }
  const output = new Float32Array(Math.ceil((data.length * up) / down))
  for (let i = 0; i < output.length; i++) {
    const centre = i * down
    const start = Math.max(0, Math.ceil((centre - half) / up))
    const end = Math.min(data.length - 1, Math.floor((centre + half) / up))
    let y = 0
    for (let j = start; j <= end; j++) y += data[j] * kernel[half + centre - j * up]
    output[i] = (y * up) / sum
  }
  return output
}
export function inspect(buf, format, example = null) {
  check(buf.length > 0 && buf.length <= maxSize, "文件为空或超过 256 MiB。")
  check(["edf", "csv", "npz"].includes(format), "仅支持 EDF、CSV 和 NPZ。")
  const leads = format === "edf" ? channels(buf) : []
  const basic = ({ name, rate, unit }) => ({ name, rate, unit })
  return {
    format,
    example,
    channels: leads.map(basic),
    size: buf.length,
    gain: 1,
    auxiliary: {
      eog: (leads.auxiliary?.eog ?? []).map(basic),
      emg: (leads.auxiliary?.emg ?? []).map(basic),
    },
    excluded: leads.excluded ?? [],
  }
}
function normalise(source, n) {
  const signal = source.samples
  for (const x of signal)
    check(Number.isFinite(x) && Math.abs(x) <= 1e7, "信号存在缺失值或幅值异常，请核对电压单位。")
  const width = 30 * source.rate
  check(Math.floor(signal.length / width) === n, "多通道时长未对齐。")
  const blank = []
  for (let i = 0; i < n; i++) {
    const row = signal.subarray(i * width, (i + 1) * width)
    if (row.every((v) => v === row[0])) blank.push(i)
  }
  const wave = resample(signal.subarray(0, n * width), source.rate)
  return { wave, blank }
}
// The adaptive path uses only the same synchronous montage as explicit
// fusion. It cannot infer the data source or select the site-specific model.
const montage = ["C4-M1", "C3-M2", "F4-M1"]
const cleanName = (s) => (s || "").toUpperCase().replace(/^EEG\s+/, "")
function fusionLeads(leads, name, hz) {
  const primary = cleanName(name)
  if (!montage.slice(0, 2).includes(primary)) return []
  return montage
    .filter((key) => key !== primary)
    .flatMap((key) => {
      const rows = leads.filter((v) => cleanName(v.name) === key && v.rate === hz)
      // Aliases of the same montage position must not count as extra votes.
      return rows.length === 1 ? rows : []
    })
}
// Stable tie-break by EDF order within the central group. The model receives
// only roles, quality and units, never user-entered EDF strings.
export function plan(buf, info, route = "auto") {
  check(
    ["auto", "eeg", "first", "fusion", "adaptive", "hmc"].includes(route),
    "请选择有效的导联策略。",
  )
  const advanced = ["fusion", "hmc"].includes(route)
  if (advanced) check(info.format === "edf", "多导融合需要 EDF 文件。")
  if (info.format !== "edf") return {}
  const leads = channels(buf)
  const select = (group, role) => {
    const rows = group.map((c, index) => ({
      index,
      central: /\bC[34]\b/i.test(c.name),
      known: recognized(c.name),
      bad: c.flatEpochs(),
    }))
    if (role === "eeg" && rows.some((c) => c.known))
      rows.splice(0, rows.length, ...rows.filter((c) => c.known))
    if (role !== "eeg" && route === "eeg") return -1
    if (!rows.length) return -1
    if (route !== "first")
      rows.sort(
        (a, b) =>
          a.bad - b.bad || (role === "eeg" ? +b.central - +a.central : 0) || a.index - b.index,
      )
    return rows[0].index
  }
  const channel = select(leads, "eeg")
  const primary = leads[channel]
  // Apply automatic fusion only to the supported three-EEG montage.
  // Partial montages remain available via an explicit fusion request.
  const adaptive =
    route === "adaptive" &&
    fusionLeads(leads, primary.name, primary.rate).length === 2 &&
    leads.filter((v) => cleanName(v.name) === cleanName(primary.name)).length === 1
  return {
    channel,
    eog: select(leads.auxiliary.eog, "eog"),
    emg: select(leads.auxiliary.emg, "emg"),
    ...(advanced ? { profile: route } : adaptive ? { profile: "fusion" } : {}),
  }
}
export function read(buf, info, { rate, channel, gain = 1, eog, emg, profile } = {}) {
  check(gain === 1, "安装版只使用原始增益。")
  const { format, example } = info
  let leads
  let source
  if (format === "npz") source = readNPZ(buf)
  else if (format === "csv") source = csv(buf, example ? 100 : rate)
  else {
    leads = channels(buf)
    check(Number.isInteger(channel) && channel >= 0 && channel < leads.length, "请选择 EEG 导联。")
    source = leads[channel].read()
  }
  const { samples, device = null, lead } = source
  const hz = source.rate,
    n = Math.floor(samples.length / (30 * hz))
  duration(samples.length / hz)
  const { wave, blank } = normalise(source, n)
  check(blank.length < n, "整份记录都是恒定信号，请检查导联。")
  const aux = {},
    chosen = {},
    detail = {},
    excluded = [...(info.excluded || [])]
  for (const [role, index] of Object.entries({ eog, emg })) {
    const list = leads?.auxiliary[role] ?? []
    const which = index === undefined ? (list.length ? 0 : -1) : index
    if (which === -1) continue
    check(Number.isInteger(which) && !!list[which], "请选择有效的眼电或颏肌电导联。")
    const extra = list[which].read()
    const result = normalise(extra, n)
    if (result.blank.length === n) {
      excluded.push({ role, rate: extra.rate, reason: "constant" })
      continue
    }
    aux[role] = result.wave
    detail[role] = extra.lead
    chosen[role] = {
      index: which,
      rate: extra.rate,
      blank: result.blank.length,
      missing: result.blank,
    }
  }
  const extra = []
  if (profile) {
    check(["fusion", "hmc"].includes(profile) && leads && !device, "分期方案与数据不匹配。")
    // Use a fixed vocabulary, never leak arbitrary EDF header text to the agent.
    const primary = cleanName(lead)
    check(montage.slice(0, 2).includes(primary), "多导融合需选择 C4-M1 或 C3-M2。")
    for (const c of fusionLeads(leads, lead, hz)) {
      extra.push({ name: cleanName(c.name), ...normalise(c.read(), n) })
    }
    check(extra.length > 0, "请确认另有同步的 C3-M2、C4-M1 或 F4-M1。")
    if (profile === "hmc")
      check(
        primary === "C4-M1" &&
          hz === 256 &&
          n >= 240 &&
          extra.length === 2 &&
          detail.eog === "EOG E1-M2" &&
          detail.emg === "EMG chin" &&
          chosen.eog?.rate === 256 &&
          chosen.emg?.rate === 256,
        "HMC 研究校准仅适用于对应的整夜 256 Hz 多导组合。可改用默认分期。",
      )
  }
  const meta = {
    format,
    ...(profile ? { profile, primary_eeg: cleanName(lead), extra_eeg: extra.map((v) => v.name) } : {}),
    rate: hz,
    hz: 100,
    epochs: n,
    seconds: n * 30,
    trim_s: +(samples.length / hz - n * 30).toFixed(4),
    gain: 1,
    channels_used: {
      eeg: {
        index: leads ? channel : 0,
        rate: hz,
        blank: blank.length,
        central: /\bC[34]\b/i.test(lead),
        unit: leads?.[channel]?.unit ?? "uV",
      },
      ...Object.fromEntries(Object.entries(chosen).map(([k, { missing, ...v }]) => [k, v])),
    },
    excluded,
    has_device: !!device,
    example,
    sources: { [example ? "合成信号" : "上传信号"]: n },
  }
  return { wave, aux, extra, detail, blank, chosen, device, meta, lead, sha: hash(buf) }
}
