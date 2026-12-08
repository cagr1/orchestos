import { ExternalLink, RotateCw } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { getPreviewUrl, savePreviewUrl } from '@/api/projects'
import { Tooltip } from '@/components/ui/tooltip'
import { localPreviewUrl } from '../../../../../preview/local-url'
import { normalizePreviewUrl, previewUrlKey } from './preview-url'

export function DevPreviewPanel({
  projectId,
  active = true,
}: {
  projectId: string
  active?: boolean
}) {
  const [url, setUrl] = useState(() =>
    normalizePreviewUrl(localStorage.getItem(previewUrlKey(projectId)) ?? ''),
  )
  const [input, setInput] = useState(url ?? '')
  const [invalid, setInvalid] = useState(false)
  const [revision, setRevision] = useState(0)
  const [status, setStatus] = useState<{ text: string; error?: boolean } | null>(null)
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
        <Tooltip content="Reload">
          <button
            type="button"
            aria-label="Reload"
            disabled={!url}
            onClick={() => setRevision((value) => value + 1)}
            className="p-1 rounded-control text-app-muted hover:text-app hover:bg-app-surface disabled:opacity-50"
          >
            <RotateCw className="w-3.5 h-3.5" />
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
          key={revision}
          title="Preview"
          src={url}
          className="flex-1 w-full border-0 bg-white"
        />
      ) : (
        <div className="flex flex-1 items-center justify-center p-6 text-sm text-app-muted">
          {!status && 'Run your dev server in the terminal and enter its URL above'}
        </div>
      )}
    </section>
  )
}
