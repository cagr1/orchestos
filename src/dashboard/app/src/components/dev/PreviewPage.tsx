import {
  ArrowLeft,
  ArrowRight,
  Check,
  Copy,
  ExternalLink,
  MoreHorizontal,
  MousePointerClick,
  Pencil,
  RotateCw,
} from 'lucide-react'
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react'
import { capturePreview } from '@/api/projects'
import { Button } from '@/components/ui/button'
import { Tooltip } from '@/components/ui/tooltip'
import { recordRecentSite } from '@/lib/browser-settings'
import {
  type DrawColor,
  type DrawResult,
  type DrawTool,
  drawColors,
  drawTools,
} from '../../../../../preview/draw'
import { localPreviewUrl } from '../../../../../preview/local-url'
import type { ElementPayload } from '../../../../../preview/picker'
import { t } from '../../i18n'
import { type BrowserNote, BrowserNoteEditor } from './BrowserNoteEditor'
import { DrawToolbar } from './DrawToolbar'
import { type BrowserPick, type Drawing, samePage } from './design-feedback'
import type { PreviewTab } from './preview-tabs'
import {
  normalizePreviewUrl,
  previewLocation,
  previewOpenTab,
  previewPickAllowed,
  previewRetarget,
  previewViewports,
  stepPreviewZoom,
} from './preview-url'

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

const pngDataUrl = async (blob: Blob) => {
  const bytes = new Uint8Array(await blob.arrayBuffer())
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x8000)
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return `data:image/png;base64,${btoa(binary)}`
}

/** The note goes out even when the image cannot be painted. */
export function drawingPick(
  result: DrawResult,
  realUrl: string,
  capture: (page: { url: string } & DrawResult['snapshot']) => Promise<Blob>,
): { drawing: Drawing; capture: Promise<string | undefined> } {
  const address = new URL(result.url)
  const real = new URL(realUrl)
  address.protocol = real.protocol
  address.host = real.host
  address.port = real.port
  const { width, height, scroll } = result.snapshot
  return {
    drawing: { url: address.href, snapshot: { width, height, scroll }, marks: result.marks },
    capture: capture({ url: result.url, ...result.snapshot }).then(pngDataUrl, () => undefined),
  }
}

/** What the panel may ask of a mounted page. */
export type PreviewPageApi = {
  /** A user navigation: saved like a typed address. */
  navigate(url: string): void
  /** Loads what the panel already saved in the tab. */
  open(url: string): void
  /** The server of this page came back: load it again. */
  serverBack(): void
  retry(): void
  focusAddress(): void
  address(): string
  ready(): boolean
  capture(requestId: string, selectors: string[]): Promise<Map<string, string | null>>
}

