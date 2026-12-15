export const MAX_RUN_MS = 2 * 60 * 60 * 1000

export type TimeoutKind = 'idle' | 'max'

/** Temporizadores históricos de los roles CLI (incluido el revisor). Corta si no hay salida en `idleMs` o si el run supera `maxMs`; `onExpire` se llama una sola vez. */
export function startRunTimers(
  idleMs: number,
  onExpire: (kind: TimeoutKind) => void,
  maxMs: number = MAX_RUN_MS,
): { touch(): void; clear(): void; settle(ms: number, onSettle: () => void): void } {
  let expired = false
  let cleared = false
  let idleTimer: ReturnType<typeof setTimeout>
  let settleTimer: ReturnType<typeof setTimeout> | undefined

  const expire = (kind: TimeoutKind) => {
    if (expired || cleared) return
    expired = true
    clearTimeout(idleTimer)
    clearTimeout(maxTimer)
    clearTimeout(settleTimer)
    onExpire(kind)
  }
  const resetIdle = () => {
    clearTimeout(idleTimer)
    idleTimer = setTimeout(() => expire('idle'), idleMs)
  }
  const maxTimer = setTimeout(() => expire('max'), maxMs)
  resetIdle()

  return {
    touch() {
      clearTimeout(settleTimer)
      if (!expired && !cleared) resetIdle()
    },
    clear() {
      cleared = true
      clearTimeout(idleTimer)
      clearTimeout(maxTimer)
      clearTimeout(settleTimer)
    },
    /** Tras la respuesta final, `onSettle` si no llega más salida en `ms`; cualquier `touch` lo cancela. */
    settle(ms, onSettle) {
      clearTimeout(settleTimer)
      if (expired || cleared) return
      settleTimer = setTimeout(() => {
        if (expired || cleared) return
        cleared = true
        clearTimeout(idleTimer)
        clearTimeout(maxTimer)
        onSettle()
      }, ms)
    },
  }
}
