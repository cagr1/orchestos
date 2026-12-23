export type DictationStatus = {
  ready: boolean
  missing: ('engine' | 'model')[]
  canInstall: boolean
  requirement: string | null
  install: { state: 'idle' | 'running' | 'done' | 'failed'; message?: string }
}

export class DictationError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message)
  }
}

async function json<T>(response: Response): Promise<T> {
  const body = await response.json().catch(() => null)
  if (!response.ok) throw new DictationError(body?.error ?? 'Dictation failed', response.status)
  return body as T
}

export async function getDictationStatus(signal?: AbortSignal) {
  return json<DictationStatus>(await fetch('/api/dictation', { signal }))
}

export async function installDictation(signal?: AbortSignal) {
  return json<DictationStatus['install']>(
    await fetch('/api/dictation/install', { method: 'POST', signal }),
  )
}

export async function transcribeDictation(wav: Blob, language: string, signal?: AbortSignal) {
  return json<{ text: string }>(
    await fetch(`/api/dictation?lang=${encodeURIComponent(language)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'audio/wav' },
      body: wav,
      signal,
    }),
  )
}
