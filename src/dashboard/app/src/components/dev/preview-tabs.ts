import { msg } from '../../i18n'
import {
  normalizePreviewUrl,
  previewOptionsKey,
  previewUrlKey,
  previewViewports,
  previewZoomSteps,
  readPreviewOptions,
} from './preview-url'

/** One per proxy the project may keep open for its pages. */
export const MAX_PREVIEW_TABS = 8

export type PreviewTab = { id: string; url: string; title?: string; zoom: number; viewport: string }
export type PreviewTabs = { tabs: PreviewTab[]; active: string }

export const previewTabsKey = (projectId: string) => `orchestos-preview-tabs:${projectId}`
export const PREVIEW_TABS_EVENT = 'orchestos-preview-tabs'
/** `url` is set when the tab has to load it, not only to come to the front. */
export type PreviewTabsEvent = { projectId: string; tabId: string; url?: string }

function newTab(url = ''): PreviewTab {
  return { id: Math.random().toString(36).slice(2, 10), url, zoom: 100, viewport: msg('Default') }
}

const originOf = (address: string) => {
  try {
    return new URL(address).origin
  } catch {
    return null
  }
}

function parse(raw: string | null): PreviewTabs | null {
  try {
    const saved = JSON.parse(raw ?? 'null')
    const tabs: PreviewTab[] = []
    for (const entry of Array.isArray(saved?.tabs) ? saved.tabs : []) {
      if (typeof entry?.id !== 'string' || !entry.id || tabs.some((tab) => tab.id === entry.id))
        continue
      tabs.push({
        id: entry.id,
        url: (typeof entry.url === 'string' && normalizePreviewUrl(entry.url)) || '',
        ...(typeof entry.title === 'string' && entry.title && { title: entry.title }),
        zoom: previewZoomSteps.some((step) => step === entry.zoom) ? entry.zoom : 100,
        viewport: previewViewports.some((preset) => preset.name === entry.viewport)
          ? entry.viewport
          : msg('Default'),
      })
      if (tabs.length === MAX_PREVIEW_TABS) break
    }
    const first = tabs[0]
    if (!first) return null
    return { tabs, active: tabs.some((tab) => tab.id === saved.active) ? saved.active : first.id }
  } catch {
    return null
  }
}

export function writePreviewTabs(projectId: string, state: PreviewTabs): void {
  localStorage.setItem(previewTabsKey(projectId), JSON.stringify(state))
}

/** Never empty. Without a list, the single page saved before tabs existed becomes the first one. */
export function readPreviewTabs(projectId: string): PreviewTabs {
  const raw = localStorage.getItem(previewTabsKey(projectId))
  const saved = parse(raw)
  if (saved) return saved
  const tab =
    raw === null
      ? {
          ...newTab(
            normalizePreviewUrl(localStorage.getItem(previewUrlKey(projectId)) ?? '') ?? '',
          ),
          ...readPreviewOptions(projectId),
        }
      : newTab()
  const state = { tabs: [tab], active: tab.id }
  writePreviewTabs(projectId, state)
  localStorage.removeItem(previewUrlKey(projectId))
  localStorage.removeItem(previewOptionsKey(projectId))
  return state
}

export const activeTab = (state: PreviewTabs): PreviewTab =>
  state.tabs.find((tab) => tab.id === state.active) ?? (state.tabs[0] as PreviewTab)

/** To the right of the active one, and active. Unchanged at the limit. */
export function openTab(state: PreviewTabs, url = ''): PreviewTabs {
  if (state.tabs.length >= MAX_PREVIEW_TABS) return state
  const tab = newTab(url)
  const at = state.tabs.findIndex((item) => item.id === state.active) + 1
  return { tabs: [...state.tabs.slice(0, at), tab, ...state.tabs.slice(at)], active: tab.id }
}

export function closeTab(state: PreviewTabs, id: string): PreviewTabs {
  const index = state.tabs.findIndex((tab) => tab.id === id)
  if (index < 0) return state
  const tabs = state.tabs.filter((tab) => tab.id !== id)
  if (!tabs.length) {
    const empty = newTab()
    return { tabs: [empty], active: empty.id }
  }
  const neighbor = tabs[Math.min(index, tabs.length - 1)] as PreviewTab
  return { tabs, active: state.active === id ? neighbor.id : state.active }
}

export function activateTab(state: PreviewTabs, id: string): PreviewTabs {
  return state.tabs.some((tab) => tab.id === id) ? { ...state, active: id } : state
}

export function updateTab(
  state: PreviewTabs,
  id: string,
  patch: Partial<Omit<PreviewTab, 'id'>>,
): PreviewTabs {
  return {
    ...state,
    tabs: state.tabs.map((tab) => (tab.id === id ? { ...tab, ...patch } : tab)),
  }
}

export function navigateTab(state: PreviewTabs, id: string, url: string): PreviewTabs {
  const tab = state.tabs.find((item) => item.id === id)
  return !tab || tab.url === url ? state : updateTab(state, id, { url, title: undefined })
}

/** The tab showing one of these origins, the active one first. */
export function originTab(
  state: PreviewTabs,
  urls: (string | undefined)[],
): PreviewTab | undefined {
  const origins = urls.map((url) => url && originOf(url)).filter(Boolean)
  return [activeTab(state), ...state.tabs].find((tab) => origins.includes(originOf(tab.url)))
}

/**
 * Where a server's page goes without taking another page's tab: its own, the empty active one, a
 * new one, any empty one. At the limit with none of those, `full` decides.
 */
export function serverTarget(
  state: PreviewTabs,
  urls: (string | undefined)[],
  full: 'skip' | 'active' = 'skip',
): { state: PreviewTabs; id: string } | null {
  const current = activeTab(state)
  const own = originTab(state, urls) ?? (current.url ? undefined : current)
  if (own) return { state, id: own.id }
  if (state.tabs.length < MAX_PREVIEW_TABS) {
    const next = openTab(state)
    return { state: next, id: next.active }
  }
  const empty = state.tabs.find((tab) => !tab.url)
  if (empty) return { state, id: empty.id }
  return full === 'active' ? { state, id: current.id } : null
}

/** For callers outside the Browser: a mounted panel follows the event, a later one reads storage. */
export function announcePreviewTab(detail: PreviewTabsEvent): void {
  if (detail.url === undefined)
    writePreviewTabs(detail.projectId, activateTab(readPreviewTabs(detail.projectId), detail.tabId))
  window.dispatchEvent(new CustomEvent(PREVIEW_TABS_EVENT, { detail }))
}

export function showServerTab(projectId: string, url: string): void {
  const found = serverTarget(readPreviewTabs(projectId), [url], 'active')
  if (!found) return
  writePreviewTabs(projectId, navigateTab(activateTab(found.state, found.id), found.id, url))
  announcePreviewTab({ projectId, tabId: found.id, url })
}
