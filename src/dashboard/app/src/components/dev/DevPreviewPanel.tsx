import {
  ArrowLeft,
  ArrowRight,
  Check,
  Copy,
  ExternalLink,
  History,
  LoaderCircle,
  MoreHorizontal,
  MousePointerClick,
  Pencil,
  Play,
  RotateCw,
  Server,
  Square,
  Terminal,
  X,
} from 'lucide-react'
import {
  type KeyboardEvent as ReactKeyboardEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react'
import { capturePreview, getPreviewUrl, savePreviewUrl } from '@/api/projects'
import type { DevServer } from '@/components/layout/DevServersEntry'
import { Button } from '@/components/ui/button'
import { Tooltip } from '@/components/ui/tooltip'
import {
  readBrowserSettings,
  recordRecentSite,
  useBrowserSettings,
  writeBrowserSettings,
} from '@/lib/browser-settings'
import {
  type DrawColor,
  type DrawResult,
  type DrawTool,
  drawColors,
  drawTools,
} from '../../../../../preview/draw'
import { localPreviewUrl } from '../../../../../preview/local-url'
import type { ElementPayload } from '../../../../../preview/picker'
import type { Candidate } from '../../../../dev-server-candidate'
import { useAddToChatGroup } from './AddToChatGroup'
import { AgentLiveView } from './AgentLiveView'
import { type AddToChatTarget, addToChatTarget } from './add-to-chat-target'
import { DrawToolbar } from './DrawToolbar'
import {
  type BrowserPick,
  designFeedbackBlock,
  drawingBlock,
  type PreviewAfterShot,
  type SelectedElement,
  selectionImage,
} from './design-feedback'
import {
  normalizePreviewUrl,
  previewLocation,
  previewOptionsKey,
  previewPickAllowed,
  previewRetarget,
  previewUrlKey,
  previewViewports,
  readPreviewOptions,
  stepPreviewZoom,
} from './preview-url'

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

export function previewShot(
  event: MessageEvent,
  origin: string,
  source: Window | null,
  type = 'orchestos:pick-shot',
) {
  const data = event.data
  if (
    event.origin !== origin ||
    !source ||
    event.source !== source ||
    data?.type !== type ||
    typeof (type === 'orchestos:pick-shot' ? data.id : data.requestId) !== 'string' ||
    typeof data.dataUrl !== 'string' ||
    !data.dataUrl.startsWith('data:image/png;base64,') ||
    data.dataUrl.length > 4 * 1024 * 1024
  )
    return null
  return {
    id: (type === 'orchestos:pick-shot' ? data.id : data.requestId) as string,
    dataUrl: data.dataUrl as string,
  }
}

/** The page is not trusted: only a result of this exact shape is used. */
export function drawResult(data: unknown): DrawResult | null {
  const result = data as DrawResult | null | undefined
  const snapshot = result?.snapshot
  if (
    typeof result?.requestId !== 'string' ||
    typeof result.url !== 'string' ||
    !URL.canParse(result.url) ||
    !snapshot ||
    typeof snapshot.html !== 'string' ||
    ![
      snapshot.width,
      snapshot.height,
      snapshot.scale,
      snapshot.scroll?.x,
      snapshot.scroll?.y,
    ].every(Number.isFinite) ||
    !Array.isArray(result.marks) ||
    !result.marks.every(
      (mark) =>
        drawTools.includes(mark?.tool) &&
        (mark.tool as DrawTool) !== 'eraser' &&
        drawColors.includes(mark.color) &&
        (mark.text === undefined || typeof mark.text === 'string') &&
        Array.isArray(mark.elements) &&
        mark.elements.every(
          (element) => typeof element?.selector === 'string' && typeof element.html === 'string',
        ),
    )
  )
    return null
  return result
}

/** The block goes out even when the image cannot be painted. */
export async function deliverDrawing(
  result: DrawResult,
  realUrl: string,
  feedback: string,
  capture: (page: { url: string } & DrawResult['snapshot']) => Promise<Blob>,
): Promise<{ block: string; images: File[] }> {
  const images = await capture({ url: result.url, ...result.snapshot }).then(
    (blob) => [new File([blob], 'drawing.png', { type: 'image/png' })],
    () => [],
  )
  const address = new URL(result.url)
  const real = new URL(realUrl)
  address.protocol = real.protocol
  address.host = real.host
  address.port = real.port
  return {
    block: drawingBlock({
      url: address.href,
      snapshot: result.snapshot,
      marks: result.marks,
      feedback,
      image: images.length > 0,
    }),
    images,
  }
}

export function DevPreviewPanel({
  projectId,
  active = true,
  pollIntervalMs = 1_000,
  targets,
  activeTargetId,
  onAddToChat,
  onOpenTerminal,
  onServerLogs,
  onOpenSettings,
  browserPickId,
  onBrowserPick,
  onBrowserPickMissing,
  liveSessionId,
}: {
  projectId: string
  active?: boolean
  pollIntervalMs?: number
  targets: AddToChatTarget[]
  activeTargetId: string | null
  onAddToChat?: (block: string, images: File[], targetId: string) => void
  onOpenTerminal?: () => void
  onServerLogs?: (server: DevServer) => void
  onOpenSettings?: () => void
  browserPickId?: string
  onBrowserPick?: (pick: BrowserPick) => void
  onBrowserPickMissing?: (id: string) => void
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
  const [url, setUrl] = useState(() =>
    normalizePreviewUrl(localStorage.getItem(previewUrlKey(projectId)) ?? ''),
  )
  const [input, setInput] = useState(url ?? '')
  const addressInput = useRef<HTMLInputElement>(null)
  const [options, setOptions] = useState(() => readPreviewOptions(projectId))
  const [optionsOpen, setOptionsOpen] = useState(false)
  const optionsMenu = useRef<HTMLDivElement>(null)
  const optionsToggle = useRef<HTMLButtonElement>(null)
  const viewport = previewViewports.find((preset) => preset.name === options.viewport)
  const currentAddress = useRef(url ?? '')
  // Redirect chains are short; a page bouncing the panel around is not followed past this.
  const retargetHops = useRef(0)
  useEffect(() => {
    setOptions(readPreviewOptions(projectId))
    setOptionsOpen(false)
  }, [projectId])
  const changeOptions = (next: typeof options) => {
    setOptions(next)
    localStorage.setItem(previewOptionsKey(projectId), JSON.stringify(next))
  }
  useEffect(() => {
    if (!optionsOpen) return
    const outside = (event: PointerEvent) => {
      if (
        !optionsMenu.current?.contains(event.target as Node) &&
        !optionsToggle.current?.contains(event.target as Node)
      )
        setOptionsOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOptionsOpen(false)
    }
    const onBlur = () => setOptionsOpen(false)
    document.addEventListener('pointerdown', outside)
    document.addEventListener('keydown', onKeyDown)
    window.addEventListener('blur', onBlur)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('blur', onBlur)
    }
  }, [optionsOpen])
  const [invalid, setInvalid] = useState(false)
  const [revision, setRevision] = useState(0)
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
  const [proxy, setProxy] = useState<{ target: string; url: string } | null>(null)
  // The page loads without the proxy only when there is none: both copies would enter its history.
  const [direct, setDirect] = useState<string | null>(null)
  const proxySites = useRef(new Map<string, string>())
  const reportedOrigin = useRef<string | null>(null)
  const [unreachable, setUnreachable] = useState<{ target: string; address: string } | null>(null)
  const [proxyRetry, setProxyRetry] = useState(0)
  const redirected = useRef<string | null>(null)
  const editVersion = useRef(0)
  const navigate = useCallback(
    (next: string) => {
      setUrl(next)
      setInput(next)
      currentAddress.current = next
      editVersion.current++
      localStorage.setItem(previewUrlKey(projectId), next)
      void savePreviewUrl(projectId, next).catch(() => {})
    },
    [projectId],
  )
  const [selecting, setSelecting] = useState(false)
  const selectingRef = useRef(false)
  const [selections, setSelections] = useState<(SelectedElement & { id: string })[]>([])
  const captures = useRef(new Map<string, (dataUrl?: string) => void>())
  const pickCallbacks = useRef({ onBrowserPick, onBrowserPickMissing })
  pickCallbacks.current = { onBrowserPick, onBrowserPickMissing }
  const [drawing, setDrawing] = useState(false)
  const [drawTool, setDrawTool] = useState<DrawTool>('pen')
  const [drawColor, setDrawColor] = useState<DrawColor>(drawColors[0])
  const [drawn, setDrawn] = useState({ count: 0, canUndo: false })
  const [note, setNote] = useState('')
  const [sendingDrawing, setSendingDrawing] = useState(false)
  const [drawError, setDrawError] = useState<string | null>(null)
  const drawRequest = useRef<{ id: string; resolve: (result: DrawResult | null) => void } | null>(
    null,
  )
  const iframe = useRef<HTMLIFrameElement>(null)
  const afterLoads = useRef(new Set<() => void>())
  const proxyUrl = proxy?.target === url ? proxy.url : null
  const unavailable = unreachable?.target === url ? unreachable : null
  const frameUrl = proxyUrl ?? (url && direct === url && localPreviewUrl(url) ? url : null)
  const arrivedUrl = useRef<string | null>(null)
  const replaceEntry = useRef(false)
  // The page reloads itself, so it keeps its address and history; without a listener the frame is remounted.
  const reload = useCallback(() => {
    const origin = proxyUrl && new URL(proxyUrl).origin
    if (origin && reportedOrigin.current === origin)
      iframe.current?.contentWindow?.postMessage({ type: 'orchestos:nav', step: 0 }, origin)
    else setRevision((value) => value + 1)
  }, [proxyUrl])
  // Not a src prop: every src change adds a history entry, even an empty one or the page Back just reached.
  // biome-ignore lint/correctness/useExhaustiveDependencies: a remounted frame loads its page again.
  useEffect(() => {
    if (!frameUrl || !iframe.current) return
    const replace = replaceEntry.current
    replaceEntry.current = false
    if (arrivedUrl.current === frameUrl) arrivedUrl.current = null
    else if (replace) iframe.current.contentWindow?.location.replace(frameUrl)
    else iframe.current.src = frameUrl
  }, [frameUrl, revision, unavailable])
  const retryPreview = () => {
    if (!unavailable) return
    setUnreachable(null)
    if (unavailable.address !== url) navigate(unavailable.address)
    else if (!proxyUrl) setProxyRetry((value) => value + 1)
  }
  useEffect(() => {
    currentAddress.current = url ?? ''
  }, [url])
  useEffect(() => {
    if (proxyUrl)
      iframe.current?.contentWindow?.postMessage(
        { type: 'orchestos:zoom', factor: options.zoom / 100 },
        new URL(proxyUrl).origin,
      )
  }, [options.zoom, proxyUrl])
  useEffect(() => {
    if (typeof window === 'undefined') return
    const cleanups = new Set<() => void>()
    const receive = (event: Event) => {
      const detail = (event as CustomEvent).detail
      if (
        detail?.projectId !== projectId ||
        typeof detail.requestId !== 'string' ||
        !Array.isArray(detail.selectors) ||
        !detail.selectors.every((selector: unknown) => typeof selector === 'string')
      )
        return
      const { requestId, selectors } = detail as { requestId: string; selectors: string[] }
      const reply = (shots: PreviewAfterShot[]) =>
        window.dispatchEvent(
          new CustomEvent('orchestos-preview-after-result', { detail: { requestId, shots } }),
        )
      if (!active || !proxyUrl) {
        reply([])
        return
      }
      const origin = new URL(proxyUrl).origin
      const shots = new Map<string, string | null>()
      let delay: ReturnType<typeof setTimeout> | undefined
      let sent = false
      const finish = () => {
        clearTimeout(timeout)
        clearTimeout(delay)
        afterLoads.current.delete(loaded)
        window.removeEventListener('message', shot)
        cleanups.delete(finish)
        reply(selectors.map((selector) => ({ selector, dataUrl: shots.get(selector) ?? null })))
      }
      const shot = (event: MessageEvent) => {
        if (
          !sent ||
          event.origin !== origin ||
          event.source !== iframe.current?.contentWindow ||
          event.data?.type !== 'orchestos:capture-shot' ||
          event.data.requestId !== requestId ||
          !selectors.includes(event.data.selector)
        )
          return
        const valid = previewShot(
          event,
          origin,
          iframe.current?.contentWindow ?? null,
          'orchestos:capture-shot',
        )
        if (!valid && event.data.dataUrl !== null) return
        shots.set(event.data.selector, valid?.dataUrl ?? null)
        if (selectors.every((selector) => shots.has(selector))) finish()
      }
      const loaded = () => {
        afterLoads.current.delete(loaded)
        delay = setTimeout(() => {
          sent = true
          iframe.current?.contentWindow?.postMessage(
            { type: 'orchestos:capture', requestId, selectors },
            origin,
          )
        }, 600)
      }
      const timeout = setTimeout(finish, 10_000)
      cleanups.add(finish)
      afterLoads.current.add(loaded)
      window.addEventListener('message', shot)
      reload()
    }
    window.addEventListener('orchestos-preview-after', receive)
    return () => {
      window.removeEventListener('orchestos-preview-after', receive)
      for (const finish of cleanups) finish()
    }
  }, [projectId, active, proxyUrl, reload])
  // The page keeps a tint only on what is still in the tray.
  useEffect(() => {
    if (proxyUrl)
      iframe.current?.contentWindow?.postMessage(
        {
          type: 'orchestos:picker-selected',
          ids: [...selections.map(({ id }) => id), ...(browserPickId ? [browserPickId] : [])],
        },
        new URL(proxyUrl).origin,
      )
  }, [selections, proxyUrl, browserPickId])
  const postDraw = (message: Record<string, unknown>) => {
    if (proxyUrl) iframe.current?.contentWindow?.postMessage(message, new URL(proxyUrl).origin)
  }
  const drawMode = (on: boolean, tool = drawTool, color = drawColor) => {
    setDrawing(on)
    setDrawTool(tool)
    setDrawColor(color)
    setDrawError(null)
    if (on) {
      selectingRef.current = false
      setSelecting(false)
    }
    postDraw({ type: 'orchestos:draw', on, tool, color })
    // Esc and undo belong to the page while drawing.
    if (on) iframe.current?.focus()
  }
  const resetDrawing = useCallback(() => {
    setDrawing(false)
    setDrawn({ count: 0, canUndo: false })
    setNote('')
    setDrawError(null)
    drawRequest.current?.resolve(null)
  }, [])
  const pickerMode = useCallback(
    (on: boolean) => {
      selectingRef.current = on
      setSelecting(on)
      // The page leaves drawing on its own when selection starts.
      if (on) setDrawing(false)
      if (proxyUrl)
        iframe.current?.contentWindow?.postMessage(
          { type: 'orchestos:picker', on },
          new URL(proxyUrl).origin,
        )
      // The arrows and Esc belong to the page while selecting.
      if (on) iframe.current?.focus()
    },
    [proxyUrl],
  )
  // biome-ignore lint/correctness/useExhaustiveDependencies: Retry reopens a failed proxy for the same URL.
  useEffect(() => {
    selectingRef.current = false
    setSelecting(false)
    resetDrawing()
    // The proxy for a redirect target was opened by the request that discovered it.
    if (url && redirected.current === url) {
      redirected.current = null
      return
    }
    setProxy(null)
    setDirect(null)
    setUnreachable(null)
    if (!url) return
    const controller = new AbortController()
    void fetch(
      `/api/projects/${encodeURIComponent(projectId)}/preview-proxy?target=${encodeURIComponent(url)}`,
      { signal: controller.signal },
    )
      .then(async (response) => {
        if (!response.ok) {
          if (
            !controller.signal.aborted &&
            response.status === 502 &&
            response.headers.get('x-orchestos-preview-unavailable') === '1'
          )
            setUnreachable({ target: url, address: url })
          else if (!controller.signal.aborted) setDirect(url)
          return
        }
        const result = (await response.json()) as { url: string; target?: string }
        if (!controller.signal.aborted) {
          const address = result.target ?? url
          const target = new URL(address)
          const proxied = new URL(result.url)
          proxied.pathname = target.pathname
          proxied.search = target.search
          proxied.hash = target.hash
          if (address !== url) {
            redirected.current = address
            setUrl(address)
            setInput(address)
            localStorage.setItem(previewUrlKey(projectId), address)
          }
          proxySites.current.set(proxied.origin, target.origin)
          setProxy({ target: address, url: proxied.href })
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) setDirect(url)
      })
    return () => controller.abort()
  }, [url, projectId, proxyRetry, resetDrawing])
  useEffect(() => {
    if (!proxyUrl || !url) return
    const origin = new URL(proxyUrl).origin
    const receive = (event: MessageEvent) => {
      if (event.source !== iframe.current?.contentWindow) return
      if (event.origin !== origin) {
        // Back or Forward reached another site; a page still leaving reports before the new one does.
        const site = proxySites.current.get(event.origin)
        if (!site || reportedOrigin.current !== origin) return
        const address = previewLocation(event, event.origin, site, iframe.current?.contentWindow)
        if (!address) return
        redirected.current = address
        arrivedUrl.current = event.data.href
        reportedOrigin.current = event.origin
        setProxy({ target: address, url: event.data.href })
        navigate(address)
        if (event.data.unavailable === true) setUnreachable({ target: address, address })
        return
      }
      const retarget = previewRetarget(
        event,
        proxyUrl,
        currentAddress.current,
        iframe.current?.contentWindow ?? null,
      )
      if (retarget) {
        if (retargetHops.current >= 5) return
        retargetHops.current++
        // The redirecting page would send Back forward again.
        replaceEntry.current = true
        navigate(retarget)
        return
      }
      const location = previewLocation(event, proxyUrl, url, iframe.current?.contentWindow ?? null)
      if (location) {
        reportedOrigin.current = origin
        currentAddress.current = location
        if (document.activeElement !== addressInput.current) setInput(location)
        if (event.data.unavailable === true) {
          setUnreachable({ target: url, address: location })
          pickerMode(false)
        } else recordRecentSite(projectId, location, event.data.ok, [origin])
        return
      }
      const shot = previewShot(event, origin, iframe.current?.contentWindow ?? null)
      if (shot) {
        captures.current.get(shot.id)?.(shot.dataUrl)
        setSelections((items) =>
          items.map((item) => (item.id === shot.id ? { ...item, dataUrl: shot.dataUrl } : item)),
        )
        return
      }
      if (event.data?.type === 'orchestos:pick-missing' && typeof event.data.id === 'string') {
        pickCallbacks.current.onBrowserPickMissing?.(event.data.id)
        return
      }
      if (event.data?.type === 'orchestos:picker-off') {
        selectingRef.current = false
        setSelecting(false)
      }
      if (event.data?.type === 'orchestos:draw-state') {
        const { count, canUndo } = event.data
        if (Number.isInteger(count) && count >= 0 && typeof canUndo === 'boolean')
          setDrawn({ count, canUndo })
        return
      }
      if (event.data?.type === 'orchestos:draw-off') {
        setDrawing(false)
        return
      }
      if (event.data?.type === 'orchestos:draw-result') {
        const result = drawResult(event.data)
        if (result && result.requestId === drawRequest.current?.id)
          drawRequest.current.resolve(result)
        return
      }
      if (!previewPickAllowed(event, selectingRef.current)) return
      const element = event.data.element as ElementPayload
      if (
        !element ||
        typeof element.id !== 'string' ||
        typeof element.url !== 'string' ||
        typeof element.tag !== 'string' ||
        typeof element.selector !== 'string' ||
        typeof element.text !== 'string' ||
        typeof element.html !== 'string' ||
        !element.styles ||
        typeof element.styles !== 'object'
      )
        return
      try {
        const pickedUrl = new URL(element.url)
        const real = new URL(url)
        pickedUrl.protocol = real.protocol
        pickedUrl.host = real.host
        pickedUrl.port = real.port
        const picked = { ...element, url: pickedUrl.href }
        const receivePick = pickCallbacks.current.onBrowserPick
        if (receivePick) {
          const capture = new Promise<string | undefined>((resolve) => {
            const finish = (dataUrl?: string) => {
              window.clearTimeout(timer)
              captures.current.delete(element.id)
              resolve(dataUrl)
            }
            const timer = window.setTimeout(finish, 4200)
            captures.current.set(element.id, finish)
          })
          pickerMode(false)
          receivePick({ element: picked, capture })
        } else {
          setSelections((items) => [...items, { id: element.id, element: picked, feedback: '' }])
        }
      } catch {
        /* Ignore malformed URLs sent by the preview. */
      }
    }
    window.addEventListener('message', receive)
    return () => window.removeEventListener('message', receive)
  }, [proxyUrl, url, navigate, projectId, pickerMode])
  const followVersion = useRef(0)
  const lastLive = useRef<PreviewServer | null>(null)
  const waiting = useRef<{ id: string; pid?: number; since: number } | null>(null)
  // A page loaded before its server was up (Update restores it late) has to load again.
  const seenDown = useRef(false)
  useEffect(() => {
    const controller = new AbortController()
    void getPreviewUrl(projectId, controller.signal)
      .then(({ url: stored, foreign }) => {
        if (controller.signal.aborted || editVersion.current || lastLive.current) return
        if (typeof foreign === 'string' && currentAddress.current) {
          const address = normalizePreviewUrl(currentAddress.current)
          if (address && new URL(address).origin === new URL(foreign).origin) {
            setUrl('')
            setInput('')
            localStorage.removeItem(previewUrlKey(projectId))
          }
        }
        const next = typeof stored === 'string' ? normalizePreviewUrl(stored) : null
        if (!next) return
        setUrl(next)
        setInput(next)
        localStorage.setItem(previewUrlKey(projectId), next)
      })
      .catch(() => {})
    return () => controller.abort()
  }, [projectId])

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
          next?.code !== null || !currentAddress.current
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
            !currentAddress.current &&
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
            if (retry && editVersion.current === followVersion.current) retry()
            else if (
              !currentAddress.current ||
              (readBrowserSettings(projectId).onLaunch === 'follow' &&
                editVersion.current === followVersion.current)
            ) {
              if ((previous || seenDown.current) && currentAddress.current === address) {
                setUnreachable(null)
                // The dashboard may have restarted too, and its proxy address with it.
                setProxyRetry((value) => value + 1)
                setRevision((value) => value + 1)
              }
              setUrl(address)
              setInput(address)
              setInvalid(false)
              localStorage.setItem(previewUrlKey(projectId), address)
              void savePreviewUrl(projectId, address).catch(() => {})
            }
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
    !!unavailable && ((!running && !!command) || (starting && request.current.retry !== null))
  const address = running && server.port ? normalizePreviewUrl(input) : null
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
  const showLive = (next: { url: string } | null) => {
    if (next && !live) {
      if (selecting) pickerMode(false)
      if (drawing) drawMode(false)
      iframe.current?.blur()
    }
    setLive(next)
  }

  const addToChat = (chosen?: string) => {
    const destination = addToChatTarget(targets, activeTargetId, chosen)
    if (!destination || !onAddToChat) return
    const images = selections.flatMap(({ dataUrl }, index) =>
      dataUrl ? [selectionImage(dataUrl, index)] : [],
    )
    onAddToChat(designFeedbackBlock(selections), images, destination)
    setSelections([])
    pickerMode(false)
  }
  const sendDrawing = async (chosen?: string) => {
    const destination = addToChatTarget(targets, activeTargetId, chosen)
    if (!destination || !onAddToChat || !proxyUrl || !url || drawRequest.current) return
    setSendingDrawing(true)
    setDrawError(null)
    const id = crypto.randomUUID()
    const result = await new Promise<DrawResult | null>((resolve) => {
      const finish = (value: DrawResult | null) => {
        clearTimeout(timer)
        drawRequest.current = null
        resolve(value)
      }
      const timer = setTimeout(finish, 5_000, null)
      drawRequest.current = { id, resolve: finish }
      postDraw({ type: 'orchestos:draw-finish', requestId: id })
    })
    if (!result) {
      setDrawError('No drawing received')
      setSendingDrawing(false)
      return
    }
    // A stroke added while the image is painted would be cleared without being sent.
    drawMode(false)
    const sent = await deliverDrawing(result, url, note, (page) => capturePreview(projectId, page))
    onAddToChat(sent.block, sent.images, destination)
    postDraw({ type: 'orchestos:draw-clear' })
    setNote('')
    setSendingDrawing(false)
    if (!sent.images.length) setDrawError('Image unavailable')
  }
  const selectionChat = useAddToChatGroup({
    targets,
    activeTargetId,
    canSend: !!onAddToChat,
    onSend: addToChat,
  })
  const drawingChat = useAddToChatGroup({
    targets,
    activeTargetId,
    canSend: !!onAddToChat && drawn.count > 0 && !!proxyUrl,
    busy: sendingDrawing,
    onSend: (chosen) => void sendDrawing(chosen),
  })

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
            navigate(`${site}/`)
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
              addressInput.current?.focus()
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
              if (live && process.url) navigate(process.url)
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
  const addressActions = [
    { label: 'Back', Icon: ArrowLeft, step: -1 },
    { label: 'Forward', Icon: ArrowRight, step: 1 },
  ]
  const moveInHistory = (step: number) => {
    pickerMode(false)
    if (proxyUrl)
      iframe.current?.contentWindow?.postMessage(
        { type: 'orchestos:nav', step },
        new URL(proxyUrl).origin,
      )
  }

  return (
    <section className="@container relative flex flex-1 min-h-0 min-w-0 flex-col">
      <header className="flex shrink-0 items-center justify-between gap-2 border-b border-app px-3 py-2 text-xs">
        {addressActions.map(({ label, Icon, step }) => (
          <Tooltip key={label} content={label}>
            <button
              type="button"
              aria-label={label}
              disabled={!proxyUrl || !!unavailable}
              onClick={() => moveInHistory(step)}
              className="p-1 rounded-control text-app-muted hover:text-app hover:bg-app-surface disabled:opacity-50 @max-[280px]:hidden"
            >
              <Icon className="w-3.5 h-3.5" />
            </button>
          </Tooltip>
        ))}
        <Tooltip content="Reload">
          <button
            type="button"
            aria-label="Reload"
            disabled={!url || !!unavailable}
            onClick={() => {
              pickerMode(false)
              reload()
            }}
            className="p-1 rounded-control text-app-muted hover:text-app hover:bg-app-surface disabled:opacity-50"
          >
            <RotateCw className="w-3.5 h-3.5" />
          </button>
        </Tooltip>
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <input
            ref={addressInput}
            data-dev-browser-address
            type="text"
            placeholder="http://localhost:3000"
            value={live ? live.url : input}
            readOnly={!!live}
            aria-invalid={invalid}
            className="w-full min-w-0 rounded-control border border-app bg-app-bg px-2 py-1 text-app outline-none focus:border-app-accent"
            onChange={(event) => {
              editVersion.current++
              setInput(event.target.value)
            }}
            onKeyDown={(event) => {
              if (live || event.key !== 'Enter') return
              const next = normalizePreviewUrl(input)
              setInvalid(!next)
              if (!next) return
              retargetHops.current = 0
              navigate(next)
            }}
          />
          {invalid && (
            <p role="alert" className="text-app-error">
              Enter an http:// or https:// URL
            </p>
          )}
        </div>
        {live && (
          <span className="flex shrink-0 items-center gap-1 text-app-muted">
            <span aria-hidden className="size-1.5 rounded-full bg-app-success" />
            Live
          </span>
        )}
        <Tooltip content="Select element">
          <button
            type="button"
            aria-label="Select element"
            aria-pressed={selecting}
            disabled={!proxyUrl || !!unavailable || !!live}
            onClick={() => pickerMode(!selecting)}
            className={`inline-flex items-center p-1 rounded-control hover:bg-app-surface disabled:opacity-50 @max-[280px]:hidden ${selecting ? 'text-app-accent' : 'text-app-muted hover:text-app'}`}
          >
            <MousePointerClick className="w-3.5 h-3.5" />
          </button>
        </Tooltip>
        <Tooltip content="Draw">
          <button
            type="button"
            aria-label="Draw"
            aria-pressed={drawing}
            disabled={!proxyUrl || !!unavailable || sendingDrawing || !!live}
            onClick={() => drawMode(!drawing)}
            className={`inline-flex items-center p-1 rounded-control hover:bg-app-surface disabled:opacity-50 @max-[280px]:hidden ${drawing ? 'text-app-accent' : 'text-app-muted hover:text-app'}`}
          >
            <Pencil className="w-3.5 h-3.5" />
          </button>
        </Tooltip>
        <div className="relative">
          <Tooltip content="Browser options">
            <button
              ref={optionsToggle}
              type="button"
              aria-label="Browser options"
              aria-haspopup="menu"
              aria-expanded={optionsOpen}
              onClick={() => setOptionsOpen((open) => !open)}
              className="p-1 rounded-control text-app-muted hover:text-app hover:bg-app-surface"
            >
              <MoreHorizontal className="w-3.5 h-3.5" />
            </button>
          </Tooltip>
          {optionsOpen && (
            <div
              ref={optionsMenu}
              role="menu"
              className="absolute right-0 top-full mt-1.5 min-w-48 rounded-control bg-app-surface border border-app shadow-2xl p-1 z-50 text-xs"
            >
              {addressActions.map(({ label, Icon, step }) => (
                <button
                  key={label}
                  type="button"
                  role="menuitem"
                  disabled={!proxyUrl || !!unavailable}
                  className="hidden w-full items-center gap-2 rounded-control px-2 py-1 hover:bg-app-elevated disabled:opacity-50 @max-[280px]:flex"
                  onClick={() => {
                    moveInHistory(step)
                    setOptionsOpen(false)
                  }}
                >
                  <Icon className="w-3.5 h-3.5" /> {label}
                </button>
              ))}
              <button
                type="button"
                role="menuitem"
                disabled={!proxyUrl || !!unavailable || !!live}
                className="hidden w-full items-center gap-2 rounded-control px-2 py-1 hover:bg-app-elevated disabled:opacity-50 @max-[280px]:flex"
                onClick={() => {
                  pickerMode(!selecting)
                  setOptionsOpen(false)
                }}
              >
                <MousePointerClick className="w-3.5 h-3.5" /> Select element
              </button>
              <button
                type="button"
                role="menuitem"
                disabled={!proxyUrl || !!unavailable || sendingDrawing || !!live}
                className="hidden w-full items-center gap-2 rounded-control px-2 py-1 hover:bg-app-elevated disabled:opacity-50 @max-[280px]:flex"
                onClick={() => {
                  drawMode(!drawing)
                  setOptionsOpen(false)
                }}
              >
                <Pencil className="w-3.5 h-3.5" /> Draw
              </button>
              <button
                type="button"
                role="menuitem"
                className="w-full rounded-control px-2 py-1 text-left hover:bg-app-elevated"
                onClick={() => {
                  setOptionsOpen(false)
                  onOpenSettings?.()
                }}
              >
                Browser settings
              </button>
              <div className="flex w-full items-center gap-2 rounded-control px-2 py-1 hover:bg-app-elevated">
                <span className="mr-auto">Zoom</span>
                <button
                  type="button"
                  aria-label="Zoom out"
                  disabled={options.zoom === 50}
                  className="px-1 disabled:opacity-50"
                  onClick={() =>
                    changeOptions({ ...options, zoom: stepPreviewZoom(options.zoom, -1) })
                  }
                >
                  −
                </button>
                <button
                  type="button"
                  aria-label="Reset zoom"
                  onClick={() => changeOptions({ ...options, zoom: 100 })}
                >
                  {options.zoom}%
                </button>
                <button
                  type="button"
                  aria-label="Zoom in"
                  disabled={options.zoom === 200}
                  className="px-1 disabled:opacity-50"
                  onClick={() =>
                    changeOptions({ ...options, zoom: stepPreviewZoom(options.zoom, 1) })
                  }
                >
                  +
                </button>
              </div>
              <div className="my-1 border-t border-app" />
              <div className="px-2 py-1 text-app-muted">Viewport</div>
              {previewViewports.map((preset) => (
                <button
                  key={preset.name}
                  type="button"
                  role="menuitemradio"
                  aria-checked={options.viewport === preset.name}
                  className="flex w-full items-center gap-2 rounded-control px-2 py-1 hover:bg-app-elevated"
                  onClick={() => changeOptions({ ...options, viewport: preset.name })}
                >
                  <span className="w-3.5">
                    {options.viewport === preset.name && <Check className="w-3.5 h-3.5" />}
                  </span>
                  {preset.name}
                  {'width' in preset && (
                    <span className="ml-auto text-app-muted">
                      {preset.width}×{preset.height}
                    </span>
                  )}
                </button>
              ))}
              <div className="my-1 border-t border-app" />
              <button
                type="button"
                role="menuitem"
                disabled={!proxyUrl || !!unavailable}
                className="flex w-full items-center gap-2 rounded-control px-2 py-1 hover:bg-app-elevated disabled:opacity-50"
                onClick={() => {
                  if (proxyUrl)
                    iframe.current?.contentWindow?.postMessage(
                      { type: 'orchestos:hard-reload' },
                      new URL(proxyUrl).origin,
                    )
                  setOptionsOpen(false)
                }}
              >
                <RotateCw className="w-3.5 h-3.5" /> Hard reload
              </button>
              <button
                type="button"
                role="menuitem"
                disabled={!url}
                className="flex w-full items-center gap-2 rounded-control px-2 py-1 hover:bg-app-elevated disabled:opacity-50"
                onClick={() => {
                  void navigator.clipboard.writeText(currentAddress.current)
                  setOptionsOpen(false)
                }}
              >
                <Copy className="w-3.5 h-3.5" /> Copy URL
              </button>
              <button
                type="button"
                role="menuitem"
                disabled={!url}
                className="flex w-full items-center gap-2 rounded-control px-2 py-1 hover:bg-app-elevated disabled:opacity-50"
                onClick={() => {
                  window.open(currentAddress.current, '_blank', 'noopener')
                  setOptionsOpen(false)
                }}
              >
                <ExternalLink className="w-3.5 h-3.5" /> Open in browser
              </button>
            </div>
          )}
        </div>
      </header>
      <div className="relative flex flex-1 min-h-0 min-w-0 flex-col">
        {unavailable ? (
          <div className="flex flex-1 min-h-0 flex-col items-center justify-center gap-3 bg-app-bg p-3">
            <span role="status" className="text-sm text-app-muted">
              Unavailable
            </span>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                size="compact"
                variant="secondary"
                disabled={starting}
                onClick={retryPreview}
              >
                Retry
              </Button>
              {unavailableStart && (
                <Button
                  type="button"
                  size="compact"
                  disabled={starting || pending !== null}
                  onClick={() => void actOnServer('start', undefined, retryPreview)}
                >
                  Start
                </Button>
              )}
            </div>
          </div>
        ) : url ? (
          <div inert={!!live} className="flex flex-1 min-h-0 overflow-auto bg-app-bg">
            <iframe
              ref={(frame) => {
                iframe.current = frame
                if (!frame) return
                const loaded = () => {
                  selectingRef.current = false
                  setSelecting(false)
                  resetDrawing()
                  if (browserPickId) pickCallbacks.current.onBrowserPickMissing?.(browserPickId)
                  for (const afterLoad of afterLoads.current) afterLoad()
                  if (proxyUrl) {
                    frame.contentWindow?.postMessage(
                      { type: 'orchestos:picker', on: false },
                      new URL(proxyUrl).origin,
                    )
                    frame.contentWindow?.postMessage(
                      { type: 'orchestos:zoom', factor: options.zoom / 100 },
                      new URL(proxyUrl).origin,
                    )
                  }
                }
                frame.addEventListener('load', loaded)
                return () => frame.removeEventListener('load', loaded)
              }}
              key={revision}
              title="Preview"
              // Without top-navigation a frame-busting script cannot take over the dashboard.
              sandbox={
                localPreviewUrl(url)
                  ? undefined
                  : 'allow-scripts allow-same-origin allow-forms allow-popups allow-modals allow-downloads'
              }
              className="shrink-0 mx-auto border-0 bg-white"
              style={
                viewport && 'width' in viewport
                  ? { width: viewport.width, height: viewport.height }
                  : { width: '100%', height: '100%' }
              }
            />
          </div>
        ) : (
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
        )}
        {active && liveSessionId && (
          <AgentLiveView
            key={`${projectId}:${liveSessionId}`}
            projectId={projectId}
            sessionId={liveSessionId}
            onLive={showLive}
          />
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
          originOf(currentAddress.current) !== originOf(server.url) && (
            <Tooltip content="Open server">
              <Button
                type="button"
                variant="ghost"
                size="icon-compact"
                aria-label="Open server"
                onClick={() => navigate(server.url as string)}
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
      {(selections.length > 0 || drawing || drawn.count > 0 || drawError) && (
        <div className="absolute bottom-12 right-3 left-3 max-w-[420px] ml-auto space-y-2 text-xs">
          {selections.length > 0 && (
            <div className="relative">
              {selectionChat.menu}
              <div className="max-h-60 overflow-auto rounded-control bg-app-surface border border-app shadow-2xl p-3 space-y-2">
                {selections.map(({ element, feedback, id, dataUrl }, index) => (
                  <div key={id} className="flex items-center gap-2">
                    {dataUrl && (
                      <img
                        src={dataUrl}
                        alt=""
                        className="h-8 max-w-16 rounded-control object-contain"
                      />
                    )}
                    <span className="min-w-0 flex-1 truncate">{`<${element.tag}> ${element.text.slice(0, 40)}`}</span>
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
          )}
          {!live && (drawing || drawn.count > 0) && (
            <DrawToolbar
              tool={drawTool}
              color={drawColor}
              count={drawn.count}
              canUndo={drawn.canUndo}
              busy={sendingDrawing}
              note={note}
              menu={drawingChat.menu}
              addToChat={drawingChat.group}
              onTool={(tool) => drawMode(true, tool)}
              onColor={(color) => drawMode(true, drawTool, color)}
              onUndo={() => postDraw({ type: 'orchestos:draw-undo' })}
              onClear={() => postDraw({ type: 'orchestos:draw-clear' })}
              onNote={setNote}
            />
          )}
          {drawError && (
            <p
              role="alert"
              className="ml-auto w-fit rounded-control border border-app bg-app-surface px-2 py-1 text-app-error"
            >
              {drawError}
            </p>
          )}
        </div>
      )}
    </section>
  )
}
