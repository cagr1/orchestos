export const MAX_RUN_MS = 2 * 60 * 60 * 1000

export type TimeoutKind = 'idle' | 'max'

/** Corta si no hay salida en `idleMs` o si el run supera `maxMs`; `onExpire` se llama una sola vez. */
export function startRunTimers(
  idleMs: number,
  onExpire: (kind: TimeoutKind) => void,
  maxMs: number = MAX_RUN_MS,
): { touch(): void; clear(): void } {
  let expired = false
  let cleared = false
  let idleTimer: ReturnType<typeof setTimeout>

  const expire = (kind: TimeoutKind) => {
    if (expired || cleared) return
    expired = true
    clearTimeout(idleTimer)
    clearTimeout(maxTimer)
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
      if (!expired && !cleared) resetIdle()
    },
    clear() {
      cleared = true
      clearTimeout(idleTimer)
      clearTimeout(maxTimer)
    },
  }
}
