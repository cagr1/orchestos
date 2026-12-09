import { ArrowLeft, ArrowRight, ExternalLink, MousePointerClick, RotateCw } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { getPreviewUrl, savePreviewUrl } from '@/api/projects'
import { Tooltip } from '@/components/ui/tooltip'
import { localPreviewUrl } from '../../../../../preview/local-url'
import type { ElementPayload } from '../../../../../preview/picker'
import { designFeedbackBlock, type PreviewAfterShot, type SelectedElement } from './design-feedback'
import { normalizePreviewUrl, previewUrlKey } from './preview-url'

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
  onAddToChat,
}: {
  projectId: string
  active?: boolean
  onAddToChat?: (block: string, images: File[]) => void
}) {
  const [url, setUrl] = useState(() =>
    normalizePreviewUrl(localStorage.getItem(previewUrlKey(projectId)) ?? ''),
  )
  const [input, setInput] = useState(url ?? '')
  const [invalid, setInvalid] = useState(false)
  const [revision, setRevision] = useState(0)
  const [status, setStatus] = useState<{ text: string; error?: boolean } | null>(null)
  const [proxy, setProxy] = useState<{ target: string; url: string } | null>(null)
  const [selecting, setSelecting] = useState(false)
  const [selections, setSelections] = useState<(SelectedElement & { id: string })[]>([])
  const iframe = useRef<HTMLIFrameElement>(null)
  const afterLoads = useRef(new Set<() => void>())
  const proxyUrl = proxy?.target === url ? proxy.url : null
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
    setSelecting(on)
    if (proxyUrl)
      iframe.current?.contentWindow?.postMessage(
        { type: 'orchestos:picker', on },
        new URL(proxyUrl).origin,
      )
  }
  useEffect(() => {
    setSelecting(false)
    setProxy(null)
    if (!url) return
    const controller = new AbortController()
    void fetch(
      `/api/projects/${encodeURIComponent(projectId)}/preview-proxy?target=${encodeURIComponent(url)}`,
      { signal: controller.signal },
    )
      .then(async (response) => {
        if (!response.ok) throw new Error('Preview proxy unavailable')
        const result = (await response.json()) as { url: string }
        if (!controller.signal.aborted) {
          const target = new URL(url)
          const proxied = new URL(result.url)
          proxied.pathname = target.pathname
          proxied.search = target.search
          proxied.hash = target.hash
          setProxy({ target: url, url: proxied.href })
        }
      })
      .catch(() => {})
    return () => controller.abort()
  }, [url, projectId])
  useEffect(() => {
    if (!proxyUrl || !url) return
    const origin = new URL(proxyUrl).origin
    const receive = (event: MessageEvent) => {
      if (event.origin !== origin || event.source !== iframe.current?.contentWindow) return
      const shot = previewShot(event, origin, iframe.current?.contentWindow ?? null)
      if (shot) {
        setSelections((items) =>
          items.map((item) => (item.id === shot.id ? { ...item, dataUrl: shot.dataUrl } : item)),
        )
        return
      }
      if (event.data?.type === 'orchestos:picker-off') setSelecting(false)
      if (event.data?.type !== 'orchestos:pick') return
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
  }, [proxyUrl, url])
  const editVersion = useRef(0)
  const manualProject = useRef<string | null>(null)
  useEffect(() => {
    if (!active || manualProject.current === projectId) return
    const saved = normalizePreviewUrl(localStorage.getItem(previewUrlKey(projectId)) ?? '')
    setUrl(saved)
    setInput(saved ?? '')
    setInvalid(false)
    setStatus(null)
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
      const entries = await list()
      if (!current()) return
      const live = entries.find((entry) => entry.code === null && entry.url)
      if (live?.url) {
        choose(live.url)
        return
      }
      const response = await fetch(
        `/api/dev-processes/command?project=${encodeURIComponent(projectId)}`,
        { signal: controller.signal },
      )
      if (!response.ok) return
      const { command } = (await response.json()) as { command: string | null }
      if (!current() || !command) return
      setStatus({ text: `Starting ${command}…` })
      deadlineTimer = setTimeout(() => {
        if (current()) setStatus({ text: `No URL from ${command}` })
        clearTimeout(pollTimer)
        controller.abort()
      }, 90_000)
      const started = await fetch(path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ command, origin: 'preview' }),
        signal: controller.signal,
      })
      if (!started.ok) throw new Error('Dev process could not start')
      const poll = async () => {
        const processes = await list()
        if (!current()) return
        const process =
          processes.find((entry) => entry.command === command && entry.code === null) ??
          processes.findLast((entry) => entry.command === command)
        if (process?.url) choose(process.url)
        else if (process && process.code !== null) {
          clearTimeout(deadlineTimer)
          setStatus({ text: `Dev server exited (${process.code})`, error: true })
        } else pollTimer = setTimeout(() => void poll().catch(failed), 1000)
      }
      await poll()
    })().catch(failed)
    function failed() {
      if (!current()) return
      clearTimeout(deadlineTimer)
      setStatus(null)
    }
    return () => {
      controller.abort()
      clearTimeout(pollTimer)
      clearTimeout(deadlineTimer)
    }
  }, [projectId, active])

  return (
    <section className="flex flex-1 min-h-0 min-w-0 flex-col">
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
              setUrl(next)
              setInput(next)
              manualProject.current = projectId
              setStatus(null)
              editVersion.current++
              localStorage.setItem(previewUrlKey(projectId), next)
              void savePreviewUrl(projectId, next).catch(() => {})
            }}
          />
          {status && (
            <p className={status.error ? 'text-app-error' : 'text-app-muted'}>{status.text}</p>
          )}
          {url && !localPreviewUrl(url) && (
            <p className="text-app-muted">The agent can only open localhost URLs</p>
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
        <Tooltip content="Open in browser">
          <button
            type="button"
            aria-label="Open in browser"
            disabled={!url}
            onClick={() => url && window.open(url, '_blank', 'noopener')}
            className="p-1 rounded-control text-app-muted hover:text-app hover:bg-app-surface disabled:opacity-50"
          >
            <ExternalLink className="w-3.5 h-3.5" />
          </button>
        </Tooltip>
      </header>
      {url ? (
        <iframe
          ref={(frame) => {
            iframe.current = frame
            if (!frame) return
            const loaded = () => {
              setSelecting(false)
              for (const afterLoad of afterLoads.current) afterLoad()
              if (proxyUrl)
                frame.contentWindow?.postMessage(
                  { type: 'orchestos:picker', on: false },
                  new URL(proxyUrl).origin,
                )
            }
            frame.addEventListener('load', loaded)
            return () => frame.removeEventListener('load', loaded)
          }}
          key={revision}
          title="Preview"
          src={proxyUrl ?? url}
          className="flex-1 w-full border-0 bg-white"
        />
      ) : (
        <div className="flex flex-1 items-center justify-center p-6 text-sm text-app-muted">
          {!status && 'Run your dev server in the terminal and enter its URL above'}
        </div>
      )}
      {selections.length > 0 && (
        <div className="shrink-0 max-h-60 overflow-auto border-t border-app p-3 space-y-2 text-xs">
          {selections.map(({ element, feedback, id, dataUrl }, index) => (
            <div key={id} className="flex items-center gap-2">
              {dataUrl && (
                <img src={dataUrl} alt="" className="h-8 max-w-16 rounded-control object-contain" />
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
                onClick={() => setSelections((items) => items.filter((_, i) => i !== index))}
              >
                ×
              </button>
            </div>
          ))}
          <Tooltip content={onAddToChat ? 'Add to chat' : 'Open a session'}>
            <button
              type="button"
              disabled={!onAddToChat}
              className="rounded-control border border-app px-2 py-1 hover:bg-app-surface disabled:opacity-50"
              onClick={() => {
                const images = selections.flatMap(({ dataUrl }, index) => {
                  if (!dataUrl) return []
                  const bytes = Uint8Array.from(
                    atob(dataUrl.slice(dataUrl.indexOf(',') + 1)),
                    (char) => char.charCodeAt(0),
                  )
                  return [new File([bytes], `element-${index + 1}.png`, { type: 'image/png' })]
                })
                onAddToChat?.(designFeedbackBlock(selections), images)
                setSelections([])
                pickerMode(false)
              }}
            >
              Add to chat
            </button>
          </Tooltip>
        </div>
      )}
    </section>
  )
}
