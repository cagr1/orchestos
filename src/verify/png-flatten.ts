import { deflateSync, inflateSync } from 'node:zlib'

const signature = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff
  for (const byte of bytes) {
    crc ^= byte
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0)
  }
  return (crc ^ 0xffffffff) >>> 0
}

function read32(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset] ?? 0) * 0x1000000 +
      ((bytes[offset + 1] ?? 0) << 16) +
      ((bytes[offset + 2] ?? 0) << 8) +
      (bytes[offset + 3] ?? 0)) >>>
    0
  )
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const result = new Uint8Array(data.length + 12)
  const view = new DataView(result.buffer)
  view.setUint32(0, data.length)
  for (let i = 0; i < 4; i++) result[4 + i] = type.charCodeAt(i)
  result.set(data, 8)
  view.setUint32(result.length - 4, crc32(result.subarray(4, result.length - 4)))
  return result
}

/** RGBA 8-bit PNG con píxeles alfa < 255 → PNG RGB compuesto sobre un tablero de ajedrez; si no aplica, null. */
export function flattenPngOnCheckerboard(png: Uint8Array, cell = 16): Uint8Array | null {
  try {
    if (
      png.length < 8 ||
      !signature.every((b, i) => png[i] === b) ||
      !Number.isInteger(cell) ||
      cell <= 0
    )
      return null
    let width = 0,
      height = 0,
      seenHeader = false,
      ended = false
    const compressed: Uint8Array[] = []
    for (let offset = 8; offset + 12 <= png.length; ) {
      const length = read32(png, offset)
      if (length > png.length - offset - 12) return null
      const type = String.fromCharCode(...png.subarray(offset + 4, offset + 8))
      const data = png.subarray(offset + 8, offset + 8 + length)
      if (type === 'IHDR') {
        if (seenHeader || length !== 13) return null
        seenHeader = true
        width = read32(data, 0)
        height = read32(data, 4)
        if (
          !width ||
          !height ||
          data[8] !== 8 ||
          data[9] !== 6 ||
          data[10] !== 0 ||
          data[11] !== 0 ||
          data[12] !== 0
        )
          return null
      } else if (type === 'IDAT') compressed.push(data)
      else if (type === 'IEND') {
        ended = true
        break
      }
      offset += length + 12
    }
    if (!seenHeader || !ended || compressed.length === 0 || width * height > 100_000_000)
      return null
    const packed = new Uint8Array(compressed.reduce((n, p) => n + p.length, 0))
    let cursor = 0
    for (const part of compressed) {
      packed.set(part, cursor)
      cursor += part.length
    }
    const raw = inflateSync(packed)
    const stride = width * 4
    if (raw.length !== (stride + 1) * height) return null
    const pixels = new Uint8Array(stride * height)
    const paeth = (a: number, b: number, c: number) => {
      const p = a + b - c,
        pa = Math.abs(p - a),
        pb = Math.abs(p - b),
        pc = Math.abs(p - c)
      return pa <= pb && pa <= pc ? a : pb <= pc ? b : c
    }
    let transparent = false
    for (let y = 0; y < height; y++) {
      const filter = raw[y * (stride + 1)] ?? 0
      if (filter > 4) return null
      for (let x = 0; x < stride; x++) {
        const value = raw[y * (stride + 1) + 1 + x] ?? 0
        const left = x >= 4 ? (pixels[y * stride + x - 4] ?? 0) : 0
        const up = y ? (pixels[(y - 1) * stride + x] ?? 0) : 0
        const upperLeft = y && x >= 4 ? (pixels[(y - 1) * stride + x - 4] ?? 0) : 0
        const predictor =
          filter === 1
            ? left
            : filter === 2
              ? up
              : filter === 3
                ? Math.floor((left + up) / 2)
                : filter === 4
                  ? paeth(left, up, upperLeft)
                  : 0
        pixels[y * stride + x] = (value + predictor) & 255
      }
      for (let x = 3; x < stride; x += 4)
        if ((pixels[y * stride + x] ?? 255) < 255) transparent = true
    }
    if (!transparent) return null
    const rgb = new Uint8Array(height * (width * 3 + 1))
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++) {
        const src = (y * width + x) * 4,
          dst = y * (width * 3 + 1) + 1 + x * 3
        const a = pixels[src + 3] ?? 0,
          bg = (Math.floor(x / cell) + Math.floor(y / cell)) % 2 ? 255 : 204
        for (let c = 0; c < 3; c++)
          rgb[dst + c] = Math.round(((pixels[src + c] ?? 0) * a + bg * (255 - a)) / 255)
      }
    const ihdr = new Uint8Array(13)
    new DataView(ihdr.buffer).setUint32(0, width)
    new DataView(ihdr.buffer).setUint32(4, height)
    ihdr[8] = 8
    ihdr[9] = 2
    const parts = [
      signature,
      chunk('IHDR', ihdr),
      chunk('IDAT', deflateSync(rgb)),
      chunk('IEND', new Uint8Array()),
    ]
    const output = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
    cursor = 0
    for (const part of parts) {
      output.set(part, cursor)
      cursor += part.length
    }
    return output
  } catch {
    return null
  }
}
