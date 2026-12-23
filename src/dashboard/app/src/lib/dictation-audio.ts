export const DICTATION_RATE = 16_000
export const MAX_DICTATION_MS = 5 * 60_000

export function rms(samples: Float32Array): number {
  let sum = 0
  for (const sample of samples) sum += sample * sample
  return samples.length ? Math.sqrt(sum / samples.length) : 0
}

/** RMS a amplitud 0–1; el ruido de fondo queda en la línea basal. */
export function amplitude(level: number): number {
  return Math.min(1, Math.max(0, (level - 0.01) / 0.14))
}

export function smoothLevel(current: number, target: number, elapsedMs: number): number {
  const tau = target > current ? 60 : 220
  return current + (target - current) * (1 - Math.exp(-elapsedMs / tau))
}

export function formatClock(ms: number): string {
  const seconds = Math.floor(Math.max(0, ms) / 1000)
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}

/** Une los tramos y los baja a 16 kHz promediando cada ventana, sin pasar de 5 min. */
export function resample(chunks: Float32Array[], rate: number): Float32Array {
  const input = new Float32Array(chunks.reduce((total, chunk) => total + chunk.length, 0))
  let offset = 0
  for (const chunk of chunks) {
    input.set(chunk, offset)
    offset += chunk.length
  }
  const ratio = rate / DICTATION_RATE
  const output = new Float32Array(
    Math.min(Math.floor(input.length / ratio), (MAX_DICTATION_MS / 1000) * DICTATION_RATE),
  )
  for (let i = 0; i < output.length; i++) {
    const start = Math.floor(i * ratio)
    const end = Math.max(start + 1, Math.floor((i + 1) * ratio))
    let sum = 0
    for (let j = start; j < end; j++) sum += input[j] ?? 0
    output[i] = sum / (end - start)
  }
  return output
}

export function encodeWav(samples: Float32Array): Blob {
  const view = new DataView(new ArrayBuffer(44 + samples.length * 2))
  const text = (at: number, value: string) => {
    for (let i = 0; i < value.length; i++) view.setUint8(at + i, value.charCodeAt(i))
  }
  text(0, 'RIFF')
  view.setUint32(4, 36 + samples.length * 2, true)
  text(8, 'WAVE')
  text(12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, DICTATION_RATE, true)
  view.setUint32(28, DICTATION_RATE * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  text(36, 'data')
  view.setUint32(40, samples.length * 2, true)
  for (let i = 0; i < samples.length; i++) {
    const sample = Math.min(1, Math.max(-1, samples[i]))
    view.setInt16(44 + i * 2, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true)
  }
  return new Blob([view.buffer], { type: 'audio/wav' })
}

export type Capture = { stop: () => Blob }

export async function openCapture(handlers: {
  onAudio: (level: number) => void
  onLost: () => void
}): Promise<Capture> {
  if (!navigator.mediaDevices?.getUserMedia)
    throw new DOMException('No capture', 'NotFoundError')
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1 } })
  const stopTracks = () => {
    for (const track of stream.getTracks()) track.stop()
  }
  let context: AudioContext | undefined
  try {
    context = new AudioContext()
    void context.resume()
    const source = context.createMediaStreamSource(stream)
    // ScriptProcessor entrega PCM sin cargar un módulo de worklet aparte.
    const processor = context.createScriptProcessor(2048, 1, 1)
    const chunks: Float32Array[] = []
    processor.onaudioprocess = (event) => {
      const samples = new Float32Array(event.inputBuffer.getChannelData(0))
      chunks.push(samples)
      handlers.onAudio(rms(samples))
    }
    for (const track of stream.getTracks()) track.onended = handlers.onLost
    source.connect(processor)
    processor.connect(context.destination)
    const active = context
    return {
      stop() {
        processor.onaudioprocess = null
        source.disconnect()
        processor.disconnect()
        stopTracks()
        void active.close().catch(() => {})
        return encodeWav(resample(chunks, active.sampleRate))
      },
    }
  } catch (error) {
    stopTracks()
    void context?.close().catch(() => {})
    throw error
  }
}
