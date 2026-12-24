import { useSyncExternalStore } from 'react'
import { localPreviewUrl } from '../../../../preview/local-url'

export type HistoryEntry = {
  url: string
  title: string
  icon: string
  visits: number
  lastAt: number
}
export type BrowserSettings = {
  recentSites: boolean
  onLaunch: 'follow' | 'keep'
  /** Orígenes recientes: se derivan de `history`, nunca se escriben. */
  sites: string[]
  history: HistoryEntry[]
}
export const DEFAULT_BROWSER_SETTINGS: BrowserSettings = {
  recentSites: true,
  onLaunch: 'follow',
  sites: [],
  history: [],
}
const MAX_SITES = 5
const MAX_HISTORY = 100
const MAX_SUGGESTED = 8
const MAX_URL = 2048
const MAX_DATA_ICON = 8192
const cache = new Map<string, { raw: string | null; value: BrowserSettings; memory: boolean }>()
const listeners = new Set<() => void>()
export const browserSettingsKey = (project = '') => `orchestos-browser:${project}`

const storage = () => (typeof localStorage === 'undefined' ? undefined : localStorage)

export function recentOrigin(value: unknown, excluded: string[] = []): string | null {
  if (typeof value !== 'string') return null
  try {
    const url = new URL(value)
    const dashboard = typeof window === 'undefined' ? undefined : window.location?.origin
    if (
      !['http:', 'https:'].includes(url.protocol) ||
      url.username ||
      url.password ||
      excluded.includes(url.origin) ||
      url.origin === dashboard
    )
      return null
    return url.origin
  } catch {
    return null
  }
}

const SECRET_NAME = /token|secret|password|passwd|session|auth|api_?key|signature|credential/i
const SECRET_WORDS = new Set(['code', 'key', 'sig', 'state'])
const secretParam = (name: string) =>
  SECRET_NAME.test(name) ||
  name
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .some((word) => SECRET_WORDS.has(word))

/** La URL que se puede guardar: sin fragmento, y ninguna que lleve credenciales o secretos. */
export function historyUrl(value: unknown, excluded: string[] = []): string | null {
  if (!recentOrigin(value, excluded)) return null
  const url = new URL(value as string)
  url.hash = ''
  if ([...url.searchParams.keys()].some(secretParam) || url.href.length > MAX_URL) return null
  return url.href
}

export function historyIcon(value: unknown): string {
  if (typeof value !== 'string') return ''
  if (value.startsWith('data:image/')) return value.length <= MAX_DATA_ICON ? value : ''
  return /^https?:\/\//i.test(value) && value.length <= MAX_URL && recentOrigin(value) ? value : ''
}

const originsOf = (history: HistoryEntry[]) =>
  [...new Set(history.map((entry) => new URL(entry.url).origin))].slice(0, MAX_SITES)

function storedHistory(parsed: { history?: unknown; sites?: unknown }): HistoryEntry[] {
  const entries: HistoryEntry[] = []
  const seen = new Set<string>()
  const add = (url: unknown, entry: Record<string, unknown>) => {
    const address = historyUrl(url)
    if (!address || seen.has(address)) return
    seen.add(address)
    entries.push({
      url: address,
      title: typeof entry.title === 'string' ? entry.title.slice(0, 200) : '',
      icon: historyIcon(entry.icon),
      visits: Number.isFinite(entry.visits) ? Math.max(1, entry.visits as number) : 1,
      lastAt: Number.isFinite(entry.lastAt) ? (entry.lastAt as number) : 0,
    })
  }
  if (Array.isArray(parsed.history))
    for (const entry of parsed.history) {
      if (entry && typeof entry === 'object') add(entry.url, entry)
    }
  // Lo guardado antes del historial: solo orígenes.
  else if (Array.isArray(parsed.sites))
    for (const site of parsed.sites) if (recentOrigin(site) === site) add(`${site}/`, {})
  return entries.slice(0, MAX_HISTORY)
}

