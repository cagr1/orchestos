import type { TimelineTurn } from '../../api/chat'

export function parseDbTime(value: string): number {
  const plain = /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2}(?:\.\d+)?)$/.exec(value)
  return Date.parse(plain ? `${plain[1]}T${plain[2]}Z` : value)
}

/** Sin `timeZone`, Intl usa la del equipo: el mismo mensaje puede caer en otro día en otro país. */
export function formatMessageDate(date: Date, language: 'en' | 'es', timeZone?: string): string {
  const part = (options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(language, { ...options, timeZone }).format(date)
  const month = part({ month: 'long' })
  const day = part({ day: 'numeric' })
  const year = part({ year: 'numeric' })
  return language === 'es'
    ? `${day} de ${month.charAt(0).toUpperCase()}${month.slice(1)}, ${year}`
    : `${month} ${day}, ${year}`
}

export function formatElapsed(ms: number): string {
  const total = Math.max(0, Math.floor((Number.isFinite(ms) ? ms : 0) / 1000))
  if (total < 60) return `${total} s`
  return `${Math.floor(total / 60)} m ${String(total % 60).padStart(2, '0')} s`
}

export function formatDuration(ms: number): string {
  const value = Math.max(0, Number.isFinite(ms) ? ms : 0)
  if (value < 1) return '<1 ms'
  if (value < 1000) return `${Math.round(value)} ms`
  if (value < 60_000) return `${(value / 1000).toFixed(1)} s`
  const total = Math.floor(value / 1000)
  return `${Math.floor(total / 60)} m ${String(total % 60).padStart(2, '0')} s`
}

export function thoughtMs(turn: TimelineTurn): number | undefined {
  const steps = [...turn.steps].sort((a, b) => a.seq - b.seq)
  const lastReasoning = steps.filter((step) => step.type === 'reasoning').pop()
  if (!lastReasoning) return undefined
  const next = steps.find((step) => step.type !== 'agent_activity' && step.seq > lastReasoning.seq)
  const start = parseDbTime(turn.createdAt)
  const end = parseDbTime(next ? next.createdAt : turn.updatedAt)
  const ms = end - start
  if (Number.isNaN(ms) || ms < 0) return undefined
  return ms
}

export function workedMs(turn: TimelineTurn): number | undefined {
  // Interrumpido: `updatedAt` es la hora en que el dashboard lo reconcilió, no la del fin del trabajo.
  if (turn.status === 'pending' || turn.status === 'interrupted') return undefined
  const ms = parseDbTime(turn.updatedAt) - parseDbTime(turn.createdAt)
  return Number.isFinite(ms) && ms >= 0 ? ms : undefined
}
