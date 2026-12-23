const SAMPLE_RATE = 16_000
const FRAME_SAMPLES = (SAMPLE_RATE * 30) / 1000
const SPEECH_RMS = 0.015
const SPEECH_FRAMES = 150 / 30

/** Muestras de un WAV PCM16 mono 16 kHz; `null` si la cabecera o los tamaños no cuadran. */
export function parseWav(bytes: Uint8Array): Int16Array | null {
  if (bytes.length < 12) return null
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const tag = (at: number) => String.fromCharCode(...bytes.subarray(at, at + 4))
  if (tag(0) !== 'RIFF' || tag(8) !== 'WAVE') return null
  if (view.getUint32(4, true) + 8 !== bytes.length) return null

  let formatOk = false
  let offset = 12
  while (offset + 8 <= bytes.length) {
    const id = tag(offset)
    const size = view.getUint32(offset + 4, true)
    const start = offset + 8
    if (start + size > bytes.length) return null
    if (id === 'fmt ') {
      formatOk =
        size >= 16 &&
        view.getUint16(start, true) === 1 &&
        view.getUint16(start + 2, true) === 1 &&
        view.getUint32(start + 4, true) === SAMPLE_RATE &&
        view.getUint32(start + 8, true) === SAMPLE_RATE * 2 &&
        view.getUint16(start + 12, true) === 2 &&
        view.getUint16(start + 14, true) === 16
      if (!formatOk) return null
    }
    if (id === 'data') {
      if (!formatOk || size === 0 || size % 2 !== 0) return null
      const samples = new Int16Array(size / 2)
      for (let i = 0; i < samples.length; i++) samples[i] = view.getInt16(start + i * 2, true)
      return samples
    }
    offset = start + size + (size % 2)
  }
  return null
}

/** Con silencio whisper inventa texto: sin voz no se llama al motor. */
export function hasSpeech(samples: Int16Array): boolean {
  let voiced = 0
  for (let start = 0; start + FRAME_SAMPLES <= samples.length; start += FRAME_SAMPLES) {
    let sum = 0
    for (const sample of samples.subarray(start, start + FRAME_SAMPLES))
      sum += (sample / 32768) ** 2
    if (Math.sqrt(sum / FRAME_SAMPLES) >= SPEECH_RMS && ++voiced >= SPEECH_FRAMES) return true
  }
  return false
}
