import { History, LoaderCircle, Play, Plus, Server, Square, Terminal, X } from 'lucide-react'
import {
  type KeyboardEvent as ReactKeyboardEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react'
import { createPortal } from 'react-dom'
import { getPreviewUrl, savePreviewUrl } from '@/api/projects'
import type { DevServer } from '@/components/layout/DevServersEntry'
import { Button } from '@/components/ui/button'
import { Tooltip } from '@/components/ui/tooltip'
import {
  readBrowserSettings,
  useBrowserSettings,
  writeBrowserSettings,
} from '@/lib/browser-settings'
import { localPreviewUrl } from '../../../../../preview/local-url'
import type { ElementPayload } from '../../../../../preview/picker'
import type { Candidate } from '../../../../dev-server-candidate'
import { useAddToChatGroup } from './AddToChatGroup'
import { AgentLiveView } from './AgentLiveView'
import { type AddToChatTarget, addToChatTarget } from './add-to-chat-target'
import {
  type BrowserPick,
  designFeedbackBlock,
  type FeedbackTarget,
  type PreviewAfterShot,
  type SelectedElement,
  samePage,
  selectionImage,
  siteCount,
} from './design-feedback'
import { PreviewPage, type PreviewPageApi } from './PreviewPage'
import {
  activateTab,
  activeTab,
  closeTab,
  MAX_PREVIEW_TABS,
  navigateTab,
  openTab,
  originTab,
  PREVIEW_TABS_EVENT,
  type PreviewTabs,
  type PreviewTabsEvent,
  readPreviewTabs,
  serverTarget,
  updateTab,
  writePreviewTabs,
} from './preview-tabs'
import { normalizePreviewUrl } from './preview-url'

export { deliverDrawing, drawResult, previewShot } from './PreviewPage'

const originOf = (address: string) => {
  try {
    return new URL(address).origin
  } catch {
    return null
  }
}

type PreviewServer = DevServer & {
  pid?: number
  origin?: 'preview' | 'agent'
  requestedCommand?: string
}

function serverCandidate(candidates: Candidate[], server: PreviewServer | null) {
  if (!server) return undefined
  const command = server.requestedCommand ?? server.command
  const withoutInstall = (value: string) =>
    value.replace(/(^| && )(?:npm|pnpm|yarn|bun) install && /, '$1')
  return (
    candidates.find((candidate) => candidate.command === command) ??
    candidates.find((candidate) => withoutInstall(candidate.command) === withoutInstall(command))
  )
}

const keepTabInView = (tab: HTMLButtonElement | null) =>
  tab?.scrollIntoView?.({ inline: 'nearest', block: 'nearest' })

export function DevPreviewPanel({
  projectId,
  active = true,
  tabsSlot,
  pollIntervalMs = 1_000,
  targets,
  activeTargetId,
  onAddToChat,
  onOpenTerminal,
  onServerLogs,
  onOpenSettings,
  browserPickIds,
  onBrowserPick,
  onBrowserPickMissing,
  onBrowserPageLoad,
  onBrowserTabClosed,
  liveSessionId,
}: {
  projectId: string
  active?: boolean
  /** Hueco de la fila superior para las pestañas; sin él van dentro del panel. */
  tabsSlot?: HTMLElement | null
  pollIntervalMs?: number
  targets: AddToChatTarget[]
  activeTargetId: string | null
  onAddToChat?: (block: string, images: File[], targetId: string) => void
  onOpenTerminal?: () => void
  onServerLogs?: (server: DevServer) => void
  onOpenSettings?: () => void
  browserPickIds?: string[]
  onBrowserPick?: (pick: BrowserPick) => void
  onBrowserPickMissing?: (id: string) => void
  /** The frame loaded this page again: its marks are gone. */
  onBrowserPageLoad?: (url: string, tabId: string) => void
  onBrowserTabClosed?: (tabId: string) => void
  /** Sesión Dev cuyo navegador se muestra mientras trabaja. */
  liveSessionId?: string | null
}) {
  const browserSettings = useBrowserSettings()
  const projectBrowser = useBrowserSettings(projectId)
  const [recentsOpen, setRecentsOpen] = useState(false)
  const recentsToggle = useRef<HTMLButtonElement>(null)
  const recentsMenu = useRef<HTMLDivElement>(null)
  const closeRecents = () => {
    setRecentsOpen(false)
    recentsToggle.current?.focus()
  }
  useEffect(() => {
    if (!recentsOpen) return
    recentsMenu.current?.querySelector<HTMLButtonElement>('[data-recent-site]')?.focus()
    const outside = (event: PointerEvent) => {
      if (
        !recentsMenu.current?.contains(event.target as Node) &&
        !recentsToggle.current?.contains(event.target as Node)
      )
        setRecentsOpen(false)
    }
    document.addEventListener('pointerdown', outside)
    return () => document.removeEventListener('pointerdown', outside)
  }, [recentsOpen])
  const [tabs, setTabs] = useState(() => readPreviewTabs(projectId))
  const tabsRef = useRef(tabs)
  const update = useCallback(
    (change: (state: PreviewTabs) => PreviewTabs) => {
      const next = change(tabsRef.current)
      if (next === tabsRef.current) return
      tabsRef.current = next
      writePreviewTabs(projectId, next)
      setTabs(next)
    },
    [projectId],
  )
  const current = activeTab(tabs)
  const url = current.url
  // A restored tab loads its page the first time it is shown, and keeps it from then on.
  const visited = useRef(new Set<string>())
  visited.current.add(current.id)
  const apis = useRef(new Map<string, PreviewPageApi>())
  const focusNew = useRef<string | null>(null)
  const editVersion = useRef(0)
  const save = useCallback(
    (address: string) => {
      if (localPreviewUrl(address)) void savePreviewUrl(projectId, address).catch(() => {})
    },
    [projectId],
  )
  /** Puts an address in one tab, mounted or not. */
  const go = useCallback(
    (id: string, address: string) => {
      update((state) => navigateTab(state, id, address))
      apis.current.get(id)?.open(address)
    },
    [update],
  )
  const [down, setDown] = useState<string[]>([])
  const [selections, setSelections] = useState<(SelectedElement & { id: string })[]>([])
  const captures = useRef(new Map<string, (dataUrl?: string) => void>())
  const [server, setServer] = useState<PreviewServer | null>(null)
  const [command, setCommand] = useState<string | null>(null)
  const [candidates, setCandidates] = useState<Candidate[]>([])
  const [pending, setPending] = useState<'start' | 'stop' | null>(null)
  const [serverError, setServerError] = useState<string | null>(null)
  const [urlTimedOut, setUrlTimedOut] = useState(false)
  const request = useRef({
    pending: false,
    inFlight: false,
    version: 0,
    command: null as string | null,
    retry: null as (() => void) | null,
  })
  const stoppedServer = useRef<PreviewServer | null>(null)
  const processesPath = `/api/dev-processes?project=${encodeURIComponent(projectId)}`
  const openPageTab = (address: string) => {
    if (tabsRef.current.tabs.length >= MAX_PREVIEW_TABS) window.open(address, '_blank', 'noopener')
    else update((state) => openTab(state, address))
  }
  const closePageTab = (id: string) => {
    visited.current.delete(id)
    setDown((ids) => ids.filter((entry) => entry !== id))
    update((state) => closeTab(state, id))
    onBrowserTabClosed?.(id)
  }
  const addPageTab = () => {
    update((state) => openTab(state))
    focusNew.current = tabsRef.current.active
  }
  useEffect(() => {
    if (typeof window === 'undefined') return
    const receive = (event: Event) => {
      const detail = (event as CustomEvent<PreviewTabsEvent>).detail
      if (detail?.projectId !== projectId) return
      const next = readPreviewTabs(projectId)
      tabsRef.current = next
      setTabs(next)
      if (detail.url === undefined) return
      editVersion.current++
      const page = apis.current.get(detail.tabId)
      if (page?.address() === detail.url) page.serverBack()
      else page?.open(detail.url)
    }
    window.addEventListener(PREVIEW_TABS_EVENT, receive)
    return () => window.removeEventListener(PREVIEW_TABS_EVENT, receive)
  }, [projectId])
  useEffect(() => {
    if (typeof window === 'undefined') return
    const receive = (event: Event) => {
      const detail = (event as CustomEvent).detail
      if (
        detail?.projectId !== projectId ||
        typeof detail.requestId !== 'string' ||
        !Array.isArray(detail.selectors) ||
        !detail.selectors.every(
          (target: FeedbackTarget) =>
            typeof target?.selector === 'string' && typeof target.url === 'string',
        )
      )
        return
      const { requestId, selectors: targets } = detail as {
        requestId: string
        selectors: FeedbackTarget[]
      }
      const reply = (shots: PreviewAfterShot[]) =>
        window.dispatchEvent(
          new CustomEvent('orchestos-preview-after-result', { detail: { requestId, shots } }),
        )
      const state = tabsRef.current
      const pages = [activeTab(state), ...state.tabs]
        .map((tab) => apis.current.get(tab.id))
        .filter((page): page is PreviewPageApi => !!page?.ready())
      if (!active || !pages.length) {
        reply([])
        return
      }
      // A selector from another page would capture the wrong element.
      const owners = targets.map((target) =>
        pages.find((page) => !target.url || samePage(target.url, page.address())),
      )
      const captured = new Map(
        [...new Set(owners)].flatMap((page) =>
          page
            ? [
                [
                  page,
                  page.capture(
                    requestId,
                    targets
                      .filter((_, index) => owners[index] === page)
                      .map(({ selector }) => selector),
                  ),
                ] as const,
              ]
            : [],
        ),
      )
      void Promise.all(
        targets.map(async ({ selector }, index) => {
          const page = owners[index]
          const shots = page && (await captured.get(page))
          return { selector, dataUrl: shots?.get(selector) || null }
        }),
      ).then(reply)
    }
    window.addEventListener('orchestos-preview-after', receive)
    return () => window.removeEventListener('orchestos-preview-after', receive)
  }, [projectId, active])
  const followVersion = useRef(0)
  const lastLive = useRef<PreviewServer | null>(null)
  const waiting = useRef<{ id: string; pid?: number; since: number } | null>(null)
  // A page loaded before its server was up (Update restores it late) has to load again.
  const seenDown = useRef(false)
  // biome-ignore lint/correctness/useExhaustiveDependencies: read once per project.
  useEffect(() => {
    const controller = new AbortController()
    void getPreviewUrl(projectId, controller.signal)
      .then(({ url: stored, foreign }) => {
        if (controller.signal.aborted || editVersion.current) return
        const origin = typeof foreign === 'string' ? originOf(foreign) : null
        if (origin && origin !== originOf(lastLive.current?.url ?? '')) {
          const stale = tabsRef.current.tabs.filter((tab) => originOf(tab.url) === origin)
          if (tabsRef.current.tabs.length === 1) for (const tab of stale) go(tab.id, '')
          else for (const tab of stale) closePageTab(tab.id)
        }
        const next = typeof stored === 'string' ? normalizePreviewUrl(stored) : null
        if (!next || lastLive.current) return
        const target = activeTab(tabsRef.current)
        if (!target.url && !originTab(tabsRef.current, [next])) go(target.id, next)
      })
      .catch(() => {})
    return () => controller.abort()
  }, [projectId])

  /** A server started or came back: its page goes to its own tab, never over another one. */
  const follow = (address: string, previous: PreviewServer | null, requested: boolean) => {
    const state = tabsRef.current
    const match = originTab(state, [previous?.url, address])
    const following = readBrowserSettings(projectId).onLaunch === 'follow'
    if (match) {
      if (!following) return
      if (match.url === address) {
        if (previous || seenDown.current) apis.current.get(match.id)?.serverBack()
      } else if (previous || requested || waiting.current) go(match.id, address)
      // Seen for the first time: the tab keeps the page it was on.
      else return save(address)
      if (requested) update((tabs) => activateTab(tabs, match.id))
    } else {
      const empty = !activeTab(state).url
      if (!empty && !following) return
      const found = serverTarget(state, [address])
      if (!found) return
      update(() => found.state)
      go(found.id, address)
      // An address typed meanwhile stays in front.
      const edited = !empty && editVersion.current !== followVersion.current
      update((tabs) => activateTab(tabs, edited ? state.active : found.id))
    }
    setDown((ids) => (ids.length ? [] : ids))
    save(address)
  }

  // biome-ignore lint/correctness/useExhaustiveDependencies: follow reads refs.
  useEffect(() => {
    if (!active) return
    const controller = new AbortController()
    const { signal } = controller
    let timer: ReturnType<typeof setTimeout>
    let detectedCandidates: Candidate[] = []
    const poll = async () => {
      const version = request.current.version
      try {
        const response = await fetch(processesPath, { signal })
        if (!response.ok) return
        const entries = (await response.json()) as PreviewServer[]
        const next = entries.at(-1) ?? null
        const detected =
          next?.code !== null || !activeTab(tabsRef.current).url
            ? await fetch(`/api/dev-processes/command?project=${encodeURIComponent(projectId)}`, {
                signal,
              })
                .then(async (response) =>
                  response.ok
                    ? ((await response.json()) as {
                        command: string | null
                        candidates?: Candidate[]
                      })
                    : null,
                )
                .catch(() => null)
            : null
        if (signal.aborted || version !== request.current.version || request.current.inFlight)
          return

        if (detected) {
          detectedCandidates = detected.candidates ?? []
          setCandidates(detectedCandidates)
        }
        if (next?.code === null) setCommand(null)
        else if (detected) setCommand(detected.command)

        if (next?.code === null) stoppedServer.current = null
        setServer(next)
        request.current.pending = false
        setPending(null)

        if (!(next?.code === null && next.url)) seenDown.current = true
        if (next?.code === null && next.url) {
          const previous = lastLive.current
          const address = next.url
          const requestedStart = request.current.command !== null
          const retry = request.current.retry
          const keepChooser =
            !activeTab(tabsRef.current).url &&
            !requestedStart &&
            next.origin !== 'agent' &&
            !!serverCandidate(detectedCandidates, next)
          request.current.command = null
          request.current.retry = null
          lastLive.current = next
          if (
            !keepChooser &&
            (requestedStart ||
              previous?.url !== address ||
              previous.pid !== next.pid ||
              waiting.current)
          ) {
            setServerError(null)
            const edited = editVersion.current !== followVersion.current
            if (retry && !edited) retry()
            else follow(address, previous, requestedStart)
          }
        }
        if (next?.code === null && !next.url) {
          if (waiting.current?.id !== next.id || waiting.current?.pid !== next.pid)
            waiting.current = { id: next.id, pid: next.pid, since: Date.now() }
        } else {
          waiting.current = null
          request.current.command = null
          request.current.retry = null
        }
        setUrlTimedOut(!!waiting.current && Date.now() - waiting.current.since >= 90_000)
      } catch {
        // The next poll can recover from a failed read.
      } finally {
        if (!signal.aborted) timer = setTimeout(poll, pollIntervalMs)
      }
    }
    void poll()
    return () => {
      controller.abort()
      clearTimeout(timer)
    }
  }, [active, pollIntervalMs, processesPath, projectId])
  const running = server?.code === null
  const actOnServer = async (
    action: 'start' | 'stop',
    candidate?: Candidate,
    retry?: () => void,
  ) => {
    const state = request.current
    const startCommand = candidate?.command ?? command
    if (state.pending || (action === 'start' && (!startCommand || (!candidate && running)))) return
    if (action === 'stop' && !running) return
    state.pending = true
    state.inFlight = true
    state.version++
    setPending(action)
    setServerError(null)
    if (action === 'start') {
      state.command = startCommand
      state.retry = retry ?? null
      followVersion.current = editVersion.current
      stoppedServer.current = null
    }
    const endpoint =
      action === 'stop'
        ? `/api/dev-processes/${encodeURIComponent(server?.id ?? '')}/stop?project=${encodeURIComponent(projectId)}`
        : processesPath
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        ...(endpoint === processesPath && {
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ command: startCommand, origin: 'preview' }),
        }),
      })
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as { error?: string } | null
        throw new Error(body?.error || `HTTP ${response.status}`)
      }
      if (action === 'stop') {
        const { portFree } = (await response.json()) as { portFree: boolean }
        if (!portFree) setServerError('Port still busy')
        else stoppedServer.current = server
      }
    } catch (error) {
      state.command = null
      state.retry = null
      setServerError(error instanceof Error ? error.message : String(error))
      setPending(null)
      state.pending = false
    } finally {
      state.version++
      state.inFlight = false
    }
  }

  const starting = pending === 'start' || (running && !server.url && !urlTimedOut)
  const unavailableStart =
    down.includes(current.id) &&
    ((!running && !!command) || (starting && request.current.retry !== null))
  const address = running && server.port ? url || null : null
  const port =
    running && server.port && (!address || Number(new URL(address).port) !== server.port)
      ? server.port
      : undefined
  const expectedStop = !!stoppedServer.current && stoppedServer.current.id === server?.id
  const exitError = server?.code != null && server.code !== 0 && !expectedStop
  const status =
    serverError ??
    (pending === 'stop'
      ? 'Stopping'
      : starting
        ? 'Starting'
        : running
          ? urlTimedOut
            ? 'No URL from server'
            : port
              ? `Running · :${port}`
              : 'Running'
          : server
            ? exitError
              ? `Dev server exited (${server.code})`
              : 'Stopped'
            : null)
  const serverCommand = (running ? server.command : command) ?? ''
  const install = serverCommand.match(/^\S+ install && /)?.[0]
  const serverDescription = [status, serverCommand].filter(Boolean).join(' · ')
  const serverLabel = (
    <>
      {status && (
        <span className="shrink-0 whitespace-pre">
          {status}
          {serverCommand && ' · '}
        </span>
      )}
      {serverCommand && (
        <code className="flex min-w-0 whitespace-pre">
          {install && <span className="shrink-0">{install}</span>}
          <span className="truncate">{serverCommand.slice(install?.length ?? 0)}</span>
        </code>
      )}
    </>
  )
  const action = running
    ? 'Stop server'
    : starting || serverCommand
      ? 'Start server'
      : 'Open terminal'
  const ActionIcon =
    pending || (starting && !running)
      ? LoaderCircle
      : running
        ? Square
        : serverCommand
          ? Play
          : Terminal

  const [live, setLive] = useState<{ url: string } | null>(null)

  const addToChat = (chosen?: string) => {
    const destination = addToChatTarget(targets, activeTargetId, chosen)
    if (!destination || !onAddToChat) return
    const images = selections.flatMap(({ dataUrl }, index) =>
      dataUrl ? [selectionImage(dataUrl, index)] : [],
    )
    onAddToChat(designFeedbackBlock(selections), images, destination)
    setSelections([])
  }
  const selectionChat = useAddToChatGroup({
    targets,
    activeTargetId,
    canSend: !!onAddToChat,
    onSend: addToChat,
  })

  const showServerUrl = (address: string) => {
    const found = serverTarget(tabsRef.current, [address], 'active')
    if (!found) return
    update(() => activateTab(found.state, found.id))
    const page = apis.current.get(found.id)
    editVersion.current++
    update((state) => navigateTab(state, found.id, address))
    page?.open(address)
    save(address)
  }

  const rowKeys = (event: ReactKeyboardEvent<HTMLDivElement>, popup: boolean) => {
    if (event.key === 'Escape' && popup) {
      event.preventDefault()
      closeRecents()
      return
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    event.preventDefault()
    const buttons = [
      ...event.currentTarget.querySelectorAll<HTMLButtonElement>(
        '[data-server-row], [data-recent-site]',
      ),
    ]
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement)
    const step = event.key === 'ArrowDown' ? 1 : -1
    const from = index < 0 && step < 0 ? 0 : index
    buttons[(from + step + buttons.length) % buttons.length]?.focus()
  }
  const recentRows = (popup: boolean) =>
    projectBrowser.sites.map((site) => (
      <div key={site} className="flex items-center gap-2 rounded-control hover:bg-app-elevated">
        <button
          type="button"
          role={popup ? 'menuitem' : undefined}
          data-recent-site
          className="flex-1 truncate px-2 py-2 text-left text-xs text-app focus-visible:outline-app-accent"
          onClick={() => {
            apis.current.get(current.id)?.navigate(`${site}/`)
            if (popup) closeRecents()
          }}
        >
          {new URL(site).host}
        </button>
        <Button
          type="button"
          size="icon-compact"
          variant="ghost"
          aria-label={`Remove ${new URL(site).host}`}
          onClick={() => {
            const sites = projectBrowser.sites.filter((entry) => entry !== site)
            writeBrowserSettings(projectId, { sites })
            // The last row takes ◷ with it: focus lands on the address, which always exists.
            if (popup && sites.length > 0) recentsToggle.current?.focus()
            else {
              setRecentsOpen(false)
              apis.current.get(current.id)?.focusAddress()
            }
          }}
        >
          <X aria-hidden />
        </Button>
      </div>
    ))

  const matchedCandidate = serverCandidate(candidates, server)
  const serverRows = () =>
    candidates.map((candidate) => {
      const process = candidate === matchedCandidate ? server : null
      const live = process?.code === null
      const exited = !!process && exitError
      const busy =
        (pending === 'start' && request.current.command === candidate.command) ||
        (live && ((!process.url && !urlTimedOut) || pending === 'stop'))
      const Icon = busy ? LoaderCircle : live ? Square : Play
      const actionLabel = `${live ? 'Stop' : 'Start'} ${candidate.label}`
      return (
        <div
          key={candidate.id}
          className="flex items-center gap-2 rounded-control hover:bg-app-elevated"
        >
          <button
            type="button"
            data-server-row
            className="flex min-w-0 flex-1 items-center gap-2 px-2 py-2 text-left text-xs text-app focus-visible:outline-app-accent"
            onClick={() => {
              if (live && process.url) showServerUrl(process.url)
              else if (exited && process) onServerLogs?.(process)
              else if (!live) void actOnServer('start', candidate)
            }}
          >
            <span className="min-w-0 flex-1 truncate" title={candidate.command}>
              {candidate.label}
            </span>
            {live && process.port ? (
              <span className="flex shrink-0 items-center gap-1 text-app-muted">
                <span aria-hidden className="size-1.5 rounded-full bg-app-success" />:{process.port}
              </span>
            ) : exited && process ? (
              <span className="shrink-0 text-app-error">Exited ({process.code})</span>
            ) : null}
          </button>
          <Button
            type="button"
            size="icon-compact"
            variant="ghost"
            aria-label={actionLabel}
            title={actionLabel}
            disabled={pending !== null}
            onClick={() => void actOnServer(live ? 'stop' : 'start', candidate)}
          >
            <Icon aria-hidden className={busy ? 'motion-safe:animate-spin' : undefined} />
          </Button>
        </div>
      )
    })

  const showRecents = browserSettings.recentSites && projectBrowser.sites.length > 0
  const emptyPage = (
    <div className="flex flex-1 min-h-0 items-center justify-center">
      {(candidates.length > 0 || showRecents) && (
        // biome-ignore lint/a11y/noNoninteractiveElementInteractions: the vertical toolbar moves focus between rows.
        <div
          role="toolbar"
          aria-orientation="vertical"
          aria-label={candidates.length > 0 ? 'Servers and sites' : 'Recent sites'}
          className="max-h-full w-full max-w-sm overflow-y-auto p-3"
          onKeyDown={(event) => rowKeys(event, false)}
        >
          {candidates.length > 0 && (
            <>
              <h2 className="px-2 py-1 text-xs text-app-muted">Servers</h2>
              {serverRows()}
            </>
          )}
          {showRecents && recentRows(false)}
        </div>
      )}
    </div>
  )

  const tray = selections.length > 0 && (
    <div className="relative">
      {selectionChat.menu}
      <div className="max-h-60 overflow-auto rounded-control bg-app-surface border border-app shadow-2xl p-3 space-y-2">
        {selections.map(({ element, feedback, id, dataUrl }, index) => (
          <div key={id} className="flex items-center gap-2">
            {dataUrl && (
              <img src={dataUrl} alt="" className="h-8 max-w-16 rounded-control object-contain" />
            )}
            <span className="min-w-0 flex-1 truncate">{`<${element.tag}> ${element.text.slice(0, 40)}`}</span>
            {siteCount(selections.map((item) => item.element.url)) > 1 && (
              <span className="shrink-0 text-app-muted">{new URL(element.url).host}</span>
            )}
            <input
              aria-label={`Feedback ${index + 1}`}
              placeholder="What to change"
              value={feedback}
              className="min-w-0 flex-1 rounded-control border border-app bg-app-bg px-2 py-1 outline-none focus:border-app-accent"
              onChange={(event) =>
                setSelections((items) =>
                  items.map((item, i) =>
                    i === index ? { ...item, feedback: event.target.value } : item,
                  ),
                )
              }
            />
            <button
              type="button"
              aria-label={`Remove element ${index + 1}`}
              className="p-1 rounded-control text-app-muted hover:text-app hover:bg-app-elevated"
              onClick={() => setSelections((items) => items.filter((_, i) => i !== index))}
            >
              <X size={14} />
            </button>
          </div>
        ))}
        {selectionChat.group}
      </div>
    </div>
  )

  const tabKeys = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
    event.preventDefault()
    const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]')]
    const step = event.key === 'ArrowRight' ? 1 : -1
    const next =
      buttons[
        (buttons.indexOf(event.target as HTMLButtonElement) + step + buttons.length) %
          buttons.length
      ]
    next?.focus()
    next?.click()
  }
  const tabBar = (
    <div className="flex h-10 min-w-0 flex-1 shrink-0 items-center gap-1">
      <div
        role="tablist"
        aria-label="Browser tabs"
        onKeyDown={tabKeys}
        onWheel={(event) => {
          if (Math.abs(event.deltaY) > Math.abs(event.deltaX))
            event.currentTarget.scrollLeft += event.deltaY
        }}
        className="flex min-w-0 items-center gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {tabs.tabs.map((tab) => {
          const selected = tab.id === current.id
          const title = tab.title || (tab.url ? new URL(tab.url).host : 'New tab')
          return (
            <div
              key={tab.id}
              className={`group relative flex h-8 w-48 min-w-20 shrink items-center rounded-lg ${selected ? 'bg-app-elevated text-app' : 'text-app-muted hover:bg-app-elevated/60 hover:text-app'}`}
            >
              <button
                type="button"
                role="tab"
                ref={selected ? keepTabInView : undefined}
                data-preview-tab={tab.id}
                aria-selected={selected}
                tabIndex={selected ? 0 : -1}
                title={tab.url || undefined}
                onMouseDown={(event) => {
                  if (event.button === 1) event.preventDefault()
                }}
                onAuxClick={(event) => {
                  if (event.button === 1) closePageTab(tab.id)
                }}
                onClick={() => update((state) => activateTab(state, tab.id))}
                className="flex min-w-0 flex-1 items-center px-3 py-1.5 pr-8 text-left text-xs whitespace-nowrap"
              >
                <span className="min-w-0 flex-1 truncate">{title}</span>
              </button>
              <button
                type="button"
                aria-label="Close tab"
                onClick={() => closePageTab(tab.id)}
                className="absolute right-1 rounded-control p-1 text-app-muted opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 hover:bg-app-hover hover:text-app focus:opacity-100"
              >
                <X size={12} />
              </button>
            </div>
          )
        })}
      </div>
      <button
        type="button"
        aria-label="New browser tab"
        disabled={tabs.tabs.length >= MAX_PREVIEW_TABS}
        onClick={addPageTab}
        className="shrink-0 rounded-lg p-2 text-app-muted hover:bg-app-hover hover:text-app disabled:opacity-50"
      >
        <Plus size={16} />
      </button>
    </div>
  )
  const marked = [...selections.map(({ id }) => id), ...(browserPickIds ?? [])].join(' ')

  return (
    <section className="@container relative flex flex-1 min-h-0 min-w-0 flex-col">
      {tabsSlot === undefined ? tabBar : active && tabsSlot && createPortal(tabBar, tabsSlot)}
      <div className="grid flex-1 min-h-0 min-w-0 grid-cols-[minmax(0,1fr)] grid-rows-[auto_minmax(0,1fr)]">
        {tabs.tabs
          .filter((tab) => visited.current.has(tab.id))
          .map((tab) => {
            const shown = tab.id === current.id
            const unreachable = down.includes(tab.id)
            return (
              <PreviewPage
                key={tab.id}
                projectId={projectId}
                tab={tab}
                active={shown}
                live={shown ? live : null}
                autoFocus={focusNew.current === tab.id}
                starting={starting}
                canStart={
                  unreachable &&
                  ((!running && !!command) || (!!starting && request.current.retry !== null))
                }
                startDisabled={!!starting || pending !== null}
                empty={emptyPage}
                tray={shown ? tray : null}
                markedIds={marked}
                captures={captures.current}
                browserPickIds={browserPickIds}
                apis={apis.current}
                onNavigate={(address) => {
                  editVersion.current++
                  update((state) => navigateTab(state, tab.id, address))
                  save(address)
                }}
                onLocation={(address, title) =>
                  update((state) => {
                    const known = state.tabs.find((item) => item.id === tab.id)
                    if (!known) return state
                    const name = title ?? (known.url === address ? known.title : undefined)
                    return known.url === address && known.title === (name || undefined)
                      ? state
                      : updateTab(state, tab.id, { url: address, title: name || undefined })
                  })
                }
                onEdit={() => {
                  editVersion.current++
                }}
                onOptions={(patch) => update((state) => updateTab(state, tab.id, patch))}
                onUnreachable={(isDown) =>
                  setDown((ids) =>
                    ids.includes(tab.id) === isDown
                      ? ids
                      : isDown
                        ? [...ids, tab.id]
                        : ids.filter((id) => id !== tab.id),
                  )
                }
                onStart={(retry) => void actOnServer('start', undefined, retry)}
                onOpenTab={openPageTab}
                onSelection={(element: ElementPayload) =>
                  setSelections((items) => [...items, { id: element.id, element, feedback: '' }])
                }
                onShot={(id, dataUrl) =>
                  setSelections((items) =>
                    items.map((item) => (item.id === id ? { ...item, dataUrl } : item)),
                  )
                }
                onBrowserPick={
                  onBrowserPick && ((pick) => onBrowserPick({ ...pick, tabId: tab.id }))
                }
                onBrowserPickMissing={onBrowserPickMissing}
                onBrowserPageLoad={
                  onBrowserPageLoad && ((address) => onBrowserPageLoad(address, tab.id))
                }
                onOpenSettings={onOpenSettings}
                addToChat={onAddToChat}
                targets={targets}
                activeTargetId={activeTargetId}
                canSend={!!onAddToChat}
              />
            )
          })}
        {active && liveSessionId && (
          <div className="pointer-events-none relative col-start-1 row-start-2">
            <AgentLiveView
              key={`${projectId}:${liveSessionId}`}
              projectId={projectId}
              sessionId={liveSessionId}
              onLive={setLive}
            />
          </div>
        )}
      </div>
      <footer className="relative flex h-9 shrink-0 items-center gap-1.5 border-t border-app px-2 text-xs">
        {(!unavailableStart || running) && (
          <Tooltip content={action}>
            <Button
              type="button"
              aria-label={action}
              aria-describedby={serverCommand ? 'dev-preview-server-status' : undefined}
              size="icon-compact"
              variant="ghost"
              className={`shrink-0 ${action === 'Start server' ? 'text-app-accent' : ''}`}
              disabled={pending !== null}
              onClick={() => {
                if (action === 'Open terminal') onOpenTerminal?.()
                else void actOnServer(running ? 'stop' : 'start')
              }}
            >
              <ActionIcon
                aria-hidden
                className={ActionIcon === LoaderCircle ? 'motion-safe:animate-spin' : undefined}
              />
            </Button>
          </Tooltip>
        )}
        {(status || serverCommand) && (
          <span
            id="dev-preview-server-status"
            className={`flex min-w-0 items-center whitespace-nowrap ${
              serverError || urlTimedOut || exitError ? 'text-app-error' : 'text-app-muted'
            }`}
          >
            <Tooltip content={serverDescription}>
              {server && onServerLogs ? (
                <button
                  type="button"
                  aria-label={`Open server terminal: ${serverDescription}`}
                  className="flex h-7 min-w-0 items-center rounded-control text-left hover:underline focus-visible:outline-app-accent"
                  onClick={() => onServerLogs(server)}
                >
                  {serverLabel}
                </button>
              ) : (
                <button
                  type="button"
                  className="flex min-w-0 items-center text-left focus-visible:outline-app-accent"
                >
                  {serverLabel}
                </button>
              )}
            </Tooltip>
          </span>
        )}
        {running &&
          server.url &&
          projectBrowser.onLaunch === 'keep' &&
          originOf(url) !== originOf(server.url) && (
            <Tooltip content="Open server">
              <Button
                type="button"
                variant="ghost"
                size="icon-compact"
                aria-label="Open server"
                onClick={() => showServerUrl(server.url as string)}
              >
                <Server aria-hidden />
              </Button>
            </Tooltip>
          )}
        {url && browserSettings.recentSites && projectBrowser.sites.length > 0 && (
          <div className="relative ml-auto">
            <Tooltip content="Recent sites">
              <Button
                ref={recentsToggle}
                type="button"
                size="icon-compact"
                variant="ghost"
                aria-label="Recent sites"
                aria-haspopup="menu"
                aria-expanded={recentsOpen}
                onClick={() => setRecentsOpen((open) => !open)}
              >
                <History aria-hidden />
              </Button>
            </Tooltip>
            {recentsOpen && (
              <div
                ref={recentsMenu}
                role="menu"
                aria-label="Recent sites"
                className="absolute bottom-full right-0 mb-2 min-w-64 rounded-control border border-app bg-app-surface p-1 shadow-2xl z-50"
                onKeyDown={(event) => rowKeys(event, true)}
              >
                {recentRows(true)}
              </div>
            )}
          </div>
        )}
      </footer>
    </section>
  )
}
