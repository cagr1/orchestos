import { SESSION_TABS_KEY } from './session-tabs'

export const devBrowserKey = (projectId: string) => `orchestos-dev-browser-${projectId}`
export type DevBrowserLayout = 'split' | 'browser'
export type DevLayout = 'chat' | DevBrowserLayout
export type DevTool = 'browser' | 'terminal' | 'files'
/** Archivos, Diff e Historial comparten panel; en la barra son herramientas como las demás. */
export type InspectorSection = 'files' | 'diff' | 'history'
export type DevToolItem = DevTool | InspectorSection
export const isInspectorSection = (item: DevToolItem): item is InspectorSection =>
  item === 'files' || item === 'diff' || item === 'history'
export const devToolSelectionsKey = 'orchestos-dev-tool-selections'

export function readDevToolSelections(): Record<string, DevTool> {
  try {
    const saved = JSON.parse(localStorage.getItem(devToolSelectionsKey) ?? '{}')
    return Object.fromEntries(
      Object.entries(saved ?? {}).filter(
        ([, tool]) => tool === 'browser' || tool === 'terminal' || tool === 'files',
      ),
    ) as Record<string, DevTool>
  } catch {
    return {}
  }
}

export type BrowserComposerPlacement = 'bottom' | 'top' | 'reserved'
export const devBrowserLayoutKey = (projectId: string) => `orchestos-dev-layout-${projectId}`

export function browserComposerPlacement(
  selection: { y: number; height: number } | undefined,
  frameHeight: number,
  composerHeight: number,
): BrowserComposerPlacement {
  if (!selection || selection.y + selection.height <= frameHeight - composerHeight - 16)
    return 'bottom'
  return selection.y >= composerHeight + 16 ? 'top' : 'reserved'
}

export function readDevBrowserLayouts(
  storage: Pick<Storage, 'length' | 'key' | 'getItem'> = localStorage,
): Record<string, DevBrowserLayout> {
  const layouts: Record<string, DevBrowserLayout> = {}
  try {
    for (let index = 0; index < storage.length; index++) {
      const key = storage.key(index)
      if (!key?.startsWith('orchestos-dev-layout-')) continue
      const value = storage.getItem(key)
      if (value === 'split' || value === 'browser')
        layouts[key.slice('orchestos-dev-layout-'.length)] = value
    }
  } catch {
    /* Storage may be disabled. */
  }
  return layouts
}

export const devWorkTabId = (id: string) => `dev-work-tab-${encodeURIComponent(id)}`

export function readDevBrowserState(
  storage: Pick<Storage, 'length' | 'key' | 'getItem'> = localStorage,
): Record<string, boolean> {
  const opened: Record<string, boolean> = {}
  try {
    for (let index = 0; index < storage.length; index++) {
      const key = storage.key(index)
      if (!key?.startsWith('orchestos-dev-browser-')) continue
      const value = storage.getItem(key)
      if (value === '1' || value === '0')
        opened[key.slice('orchestos-dev-browser-'.length)] = value === '1'
    }
    const saved = JSON.parse(storage.getItem(SESSION_TABS_KEY) ?? '{}')
    for (const [id, state] of Object.entries(saved ?? {})) {
      const tabs = (state as { tabs?: { type?: string }[] } | null)?.tabs
      if (
        storage.getItem(devBrowserKey(id)) === null &&
        Array.isArray(tabs) &&
        tabs.some((tab) => tab?.type === 'preview')
      )
        opened[id] = true
    }
  } catch {
    /* Storage may be unavailable or contain old malformed data. */
  }
  return opened
}
