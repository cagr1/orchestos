import { expect, test } from 'bun:test'
import { amplitude, encodeWav, formatClock, resample, rms, smoothLevel } from './dictation-audio'

test('resample joins chunks, downsamples to 16 kHz and caps at five minutes', () => {
  const out = resample([new Float32Array([0, 0.5, 1]), new Float32Array([1, 1, 1])], 48_000)
  expect(Array.from(out)).toEqual([0.5, 1])
  expect(resample([new Float32Array(16_000 * 301)], 16_000).length).toBe(16_000 * 300)
})

test('encodeWav writes PCM16 mono 16 kHz with the real size', async () => {
  const view = new DataView(await encodeWav(new Float32Array([0, 2, -2])).arrayBuffer())
  expect(view.byteLength).toBe(50)
  expect([view.getUint16(20, true), view.getUint16(22, true), view.getUint16(34, true)]).toEqual([
    1, 1, 16,
  ])
  expect([view.getUint32(24, true), view.getUint32(40, true)]).toEqual([16_000, 6])
  expect([view.getInt16(46, true), view.getInt16(48, true)]).toEqual([32767, -32768])
})

test('level: silence stays flat, attack is faster than release', () => {
  expect(rms(new Float32Array([0.5, -0.5]))).toBe(0.5)
  expect(amplitude(0.005)).toBe(0)
  expect(amplitude(1)).toBe(1)
  expect(smoothLevel(0, 1, 60)).toBeCloseTo(0.632, 2)
  expect(smoothLevel(1, 0, 220)).toBeCloseTo(0.368, 2)
})

test('clock is m:ss', () => {
  expect(formatClock(0)).toBe('0:00')
  expect(formatClock(65_900)).toBe('1:05')
})
