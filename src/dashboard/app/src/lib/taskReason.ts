import type { RunFailureKind } from '../../../../db/runs'
import { failureSentence } from './failureKind'

const MAX = 140
// Órdenes, pasos superados y líneas de progreso de un hook: salida de consola, no motivo.
const NOISE = /^(?:\$ |[✓✔]|\p{Extended_Pictographic})/u
const FAILED = /^[✗✘✖❌]\s*/u

const plain = (text: string) =>
  text
    .replace(/[\p{Extended_Pictographic}\u{FE0F}✓✔✗✘✖]/gu, '')
    .replace(/\s+/g, ' ')
    .trim()

/** Motivo de una tarea en una frase: la primera útil, sin emojis ni salida de consola. */
export function taskReason(task: {
  retryReason?: string | null
  failureKind?: RunFailureKind | null
}): string {
  const lines = (task.retryReason ?? '')
    .replaceAll('unknown/unknown', '')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
  if (!lines.length) return task.failureKind ? failureSentence(task.failureKind) : ''
  const [first = '', ...rest] = lines
  // El encabezado puede traer pegada la primera línea de consola tras los dos puntos.
  const head = plain(
    first
      .replace(/^(?:unexpected|unknown):\s*/i, '')
      .split(/:\s*(?=\p{Extended_Pictographic}|\$ )/u)[0] ?? '',
  )
  const failed = rest.find((line) => FAILED.test(line))
  const useful = NOISE.test(first) && !FAILED.test(first) ? lines.find((line) => !NOISE.test(line)) : undefined
  const text = failed
    ? `${head}: ${plain(failed).replace(/\s*\([^)]*\)\.?$/, '')}`
    : useful
      ? plain(useful)
      : head
  const sentence = text.split(/(?<=[.!?])\s+(?=\p{Lu})/u)[0] ?? ''
  const short = sentence.length > MAX ? `${sentence.slice(0, MAX - 1).trimEnd()}…` : sentence
  return short.charAt(0).toUpperCase() + short.slice(1)
}
