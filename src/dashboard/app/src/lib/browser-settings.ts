import { useSyncExternalStore } from 'react'

export type BrowserSettings = { recentSites: boolean; onLaunch: 'follow' | 'keep'; sites: string[] }
export const DEFAULT_BROWSER_SETTINGS: BrowserSettings = {
  recentSites: true,
  onLaunch: 'follow',
  sites: [],
}
const MAX_SITES = 5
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
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed))
      value = {
        recentSites: parsed.recentSites !== false,
        onLaunch: parsed.onLaunch === 'keep' ? 'keep' : 'follow',
        sites: Array.isArray(parsed.sites)
          ? [
              ...new Set<string>(
                parsed.sites.filter((site: unknown) => recentOrigin(site) === site),
              ),
            ].slice(0, MAX_SITES)
          : [],
      }
  } catch {
    /* Corrupt local data has no authority. */
  }
  cache.set(key, { raw, value, memory: false })
  return value
}

export function writeBrowserSettings(project: string, partial: Partial<BrowserSettings>) {
  const key = browserSettingsKey(project)
  const value = { ...readBrowserSettings(project), ...partial }
  const raw = JSON.stringify(value)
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
) {
  if (ok !== true || !readBrowserSettings().recentSites) return
  const origin = recentOrigin(address, excluded)
  if (!origin) return
  const { sites } = readBrowserSettings(project)
  if (sites[0] === origin) return
  writeBrowserSettings(project, {
    sites: [origin, ...sites.filter((site) => site !== origin)].slice(0, MAX_SITES),
  })
}

export const clearRecentSites = (project: string) => writeBrowserSettings(project, { sites: [] })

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
