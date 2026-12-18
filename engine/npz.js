// Read only known numeric and label arrays in memory. No filesystem extraction, no
// Python interpreter, no eval, pickle or object types. Validate sizes first.
import { crc32, inflateRawSync } from "node:zlib"

export class InputError extends Error {}
export function check(ok, message) {
  if (!ok) throw new InputError(message)
}
function archive(buf) {
  const bad = "NPZ 目录损坏或格式不支持，请用 NumPy 重新保存。"
  const end = buf.lastIndexOf(Buffer.from([80, 75, 5, 6]))
  check(
    end >= 0 && end + 22 <= buf.length && end + 22 + buf.readUInt16LE(end + 20) === buf.length,
    bad,
  )
  const n = buf.readUInt16LE(end + 10)
  let pos = buf.readUInt32LE(end + 16)
  const limit = pos
  check(
    n >= 2 &&
      n <= 64 &&
      buf.readUInt32LE(end + 4) === 0 &&
      buf.readUInt16LE(end + 8) === n &&
      pos + buf.readUInt32LE(end + 12) === end,
    bad,
  )
  const entries = new Map()
  for (let i = 0; i < n; i++) {
    check(pos + 46 <= end && buf.readUInt32LE(pos) === 0x02014b50, bad)
    const len = buf.readUInt16LE(pos + 28)
    const id = buf.toString("utf8", pos + 46, pos + 46 + len)
    const off = buf.readUInt32LE(pos + 42),
      size = buf.readUInt32LE(pos + 24)
    const method = buf.readUInt16LE(pos + 10),
      clen = buf.readUInt32LE(pos + 20)
    const checksum = buf.readUInt32LE(pos + 16)
    check(
      len > 0 &&
        len <= 240 &&
        !entries.has(id) &&
        !(buf.readUInt16LE(pos + 8) & 1) &&
        off + 30 <= limit &&
        buf.readUInt32LE(off) === 0x04034b50,
      bad,
    )
    const start = off + 30 + buf.readUInt16LE(off + 26) + buf.readUInt16LE(off + 28)
    check(
      start + clen <= limit &&
        buf.readUInt16LE(off + 26) === len &&
        buf.toString("utf8", off + 30, off + 30 + len) === id &&
        buf.readUInt16LE(off + 8) === method,
      bad,
    )
    entries.set(id, () => {
      const max = id === "nd_uv.npy" ? 80 * 1024 ** 2 : 1024 ** 2
      check(
        size > 0 && size <= max && (method === 0 || method === 8),
        "NPZ 数组过大或压缩方式不支持。",
      )
      const src = buf.subarray(start, start + clen)
      const data = method === 8 ? inflateRawSync(src, { maxOutputLength: size }) : src
      check(data.length === size && crc32(data) === checksum, "NPZ 数据校验失败。")
      return data
    })
    pos += 46 + len + buf.readUInt16LE(pos + 30) + buf.readUInt16LE(pos + 32)
  }
  check(pos === end, bad)
  return entries
}
function array(buf) {
  const bad = "仅支持普通 NumPy 数值或定长字符串数组。"
  check(
    buf.length > 12 && buf.toString("latin1", 0, 6) === "\x93NUMPY" && [1, 2, 3].includes(buf[6]),
    bad,
  )
  const base = buf[6] === 1 ? 10 : 12
  const length = base === 10 ? buf.readUInt16LE(8) : buf.readUInt32LE(8)
  check(length <= 8192 && base + length <= buf.length, bad)
  const header = buf.toString("latin1", base, base + length)
  const type = header.match(/['"]descr['"]\s*:\s*['"]([|<>=])([fiuUS])(\d{1,3})['"]/)
  const shape = header.match(/['"]shape['"]\s*:\s*\(([\d,\s]*)\)/)
  const order = header.match(/['"]fortran_order['"]\s*:\s*(True|False)/)
  check(type && shape && order, bad)
  const dims = shape[1]
    .split(",")
    .map((t) => t.trim())
    .filter(Boolean)
    .map(Number)
  const size = dims.reduce((x, y) => x * y, 1)
  const kind = type[2],
    width = Number(type[3]) * (kind === "U" ? 4 : 1),
    little = type[1] !== ">"
  check(
    dims.length <= 2 &&
      Number.isSafeInteger(size) &&
      size > 0 &&
      width > 0 &&
      width <= 128 &&
      size * width === buf.length - base - length,
    bad,
  )
  const view = new DataView(buf.buffer, buf.byteOffset + base + length, size * width)
  const get =
    kind === "f" && [4, 8].includes(width)
      ? "getFloat" + width * 8
      : ["i", "u"].includes(kind) && [1, 2, 4, 8].includes(width)
        ? "get" + (width === 8 ? "Big" : "") + (kind === "u" ? "Uint" : "Int") + width * 8
        : null
  return {
    dims,
    size,
    column: order[1] === "True",
    numeric: !!get,
    number(i) {
      check(get, bad)
      return Number(view[get](i * width, little))
    },
    label(i) {
      check(kind === "U" || kind === "S", bad)
      let value = ""
      for (let j = 0; j < width; j += kind === "U" ? 4 : 1) {
        const code =
          kind === "U" ? view.getUint32(i * width + j, little) : view.getUint8(i * width + j)
        check(code < 128, bad)
        value += String.fromCharCode(code)
      }
      return value.replace(/\0+$/, "")
    },
  }
}
export function readNPZ(buf) {
  try {
    const z = archive(buf)
    check(z.has("fs.npy") && z.has("nd_uv.npy"), "NPZ 需包含 fs 和 nd_uv。")
    const fs = array(z.get("fs.npy")()),
      x = array(z.get("nd_uv.npy")())
    const n = x.dims[0]
    check(
      fs.size === 1 &&
        fs.number(0) === 100 &&
        x.dims.length === 2 &&
        x.dims[1] === 3000 &&
        x.numeric,
      "NPZ 需要 fs=100，nd_uv 形状为段数 × 3000，单位 µV。",
    )
    check(n >= 10 && n <= 2880, "请选择连续 5 分钟至 24 小时的记录。")
    if (z.has("start.npy")) {
      const start = array(z.get("start.npy")())
      const message =
        "NPZ 的 start 需按 100 Hz 采样点连续排列，相邻起点应间隔 3000。请将不连续时段分开导入。"
      check(start.dims.length === 1 && start.size === n && start.numeric, message)
      const origin = start.number(0)
      check(Number.isSafeInteger(origin) && origin >= 0, message)
      for (let i = 1; i < n; i++) {
        const position = start.number(i)
        check(Number.isSafeInteger(position) && position - origin === i * 3000, message)
      }
    }
    let device = null
    if (z.has("device.npy")) {
      const d = array(z.get("device.npy")())
      check(d.dims.length === 1 && d.size === n, "设备分期段数与脑电不匹配。")
      device = Array.from({ length: n }, (_, i) => {
        const v = d.label(i)
        check(
          ["W", "N1", "N2", "N3", "R", "REM", "BAD"].includes(v),
          "设备分期应为 W、N1、N2、N3、R、REM 或 BAD。",
        )
        return v === "REM" ? "R" : v
      })
    }
    const samples = new Float32Array(x.size)
    for (let i = 0; i < x.size; i++)
      samples[i] = x.number(x.column ? (i % 3000) * n + Math.floor(i / 3000) : i)
    return { samples, device, rate: 100, lead: "nd_uv" }
  } catch (err) {
    if (err instanceof InputError) throw err
    throw new InputError("NPZ 记录无法读取，请检查文件是否完整。")
  }
}
