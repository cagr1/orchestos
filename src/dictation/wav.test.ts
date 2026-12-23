import { describe, expect, test } from 'bun:test'
import { makeWav } from './wav.fixture.ts'
import { hasSpeech, parseWav } from './wav.ts'

describe('wav del dictado', () => {
  test('acepta PCM16 mono 16 kHz, también la muestra de voz', async () => {
    expect(parseWav(makeWav(0.1))).toHaveLength(8000)
    const voice = await Bun.file('scripts/ui-gate/fixtures/dictation/factura-es.wav').bytes()
    expect(hasSpeech(parseWav(voice)!)).toBe(true)
  })

  test('rechaza otro formato, tamaño falso o basura', () => {
    expect(parseWav(makeWav(0.1, 500, 44_100))).toBeNull()
    expect(parseWav(makeWav(0.1, 500, 16_000, 2))).toBeNull()
    expect(parseWav(makeWav(0.1).subarray(0, 100))).toBeNull()
    expect(parseWav(new TextEncoder().encode('no es un wav, nada'))).toBeNull()
  })

  test('rechaza byteRate o blockAlign incoherentes', () => {
    for (const offset of [28, 32]) {
      const wav = makeWav(0.3)
      new DataView(wav.buffer).setUint16(offset, 0, true)
      expect(parseWav(wav)).toBeNull()
    }
  })

  test('silencio, ruido bajo y un chasquido no son voz', () => {
    expect(hasSpeech(parseWav(makeWav(0))!)).toBe(false)
    expect(hasSpeech(parseWav(makeWav(0.01))!)).toBe(false)
    expect(hasSpeech(parseWav(makeWav(0.5, 120))!)).toBe(false)
    expect(hasSpeech(parseWav(makeWav(0.5, 150))!)).toBe(true)
  })
})
