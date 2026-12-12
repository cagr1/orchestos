import { SESSION_TABS_KEY } from './session-tabs'

export const devBrowserKey = (projectId: string) => `orchestos-dev-browser-${projectId}`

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
      if (key?.startsWith('orchestos-dev-browser-') && storage.getItem(key) === '1')
        opened[key.slice('orchestos-dev-browser-'.length)] = true
    }
    const saved = JSON.parse(storage.getItem(SESSION_TABS_KEY) ?? '{}')
    for (const [id, state] of Object.entries(saved ?? {})) {
      const tabs = (state as { tabs?: { type?: string }[] } | null)?.tabs
      if (Array.isArray(tabs) && tabs.some((tab) => tab?.type === 'preview')) opened[id] = true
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
