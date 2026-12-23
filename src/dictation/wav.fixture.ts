/** WAV PCM16 de prueba: tono cuadrado de amplitud dada (0–1). */
export function makeWav(amplitude: number, ms = 500, rate = 16_000, channels = 1) {
  const count = Math.round((rate * ms) / 1000)
  const bytes = new Uint8Array(44 + count * 2)
  const view = new DataView(bytes.buffer)
  const tag = (at: number, text: string) => bytes.set(new TextEncoder().encode(text), at)
  tag(0, 'RIFF')
  view.setUint32(4, bytes.length - 8, true)
  tag(8, 'WAVE')
  tag(12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, channels, true)
  view.setUint32(24, rate, true)
  view.setUint32(28, rate * channels * 2, true)
  view.setUint16(32, channels * 2, true)
  view.setUint16(34, 16, true)
  tag(36, 'data')
  view.setUint32(40, count * 2, true)
  for (let i = 0; i < count; i++)
    view.setInt16(44 + i * 2, Math.round((i % 2 ? amplitude : -amplitude) * 32767), true)
  return bytes
}