export function PreviewPage({
  projectId,
  tab,
  active,
  live,
  autoFocus,
  starting,
  canStart,
  startDisabled,
  empty,
  note,
  markedIds,
  captures,
  browserPickIds,
  apis,
  onNavigate,
  onLocation,
  onEdit,
  onOptions,
  onUnreachable,
  onStart,
  onOpenTab,
  onBrowserPick,
  onBrowserPickMissing,
  onBrowserPageLoad,
  onOpenSettings,
}: {
  projectId: string
  tab: PreviewTab
  active: boolean
  live: { url: string } | null
  autoFocus?: boolean
  starting: boolean | undefined
  canStart: boolean
  startDisabled: boolean
  /** Shown while the tab has no page. */
  empty: ReactNode
  /** The note being written, shown over this page. */
  note?: BrowserNote
  markedIds: string
  captures: Map<string, (dataUrl?: string) => void>
  browserPickIds?: string[]
  apis: Map<string, PreviewPageApi>
  onNavigate: (url: string) => void
  onLocation: (url: string, title?: string) => void
  onEdit: () => void
  onOptions: (patch: { zoom?: number; viewport?: string }) => void
  onUnreachable: (down: boolean) => void
  onStart: (retry: () => void) => void
  onOpenTab: (url: string) => void
  onBrowserPick?: (pick: BrowserPick) => void
  onBrowserPickMissing?: (id: string) => void
  onBrowserPageLoad?: (url: string) => void
  onOpenSettings?: () => void
}) {
  const [url, setUrl] = useState(tab.url)
  // The written address belongs to one load target; another one shows its own.
  const [draft, setDraft] = useState<{ for: string; text: string } | null>(null)
  const input = draft && draft.for === url ? draft.text : url
  const addressInput = useRef<HTMLInputElement>(null)
  const options = tab
  const [optionsOpen, setOptionsOpen] = useState(false)
  const optionsMenu = useRef<HTMLDivElement>(null)
  const optionsToggle = useRef<HTMLButtonElement>(null)
  const viewport = previewViewports.find((preset) => preset.name === options.viewport)
  const currentAddress = useRef(url)
  // Redirect chains are short; a page bouncing the panel around is not followed past this.
  const retargetHops = useRef(0)
  const changeOptions = (next: { zoom: number; viewport: string }) =>
    onOptions({ zoom: next.zoom, viewport: next.viewport })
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
  const [proxy, setProxy] = useState<{ target: string; url: string } | null>(null)
  // The page loads without the proxy only when there is none: both copies would enter its history.
  const [direct, setDirect] = useState<string | null>(null)
  const proxySites = useRef(new Map<string, string>())
  const reportedOrigin = useRef<string | null>(null)
  const [unreachable, setUnreachableState] = useState<{ target: string; address: string } | null>(
    null,
  )
  const report = useRef(onUnreachable)
  report.current = onUnreachable
  const setUnreachable = useCallback((next: { target: string; address: string } | null) => {
    setUnreachableState(next)
    report.current(!!next)
  }, [])
  const [proxyRetry, setProxyRetry] = useState(0)
  const redirected = useRef<string | null>(null)
  const open = (next: string) => {
    setUrl(next)
    setDraft(null)
    currentAddress.current = next
  }
  const navigate = useCallback(
    (next: string) => {
      setUrl(next)
      setDraft(null)
      currentAddress.current = next
      onNavigate(next)
    },
    [onNavigate],
  )
  const [selecting, setSelecting] = useState(false)
  const selectingRef = useRef(false)
  const pickCallbacks = useRef({
    onBrowserPick,
    onBrowserPickMissing,
    onBrowserPageLoad,
    onOpenTab,
    onLocation,
  })
  pickCallbacks.current = {
    onBrowserPick,
    onBrowserPickMissing,
    onBrowserPageLoad,
    onOpenTab,
    onLocation,
  }
  const [drawing, setDrawing] = useState(false)
  const [drawTool, setDrawTool] = useState<DrawTool>('pen')
  const [drawColor, setDrawColor] = useState<DrawColor>(drawColors[0])
  const [drawn, setDrawn] = useState({ count: 0, canUndo: false })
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
  const recordedAddress = useRef<string | null>(null)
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
  const toolsReady = useRef(false)
  toolsReady.current = active && !live && !unavailable
  const cleanups = useRef(new Set<() => void>())
  useEffect(
    () => () => {
      for (const finish of cleanups.current) finish()
    },
    [],
  )
  const capture = (requestId: string, selectors: string[]) =>
    new Promise<Map<string, string | null>>((resolve) => {
      const shots = new Map<string, string | null>()
      if (!proxyUrl) {
        resolve(shots)
        return
      }
      const origin = new URL(proxyUrl).origin
      const requested = currentAddress.current
      let delay: ReturnType<typeof setTimeout> | undefined
      let sent = false
      const finish = () => {
        clearTimeout(timeout)
        clearTimeout(delay)
        afterLoads.current.delete(loaded)
        window.removeEventListener('message', shot)
        cleanups.current.delete(finish)
        resolve(shots)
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
          // The reload may have landed on another page.
          if (!samePage(requested, currentAddress.current)) {
            finish()
            return
          }
          sent = true
          iframe.current?.contentWindow?.postMessage(
            { type: 'orchestos:capture', requestId, selectors },
            origin,
          )
        }, 600)
      }
      const timeout = setTimeout(finish, 10_000)
      cleanups.current.add(finish)
      afterLoads.current.add(loaded)
      window.addEventListener('message', shot)
      reload()
    })
  // The page keeps a tint only on what is still in the tray.
  useEffect(() => {
    if (proxyUrl)
      iframe.current?.contentWindow?.postMessage(
        { type: 'orchestos:picker-selected', ids: markedIds.split(' ').filter(Boolean) },
        new URL(proxyUrl).origin,
      )
  }, [markedIds, proxyUrl])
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
  // Leaving a tab turns its tools off; what was drawn stays in the page.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the tab is left, with that render's state.
  useEffect(() => {
    if (active) return
    if (selectingRef.current) pickerMode(false)
    if (drawing) drawMode(false)
    setOptionsOpen(false)
  }, [active])
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the live view appears.
  useEffect(() => {
    if (!live) return
    if (selectingRef.current) pickerMode(false)
    if (drawing) drawMode(false)
    iframe.current?.blur()
  }, [!!live])
  // biome-ignore lint/correctness/useExhaustiveDependencies: only the tab that was just opened.
  useEffect(() => {
    if (autoFocus) addressInput.current?.focus()
  }, [])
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
            setDraft(null)
            pickCallbacks.current.onLocation(address)
          }
          proxySites.current.set(proxied.origin, target.origin)
          setProxy({ target: address, url: proxied.href })
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) setDirect(url)
      })
    return () => controller.abort()
  }, [url, projectId, proxyRetry, resetDrawing, setUnreachable])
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
      const opened = previewOpenTab(event, proxyUrl, url, iframe.current?.contentWindow ?? null)
      if (opened) {
        pickCallbacks.current.onOpenTab(opened)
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
        if (document.activeElement !== addressInput.current) setDraft({ for: url, text: location })
        const { title, icon } = event.data
        pickCallbacks.current.onLocation(
          location,
          typeof title === 'string' ? title.trim().slice(0, 200) : undefined,
        )
        if (event.data.unavailable === true) {
          setUnreachable({ target: url, address: location })
          pickerMode(false)
        } else {
          // El icono propio de la página llega con el origen del proxy: se guarda el real.
          const real = new URL(url).origin
          const address = location.split('#')[0]
          recordRecentSite(projectId, location, event.data.ok, [origin], {
            title: typeof title === 'string' ? title.trim() : undefined,
            icon:
              typeof icon === 'string' && icon.startsWith(`${origin}/`)
                ? real + icon.slice(origin.length)
                : icon,
            visit: recordedAddress.current !== address,
          })
          recordedAddress.current = address
        }
        return
      }
      const shot = previewShot(event, origin, iframe.current?.contentWindow ?? null)
      if (shot) {
        captures.get(shot.id)?.(shot.dataUrl)
        return
      }
      if (event.data?.type === 'orchestos:pick-missing' && typeof event.data.id === 'string') {
        pickCallbacks.current.onBrowserPickMissing?.(event.data.id)
        return
      }
      if (event.data?.type === 'orchestos:picker-toggle') {
        if (toolsReady.current) pickerMode(!selectingRef.current)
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
              captures.delete(element.id)
              resolve(dataUrl)
            }
            const timer = window.setTimeout(finish, 4200)
            captures.set(element.id, finish)
          })
          receivePick({ kind: 'element', id: element.id, element: picked, capture })
        }
      } catch {
        /* Ignore malformed URLs sent by the preview. */
      }
    }
    window.addEventListener('message', receive)
    return () => window.removeEventListener('message', receive)
  }, [proxyUrl, url, navigate, projectId, pickerMode, captures, setUnreachable])
  const finishDrawing = async () => {
    // The receiver of the click: the drawing belongs to the chat that was open then.
    const receivePick = pickCallbacks.current.onBrowserPick
    if (!receivePick || !proxyUrl || !url || drawRequest.current) return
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
    setSendingDrawing(false)
    if (!result) {
      setDrawError(t('No drawing received'))
      return
    }
    // The strokes now live in the note; drawing mode stays on for the next one.
    postDraw({ type: 'orchestos:draw-clear' })
    const part = drawingPick(result, url, (page) => capturePreview(projectId, page))
    void part.capture.then((dataUrl) => {
      if (!dataUrl) setDrawError(t('Image unavailable'))
    })
    receivePick({ kind: 'drawing', id, ...part })
  }
  const closeNote = (close: () => void) => () => {
    close()
    iframe.current?.focus()
  }
  apis.set(tab.id, {
    navigate,
    open,
    serverBack: () => {
      setUnreachable(null)
      // The dashboard may have restarted too, and its proxy address with it.
      setProxyRetry((value) => value + 1)
      setRevision((value) => value + 1)
    },
    retry: retryPreview,
    focusAddress: () => addressInput.current?.focus(),
    address: () => currentAddress.current,
    ready: () => !!proxyUrl,
    capture,
  })
  useEffect(
    () => () => {
      apis.delete(tab.id)
    },
    [apis, tab.id],
  )
  const addressActions = [
    { label: t('Back'), Icon: ArrowLeft, step: -1 },
    { label: t('Forward'), Icon: ArrowRight, step: 1 },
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
    <div
      data-preview-active={active ? '' : undefined}
      inert={!active}
      className={`col-start-1 row-start-1 row-span-2 grid min-h-0 min-w-0 grid-rows-subgrid ${active ? '' : 'invisible'}`}
    >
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
        <Tooltip content={t('Reload')}>
          <button
            type="button"
            aria-label={t('Reload')}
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
            placeholder={'http://localhost:3000'}
            value={live ? live.url : input}
            readOnly={!!live}
            aria-invalid={invalid}
            className="w-full min-w-0 rounded-control border border-app bg-app-bg px-2 py-1 text-app outline-none focus:border-app-accent"
            onChange={(event) => {
              onEdit()
              setDraft({ for: url, text: event.target.value })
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
              {t('Enter an http:// or https:// URL')}
            </p>
          )}
        </div>
        {live && (
          <span className="flex shrink-0 items-center gap-1 text-app-muted">
            <span aria-hidden className="size-1.5 rounded-full bg-app-success" />
            {t('Live')}
          </span>
        )}
        <Tooltip content={onBrowserPick ? t('Select element') : t('Open a session')}>
          <button
            type="button"
            aria-label={t('Select element')}
            aria-pressed={selecting}
            disabled={!onBrowserPick || !proxyUrl || !!unavailable || !!live}
            onClick={() => pickerMode(!selecting)}
            className={`inline-flex items-center p-1 rounded-control hover:bg-app-surface disabled:opacity-50 @max-[280px]:hidden ${selecting ? 'text-app-accent' : 'text-app-muted hover:text-app'}`}
          >
            <MousePointerClick className="w-3.5 h-3.5" />
          </button>
        </Tooltip>
        <Tooltip content={t('Draw')}>
          <button
            type="button"
            aria-label={t('Draw')}
            aria-pressed={drawing}
            disabled={!proxyUrl || !!unavailable || sendingDrawing || !!live}
            onClick={() => drawMode(!drawing)}
            className={`inline-flex items-center p-1 rounded-control hover:bg-app-surface disabled:opacity-50 @max-[280px]:hidden ${drawing ? 'text-app-accent' : 'text-app-muted hover:text-app'}`}
          >
            <Pencil className="w-3.5 h-3.5" />
          </button>
        </Tooltip>
        <div className="relative">
          <Tooltip content={t('Browser options')}>
            <button
              ref={optionsToggle}
              type="button"
              aria-label={t('Browser options')}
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
                <MousePointerClick className="w-3.5 h-3.5" /> {t('Select element')}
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
                <Pencil className="w-3.5 h-3.5" /> {t('Draw')}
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
                {t('Browser settings')}
              </button>
              <div className="flex w-full items-center gap-2 rounded-control px-2 py-1 hover:bg-app-elevated">
                <span className="mr-auto">{t('Zoom')}</span>
                <button
                  type="button"
                  aria-label={t('Zoom out')}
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
                  aria-label={t('Reset zoom')}
                  onClick={() => changeOptions({ ...options, zoom: 100 })}
                >
                  {options.zoom}%
                </button>
                <button
                  type="button"
                  aria-label={t('Zoom in')}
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
              <div className="px-2 py-1 text-app-muted">{t('Viewport')}</div>
              {previewViewports.map((preset) => (
                <button
                  key={t(preset.name)}
                  type="button"
                  role="menuitemradio"
                  aria-checked={options.viewport === preset.name}
                  className="flex w-full items-center gap-2 rounded-control px-2 py-1 hover:bg-app-elevated"
                  onClick={() => changeOptions({ ...options, viewport: preset.name })}
                >
                  <span className="w-3.5">
                    {options.viewport === preset.name && <Check className="w-3.5 h-3.5" />}
                  </span>
                  {t(preset.name)}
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
                <RotateCw className="w-3.5 h-3.5" /> {t('Hard reload')}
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
                <Copy className="w-3.5 h-3.5" /> {t('Copy URL')}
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
                <ExternalLink className="w-3.5 h-3.5" /> {t('Open in browser')}
              </button>
            </div>
          )}
        </div>
      </header>
      <div className="relative flex min-h-0 min-w-0 flex-col">
        {unavailable ? (
          <div className="flex flex-1 min-h-0 flex-col items-center justify-center gap-3 bg-app-bg p-3">
            <span role="status" className="text-sm text-app-muted">
              {t('Unavailable')}
            </span>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                size="compact"
                variant="secondary"
                disabled={starting}
                onClick={retryPreview}
              >
                {t('Retry')}
              </Button>
              {canStart && (
                <Button
                  type="button"
                  size="compact"
                  disabled={startDisabled}
                  onClick={() => onStart(retryPreview)}
                >
                  {t('Start')}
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
                  if (browserPickIds?.length)
                    pickCallbacks.current.onBrowserPageLoad?.(currentAddress.current)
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
              title={t('Preview')}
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
          empty
        )}
        {active && note && (
          <BrowserNoteEditor
            key={note.pick.id}
            {...note}
            onSave={closeNote(note.onSave)}
            onCancel={closeNote(note.onCancel)}
            frame={iframe}
            // The rect belongs to the page it was pointed at.
            rect={
              note.pick.kind === 'element' && note.pick.tabId === tab.id && !note.pick.missing
                ? note.pick.element.rect
                : undefined
            }
          />
        )}
        {active && (drawing || drawn.count > 0 || drawError) && (
          <div className="absolute bottom-[calc(0.75rem+var(--browser-composer-cover,0px))] right-3 left-3 z-10 max-w-[420px] ml-auto space-y-2 text-xs">
            {!live && !note && (drawing || drawn.count > 0) && (
              <DrawToolbar
                tool={drawTool}
                color={drawColor}
                count={drawn.count}
                canUndo={drawn.canUndo}
                busy={sendingDrawing}
                canFinish={!!onBrowserPick && !!proxyUrl}
                onTool={(tool) => drawMode(true, tool)}
                onColor={(color) => drawMode(true, drawTool, color)}
                onUndo={() => postDraw({ type: 'orchestos:draw-undo' })}
                onClear={() => postDraw({ type: 'orchestos:draw-clear' })}
                onDone={() => void finishDrawing()}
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
      </div>
    </div>
  )
}
