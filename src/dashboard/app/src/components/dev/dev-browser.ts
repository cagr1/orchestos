import { SESSION_TABS_KEY } from './session-tabs'

export const devBrowserKey = (projectId: string) => `orchestos-dev-browser-${projectId}`
export type DevBrowserLayout = 'split' | 'browser'
export type DevLayout = 'chat' | DevBrowserLayout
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

export function isBrowserTabSelected(open: boolean, focused: boolean, workTabId: string | null) {
  return open && (focused || workTabId === null)
}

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

type InspectorMemory = { projectId: string; open: boolean; restore: boolean | null }

export function browserInspectorTransition(
  previous: InspectorMemory | null,
  projectId: string,
  open: boolean,
  inspectorOpen: boolean,
): { memory: InspectorMemory; inspectorOpen: boolean } {
  if (previous?.projectId === projectId && previous.open === open)
    return { memory: previous, inspectorOpen }
  const restored = previous?.restore ?? inspectorOpen
  return {
    memory: { projectId, open, restore: open ? restored : null },
    inspectorOpen: open ? false : restored,
  }
}
