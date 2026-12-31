import { readEnv } from '../settings-store.ts'

const DEFAULT_OLLAMA_URL = 'http://localhost:11434'

/** Base URL of Ollama: the value saved in Settings, else `OLLAMA_HOST` from the environment. */
export function ollamaUrl(): string {
  const host = (readEnv().OLLAMA_HOST || process.env.OLLAMA_HOST || '').trim().replace(/\/+$/, '')
  if (!host) return DEFAULT_OLLAMA_URL
  if (/^https?:\/\//i.test(host)) return host
  // Same as Ollama's own OLLAMA_HOST: a bare host means its default port.
  return `http://${/:\d+$/.test(host) ? host : `${host}:11434`}`
}