export function readBrowserSettings(project = ''): BrowserSettings {
  const key = browserSettingsKey(project)
  const previous = cache.get(key)
  if (previous?.memory) return previous.value
  let raw: string | null
  try {
    raw = storage()?.getItem(key) ?? null
  } catch {
    return previous?.value ?? DEFAULT_BROWSER_SETTINGS
  }
  if (previous && previous.raw === raw) return previous.value
  let value = DEFAULT_BROWSER_SETTINGS
  try {
    const parsed = JSON.parse(raw ?? '{}')
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const history = storedHistory(parsed)
      value = {
        recentSites: parsed.recentSites !== false,
        onLaunch: parsed.onLaunch === 'keep' ? 'keep' : 'follow',
        sites: originsOf(history),
        history,
      }
    }
  } catch {
    /* Corrupt local data has no authority. */
  }
  cache.set(key, { raw, value, memory: false })
  return value
}

export function writeBrowserSettings(
  project: string,
  partial: Partial<Omit<BrowserSettings, 'sites'>>,
) {
  const key = browserSettingsKey(project)
  const merged = { ...readBrowserSettings(project), ...partial }
  const { sites: _, ...stored } = merged
  const value = { ...stored, sites: originsOf(stored.history) }
  const raw = JSON.stringify(stored)
  let memory = false
  try {
    const target = storage()
    if (!target) throw new Error('no storage')
    target.setItem(key, raw)
  } catch {
    memory = true
  }
  cache.set(key, { raw, value, memory })
  for (const listener of listeners) listener()
}

export function recordRecentSite(
  project: string,
  address: string,
  ok: unknown,
  excluded: string[] = [],
  page: { title?: string; icon?: unknown; visit?: boolean } = {},
) {
  if (ok !== true || !readBrowserSettings().recentSites) return
  const url = historyUrl(address, excluded)
  if (!url) return
  const { history } = readBrowserSettings(project)
  const known = history.find((entry) => entry.url === url)
  const title = page.title?.slice(0, 200) || known?.title || ''
  const icon = historyIcon(page.icon) || known?.icon || ''
  if (page.visit === false) {
    // La página cambió de título o de icono: no es otra visita.
    if (!known || (known.title === title && known.icon === icon)) return
    writeBrowserSettings(project, {
      history: history.map((entry) => (entry === known ? { ...entry, title, icon } : entry)),
    })
    return
  }
  const entry = { url, title, icon, visits: (known?.visits ?? 0) + 1, lastAt: Date.now() }
  writeBrowserSettings(project, {
    history: [entry, ...history.filter((other) => other !== known)].slice(0, MAX_HISTORY),
  })
}

export const clearRecentSites = (project: string) => writeBrowserSettings(project, { history: [] })

export const removeRecentOrigin = (project: string, origin: string) =>
  writeBrowserSettings(project, {
    history: readBrowserSettings(project).history.filter(
      (entry) => new URL(entry.url).origin !== origin,
    ),
  })

export const removeHistoryPage = (project: string, url: string) =>
  writeBrowserSettings(project, {
    history: readBrowserSettings(project).history.filter((entry) => entry.url !== url),
  })

const DAY = 86_400_000
const recencyWeight = (age: number) =>
  age <= DAY ? 100 : age <= 4 * DAY ? 70 : age <= 14 * DAY ? 50 : age <= 31 * DAY ? 30 : 10

/** Las páginas de fuera de esta máquina, por frecuencia y recencia. */
export function suggestedPages(history: HistoryEntry[], now = Date.now()) {
  const score = (entry: HistoryEntry) => entry.visits * recencyWeight(now - entry.lastAt)
  return history
    .filter((entry) => !localPreviewUrl(entry.url))
    .sort((a, b) => score(b) - score(a) || b.lastAt - a.lastAt)
    .slice(0, MAX_SUGGESTED)
}

const onStorage = () => {
  for (const [key, entry] of cache) if (!entry.memory) cache.delete(key)
  for (const listener of listeners) listener()
}

export function subscribeBrowserSettings(listener: () => void) {
  if (listeners.size === 0 && typeof window !== 'undefined')
    window.addEventListener('storage', onStorage)
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0 && typeof window !== 'undefined')
      window.removeEventListener('storage', onStorage)
  }
}

export function useBrowserSettings(project = '') {
  return useSyncExternalStore(
    subscribeBrowserSettings,
    () => readBrowserSettings(project),
    () => DEFAULT_BROWSER_SETTINGS,
  )
}

export function resetBrowserSettingsCache() {
  cache.clear()
}
