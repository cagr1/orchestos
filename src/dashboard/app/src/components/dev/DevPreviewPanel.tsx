import {
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronDown,
  Copy,
  ExternalLink,
  MoreHorizontal,
  MousePointerClick,
  RotateCw,
  X,
} from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { getPreviewUrl, savePreviewUrl } from '@/api/projects'
import { ProviderLogo } from '@/components/common/ProviderLogos'
import { Tooltip } from '@/components/ui/tooltip'
import { localPreviewUrl } from '../../../../../preview/local-url'
import type { ElementPayload } from '../../../../../preview/picker'
import { type AddToChatTarget, addToChatTarget } from './add-to-chat-target'
import { designFeedbackBlock, type PreviewAfterShot, type SelectedElement } from './design-feedback'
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

export function DevPreviewPanel({
  projectId,
  active = true,
  targets,
  activeTargetId,
  onAddToChat,
}: {
  projectId: string
  active?: boolean
  targets: AddToChatTarget[]
  activeTargetId: string | null
  onAddToChat?: (block: string, images: File[], targetId: string) => void
}) {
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
  const [status, setStatus] = useState<{ text: string; error?: boolean } | null>(null)
  const [offer, setOffer] = useState<string | null>(null)
  const startRef = useRef<((command: string) => Promise<void>) | null>(null)
  const [proxy, setProxy] = useState<{ target: string; url: string } | null>(null)
  const [unreachable, setUnreachable] = useState<string | null>(null)
  const redirected = useRef<string | null>(null)
  const editVersion = useRef(0)
  const manualProject = useRef<string | null>(null)
  const navigate = useCallback(
    (next: string) => {
      setUrl(next)
      setInput(next)
      currentAddress.current = next
      manualProject.current = projectId
      setStatus(null)
      setOffer(null)
      editVersion.current++
      localStorage.setItem(previewUrlKey(projectId), next)
      void savePreviewUrl(projectId, next).catch(() => {})
    },
    [projectId],
  )
  const [selecting, setSelecting] = useState(false)
  const selectingRef = useRef(false)
  const [selections, setSelections] = useState<(SelectedElement & { id: string })[]>([])
  const [targetsOpen, setTargetsOpen] = useState(false)
  const targetPicker = useRef<HTMLDivElement>(null)
  const targetToggle = useRef<HTMLButtonElement>(null)
  const targetId = addToChatTarget(targets, activeTargetId)
  useEffect(() => {
    if (!targetsOpen) return
    const outside = (event: PointerEvent) => {
      if (
        !targetPicker.current?.contains(event.target as Node) &&
        !targetToggle.current?.contains(event.target as Node)
      )
        setTargetsOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setTargetsOpen(false)
    }
    const onBlur = () => setTargetsOpen(false)
    document.addEventListener('pointerdown', outside)
    document.addEventListener('keydown', onKeyDown)
    window.addEventListener('blur', onBlur)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('blur', onBlur)
    }
  }, [targetsOpen])
  const iframe = useRef<HTMLIFrameElement>(null)
  const afterLoads = useRef(new Set<() => void>())
  const proxyUrl = proxy?.target === url ? proxy.url : null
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
      setRevision((value) => value + 1)
    }
    window.addEventListener('orchestos-preview-after', receive)
    return () => {
      window.removeEventListener('orchestos-preview-after', receive)
      for (const finish of cleanups) finish()
    }
  }, [projectId, active, proxyUrl])
  // The page keeps a tint only on what is still in the tray.
  useEffect(() => {
    if (proxyUrl)
      iframe.current?.contentWindow?.postMessage(
        { type: 'orchestos:picker-selected', ids: selections.map(({ id }) => id) },
        new URL(proxyUrl).origin,
      )
  }, [selections, proxyUrl])
  const pickerMode = (on: boolean) => {
    selectingRef.current = on
    setSelecting(on)
    if (proxyUrl)
      iframe.current?.contentWindow?.postMessage(
        { type: 'orchestos:picker', on },
        new URL(proxyUrl).origin,
      )
  }
  useEffect(() => {
    selectingRef.current = false
    setSelecting(false)
    // The proxy for a redirect target was opened by the request that discovered it.
    if (url && redirected.current === url) {
      redirected.current = null
      return
    }
    setProxy(null)
    setUnreachable(null)
    if (!url) return
    const controller = new AbortController()
    void fetch(
      `/api/projects/${encodeURIComponent(projectId)}/preview-proxy?target=${encodeURIComponent(url)}`,
      { signal: controller.signal },
    )
      .then(async (response) => {
        if (!response.ok) throw new Error('Preview proxy unavailable')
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
          setProxy({ target: address, url: proxied.href })
        }
      })
      .catch(() => {
        if (!controller.signal.aborted && !localPreviewUrl(url)) setUnreachable(url)
      })
    return () => controller.abort()
  }, [url, projectId])
  useEffect(() => {
    if (!proxyUrl || !url) return
    const origin = new URL(proxyUrl).origin
    const receive = (event: MessageEvent) => {
      if (event.origin !== origin || event.source !== iframe.current?.contentWindow) return
      const retarget = previewRetarget(
        event,
        proxyUrl,
        currentAddress.current,
        iframe.current?.contentWindow ?? null,
      )
      if (retarget) {
        if (retargetHops.current >= 5) return
        retargetHops.current++
        navigate(retarget)
        return
      }
      const location = previewLocation(event, proxyUrl, url, iframe.current?.contentWindow ?? null)
      if (location) {
        currentAddress.current = location
        if (document.activeElement !== addressInput.current) setInput(location)
        return
      }
      const shot = previewShot(event, origin, iframe.current?.contentWindow ?? null)
      if (shot) {
        setSelections((items) =>
          items.map((item) => (item.id === shot.id ? { ...item, dataUrl: shot.dataUrl } : item)),
        )
        return
      }
      if (event.data?.type === 'orchestos:picker-off') {
        selectingRef.current = false
        setSelecting(false)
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
        setSelections((items) => [
          ...items,
          { id: element.id, element: { ...element, url: pickedUrl.href }, feedback: '' },
        ])
      } catch {
        /* Ignore malformed URLs sent by the preview. */
      }
    }
    window.addEventListener('message', receive)
    return () => window.removeEventListener('message', receive)
  }, [proxyUrl, url, navigate])
  useEffect(() => {
    if (!active || manualProject.current === projectId) return
    const saved = normalizePreviewUrl(localStorage.getItem(previewUrlKey(projectId)) ?? '')
    setUrl(saved)
    setInput(saved ?? '')
    setInvalid(false)
    setStatus(null)
    setOffer(null)
    const controller = new AbortController()
    const version = editVersion.current
    let pollTimer: ReturnType<typeof setTimeout> | undefined
    let deadlineTimer: ReturnType<typeof setTimeout> | undefined
    const current = () => !controller.signal.aborted && editVersion.current === version
    const choose = (next: string) => {
      if (!current()) return
      setUrl(next)
      setInput(next)
      setStatus(null)
      setOffer(null)
      localStorage.setItem(previewUrlKey(projectId), next)
      void savePreviewUrl(projectId, next).catch(() => {})
      clearTimeout(deadlineTimer)
    }
    const path = `/api/dev-processes?project=${encodeURIComponent(projectId)}`
    type Process = { command: string; code: number | null; url?: string }
    const list = async (): Promise<Process[]> => {
      const response = await fetch(path, { signal: controller.signal })
      if (!response.ok) throw new Error('Dev processes unavailable')
      return response.json()
    }
    void (async () => {
      const stored = await getPreviewUrl(projectId, controller.signal).catch(() => null)
      if (!current()) return
      const next = typeof stored === 'string' ? normalizePreviewUrl(stored) : null
      if (next) {
        setUrl(next)
        setInput(next)
        localStorage.setItem(previewUrlKey(projectId), next)
      }
      // NORTE.2.14: abrir el Browser no arranca nada (ningún referente lo hace, INS-2026-038). Muestra el servidor
      // vivo, sea de quien sea; si no hay, ofrece Start con el comando detectado. Un proyecto vacío gana su
      // comando durante la sesión (NORTE.2.2), y el agente puede arrancar o reemplazar el servidor (NORTE.2.13).
      let started: string | null = null
      let posted = false
      let exited: number | null = null
      let shown: string | null = null
      startRef.current = async (command: string) => {
        if (!current()) return
        started = command
        posted = false
        exited = null
        setOffer(null)
        setStatus({ text: `Starting ${command}…` })
        clearTimeout(deadlineTimer)
        deadlineTimer = setTimeout(() => {
          if (current()) setStatus({ text: `No URL from ${command}` })
        }, 90_000)
        const response = await fetch(path, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ command, origin: 'preview' }),
          signal: controller.signal,
        })
        if (!response.ok) {
          started = null
          throw new Error('Dev process could not start')
        }
        posted = true
      }
      while (current()) {
        const processes = await list()
        if (!current()) return
        const live = processes.findLast((entry) => entry.code === null && entry.url)
        // Sigue mirando tras mostrarlo: si el agente reemplaza el servidor, el Browser pasa al nuevo.
        if (live?.url && live.url !== shown) {
          shown = live.url
          choose(live.url)
        }
        const server = processes.at(-1)
        if (!live && posted && server?.code != null && exited !== server.code) {
          exited = server.code
          clearTimeout(deadlineTimer)
          setStatus({ text: `Dev server exited (${server.code})`, error: true })
        }
        if (!started && !live) {
          const response = await fetch(
            `/api/dev-processes/command?project=${encodeURIComponent(projectId)}`,
            { signal: controller.signal },
          )
          if (!response.ok) return
          const { command } = (await response.json()) as { command: string | null }
          if (!current()) return
          setOffer(server?.code === null ? null : command)
        }
        await new Promise((resolve) => {
          pollTimer = setTimeout(resolve, 1000)
        })
      }
    })().catch(failed)
    function failed() {
      if (!current()) return
      clearTimeout(deadlineTimer)
      setStatus(null)
    }
    return () => {
      controller.abort()
      startRef.current = null
      clearTimeout(pollTimer)
      clearTimeout(deadlineTimer)
    }
  }, [projectId, active])

  const addToChat = (chosen?: string) => {
    const destination = addToChatTarget(targets, activeTargetId, chosen)
    if (!destination || !onAddToChat) return
    const images = selections.flatMap(({ dataUrl }, index) => {
      if (!dataUrl) return []
      const bytes = Uint8Array.from(atob(dataUrl.slice(dataUrl.indexOf(',') + 1)), (char) =>
        char.charCodeAt(0),
      )
      return [new File([bytes], `element-${index + 1}.png`, { type: 'image/png' })]
    })
    onAddToChat(designFeedbackBlock(selections), images, destination)
    setTargetsOpen(false)
    setSelections([])
    pickerMode(false)
  }

  return (
    <section className="relative flex flex-1 min-h-0 min-w-0 flex-col">
      <header className="flex shrink-0 items-center justify-between gap-2 border-b border-app px-3 py-2 text-xs">
        <Tooltip content="Back">
          <button
            type="button"
            aria-label="Back"
            disabled={!proxyUrl}
            onClick={() => {
              pickerMode(false)
              if (proxyUrl)
                iframe.current?.contentWindow?.postMessage(
                  { type: 'orchestos:nav', step: -1 },
                  new URL(proxyUrl).origin,
                )
            }}
            className="p-1 rounded-control text-app-muted hover:text-app hover:bg-app-surface disabled:opacity-50"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
          </button>
        </Tooltip>
        <Tooltip content="Forward">
          <button
            type="button"
            aria-label="Forward"
            disabled={!proxyUrl}
            onClick={() => {
              pickerMode(false)
              if (proxyUrl)
                iframe.current?.contentWindow?.postMessage(
                  { type: 'orchestos:nav', step: 1 },
                  new URL(proxyUrl).origin,
                )
            }}
            className="p-1 rounded-control text-app-muted hover:text-app hover:bg-app-surface disabled:opacity-50"
          >
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </Tooltip>
        <Tooltip content="Reload">
          <button
            type="button"
            aria-label="Reload"
            disabled={!url}
            onClick={() => {
              pickerMode(false)
              setRevision((value) => value + 1)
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
            value={input}
            aria-invalid={invalid}
            className="w-full min-w-0 rounded-control border border-app bg-app-bg px-2 py-1 text-app outline-none focus:border-app-accent"
            onChange={(event) => {
              editVersion.current++
              setInput(event.target.value)
            }}
            onKeyDown={(event) => {
              if (event.key !== 'Enter') return
              const next = normalizePreviewUrl(input)
              setInvalid(!next)
              if (!next) return
              retargetHops.current = 0
              navigate(next)
            }}
          />
          {status && (
            <p className={status.error ? 'text-app-error' : 'text-app-muted'}>{status.text}</p>
          )}
          {url && offer && !status && (
            <p className="text-app-muted">
              <button
                type="button"
                className="text-app-accent hover:underline"
                onClick={() => void startRef.current?.(offer).catch(() => setStatus(null))}
              >
                Start
              </button>{' '}
              · <code>{offer}</code>
            </p>
          )}
          {url && unreachable === url && (
            <p className="text-app-muted">
              {new URL(url).host} can't load here ·{' '}
              <button
                type="button"
                className="text-app-accent hover:underline"
                onClick={() => window.open(currentAddress.current, '_blank', 'noopener')}
              >
                Open in browser
              </button>
            </p>
          )}
          {invalid && (
            <p role="alert" className="text-app-error">
              Enter an http:// or https:// URL
            </p>
          )}
        </div>
        <Tooltip content="Select element">
          <button
            type="button"
            aria-label="Select element"
            aria-pressed={selecting}
            disabled={!proxyUrl}
            onClick={() => pickerMode(!selecting)}
            className={`inline-flex items-center p-1 rounded-control hover:bg-app-surface disabled:opacity-50 ${selecting ? 'text-app-accent' : 'text-app-muted hover:text-app'}`}
          >
            <MousePointerClick className="w-3.5 h-3.5" />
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
                disabled={!proxyUrl}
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
      {url ? (
        <div className="flex flex-1 min-h-0 overflow-auto bg-app-bg">
          <iframe
            ref={(frame) => {
              iframe.current = frame
              if (!frame) return
              const loaded = () => {
                selectingRef.current = false
                setSelecting(false)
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
            src={proxyUrl ?? (localPreviewUrl(url) ? url : undefined)}
            className="shrink-0 mx-auto border-0 bg-white"
            style={
              viewport && 'width' in viewport
                ? { width: viewport.width, height: viewport.height }
                : { width: '100%', height: '100%' }
            }
          />
        </div>
      ) : (
        <div className="flex flex-1 items-center justify-center p-6 text-sm text-app-muted">
          {offer && !status ? (
            <div className="flex flex-col items-center gap-2">
              <button
                type="button"
                className="px-3 py-1 rounded-control text-xs font-medium bg-app-accent text-white hover:opacity-90 transition-opacity shadow-2xs"
                onClick={() => void startRef.current?.(offer).catch(() => setStatus(null))}
              >
                Start
              </button>
              <code className="text-xs">{offer}</code>
            </div>
          ) : (
            !status && 'Run your dev server in the terminal and enter its URL above'
          )}
        </div>
      )}
      {selections.length > 0 && (
        <div className="absolute bottom-3 right-3 left-3 max-w-[420px] ml-auto text-xs">
          {targetsOpen && targets.length > 1 && (
            <div
              ref={targetPicker}
              role="menu"
              className="absolute bottom-full right-0 mb-1.5 max-h-60 overflow-auto min-w-40 rounded-control bg-app-surface border border-app shadow-2xl p-3 z-50"
            >
              {targets.map((target) => (
                <button
                  key={target.id}
                  type="button"
                  role="menuitem"
                  onClick={() => addToChat(target.id)}
                  className="flex w-full items-center gap-2 rounded-control p-1 text-left hover:bg-app-elevated"
                >
                  <ProviderLogo id={target.agent} size={14} />
                  <span className="flex-1">{target.name}</span>
                  {target.id === activeTargetId && <Check size={14} />}
                </button>
              ))}
            </div>
          )}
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
            <div className="inline-flex items-center">
              <Tooltip content={targetId && onAddToChat ? 'Add to chat' : 'Open a session'}>
                <button
                  type="button"
                  disabled={!targetId || !onAddToChat}
                  className={`rounded-control border border-app px-2 py-1 hover:bg-app-elevated disabled:opacity-50 ${targets.length > 1 ? 'rounded-r-none' : ''}`}
                  onClick={() => addToChat()}
                >
                  Add to chat
                </button>
              </Tooltip>
              {targets.length > 1 && (
                <button
                  type="button"
                  ref={targetToggle}
                  aria-label="Choose agent"
                  aria-haspopup="menu"
                  aria-expanded={targetsOpen}
                  disabled={!onAddToChat}
                  onClick={() => setTargetsOpen((open) => !open)}
                  className="rounded-control rounded-l-none border border-l-0 border-app px-1 py-1 hover:bg-app-elevated disabled:opacity-50"
                >
                  <ChevronDown size={16} />
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  )
}
