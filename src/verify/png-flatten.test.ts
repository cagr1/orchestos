import { expect, test } from 'bun:test'
import { deflateSync, inflateSync } from 'node:zlib'
import { flattenPngOnCheckerboard } from './png-flatten.ts'

const SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10]

function chunk(type: string, data: Uint8Array): number[] {
  const body = [...Buffer.from(type, 'latin1'), ...data]
  const len = data.length
  const crc = Bun.hash.crc32(new Uint8Array(body))
  return [
    len >>> 24,
    (len >>> 16) & 255,
    (len >>> 8) & 255,
    len & 255,
    ...body,
    crc >>> 24,
    (crc >>> 16) & 255,
    (crc >>> 8) & 255,
    crc & 255,
  ]
}

const paeth = (a: number, b: number, c: number) => {
  const p = a + b - c
  const pa = Math.abs(p - a),
    pb = Math.abs(p - b),
    pc = Math.abs(p - c)
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c
}

/** Encodes RGBA (or RGB) pixels; row y uses filters[y] (0 None, 1 Sub, 4 Paeth). */
function encode(
  w: number,
  h: number,
  px: number[][],
  colorType = 6,
  filters: number[] = [],
): Uint8Array {
  const bpp = colorType === 6 ? 4 : 3
  const raw: number[] = []
  for (let y = 0; y < h; y++) {
    const f = filters[y] ?? 0
    raw.push(f)
    for (let x = 0; x < w * bpp; x++) {
      const v = px[y * w + Math.floor(x / bpp)]![x % bpp]!
      const left = x >= bpp ? px[y * w + Math.floor((x - bpp) / bpp)]![x % bpp]! : 0
      const up = y ? px[(y - 1) * w + Math.floor(x / bpp)]![x % bpp]! : 0
      const ul = y && x >= bpp ? px[(y - 1) * w + Math.floor((x - bpp) / bpp)]![x % bpp]! : 0
      const pred = f === 1 ? left : f === 4 ? paeth(left, up, ul) : 0
      raw.push((v - pred) & 255)
    }
  }
  const ihdr = new Uint8Array(13)
  new DataView(ihdr.buffer).setUint32(0, w)
  new DataView(ihdr.buffer).setUint32(4, h)
  ihdr[8] = 8
  ihdr[9] = colorType
  return new Uint8Array([
    ...SIGNATURE,
    ...chunk('IHDR', ihdr),
    ...chunk('IDAT', deflateSync(new Uint8Array(raw))),
    ...chunk('IEND', new Uint8Array()),
  ])
}

/** Decodes the RGB output (filter 0 rows, as the encoder under test writes them). */
function decodeRgb(png: Uint8Array): { w: number; h: number; px: number[][] } {
  const view = new DataView(png.buffer, png.byteOffset)
  let pos = 8,
    w = 0,
    h = 0
  const idat: number[] = []
  while (pos < png.length) {
    const len = view.getUint32(pos)
    const type = Buffer.from(png.slice(pos + 4, pos + 8)).toString('latin1')
    const data = png.slice(pos + 8, pos + 8 + len)
    if (type === 'IHDR') {
      w = view.getUint32(pos + 8)
      h = view.getUint32(pos + 12)
      expect(data[9]).toBe(2)
    }
    if (type === 'IDAT') idat.push(...data)
    expect(view.getUint32(pos + 8 + len)).toBe(Bun.hash.crc32(png.slice(pos + 4, pos + 8 + len)))
    pos += 12 + len
  }
  const raw = inflateSync(new Uint8Array(idat))
  const px: number[][] = []
  for (let y = 0; y < h; y++) {
    expect(raw[y * (w * 3 + 1)]).toBe(0)
    for (let x = 0; x < w; x++) {
      const o = y * (w * 3 + 1) + 1 + x * 3
      px.push([raw[o]!, raw[o + 1]!, raw[o + 2]!])
    }
  }
  return { w, h, px }
}

const RED_HIDDEN = [255, 0, 0, 0]
const BLUE = [0, 0, 255, 255]

test('VER.8: transparent pixels show the checkerboard, not the colour hidden under them', () => {
  const px = Array.from({ length: 16 }, (_, i) => (i % 4 < 2 ? RED_HIDDEN : BLUE))
  const out = flattenPngOnCheckerboard(encode(4, 4, px, 6, [0, 1, 4, 4]), 2)!
  const { w, h, px: rgb } = decodeRgb(out)
  expect([w, h]).toEqual([4, 4])
  for (let i = 0; i < 16; i++) {
    const x = i % 4,
      y = Math.floor(i / 4)
    if (x < 2) {
      const bg = (Math.floor(x / 2) + Math.floor(y / 2)) % 2 ? 255 : 204
      expect(rgb[i]).toEqual([bg, bg, bg])
    } else expect(rgb[i]).toEqual([0, 0, 255])
  }
})

test('VER.8: nothing to flatten returns null', () => {
  expect(flattenPngOnCheckerboard(encode(2, 2, Array(4).fill(BLUE)))).toBeNull()
  expect(flattenPngOnCheckerboard(encode(2, 2, Array(4).fill([1, 2, 3]), 2))).toBeNull()
  expect(flattenPngOnCheckerboard(new Uint8Array([1, 2, 3]))).toBeNull()
})

test('VER.8: a header with a non-zero compression or filter method is not a PNG', () => {
  for (const field of [10, 11]) {
    const png = encode(1, 1, [RED_HIDDEN])
    png[16 + field] = 1
    const crc = Bun.hash.crc32(png.slice(12, 29))
    new DataView(png.buffer).setUint32(29, crc)
    expect(flattenPngOnCheckerboard(png)).toBeNull()
  }
})
