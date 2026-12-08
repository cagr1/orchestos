const pending = new Map<string, File[]>()
const listeners = new Set<() => void>()

export function queueComposerFiles(threadId: string, files: File[]): void {
  if (!files.length) return
  pending.set(threadId, [...(pending.get(threadId) ?? []), ...files])
  for (const listener of listeners) listener()
}

export function consumeComposerFiles(threadId: string): File[] {
  const files = pending.get(threadId) ?? []
  pending.delete(threadId)
  return files
}

export function subscribeComposerFiles(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
