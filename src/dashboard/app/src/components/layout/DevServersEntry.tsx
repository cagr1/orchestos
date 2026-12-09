import { ExternalLink, ScrollText, Server, Square } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Tooltip } from '@/components/ui/tooltip'

export interface DevServer {
  id: string
  command: string
  code: number | null
  url?: string
  port?: number
}
export interface DevServersProps {
  entries: DevServer[]
  projectId: string
  onOpen: (server: DevServer) => void
  onLogs: (server: DevServer) => void
}
export function DevServersEntry({ entries, projectId, onOpen, onLogs }: DevServersProps) {
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState<DevServer[]>([])
  const root = useRef<HTMLDivElement>(null)
  const generation = useRef(0)
  const close = useCallback(() => {
    generation.current++
    setOpen(false)
    setBusy([])
  }, [])
  useEffect(() => {
    if (!open) return
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close()
    }
    const outside = (event: MouseEvent) => {
      if (!root.current?.contains(event.target as Node)) close()
    }
    document.addEventListener('keydown', key)
    document.addEventListener('mousedown', outside)
    return () => {
      document.removeEventListener('keydown', key)
      document.removeEventListener('mousedown', outside)
    }
  }, [open, close])
  useEffect(
    () => () => {
      generation.current++
    },
    [],
  )
  const running = entries.filter(
    (entry) => entry.code === null && !busy.some((row) => row.id === entry.id),
  )
  if (!running.length && !busy.length) return null
  const label = [
    running.length
      ? `${running.length} ${running.length === 1 ? 'server' : 'servers'}${
          running.some((row) => row.port !== undefined)
            ? ` · ${running
                .filter((row) => row.port !== undefined)
                .map((row) => `:${row.port}`)
                .join(' ')}`
            : ''
        }`
      : '',
    ...busy.map((row) => `:${row.port} busy`),
  ]
    .filter(Boolean)
    .join(' · ')
  async function stop(server: DevServer) {
    const current = generation.current
    const response = await fetch(
      `/api/dev-processes/${encodeURIComponent(server.id)}/stop?project=${encodeURIComponent(projectId)}`,
      { method: 'POST' },
    )
    if (!response.ok) return
    const result = (await response.json()) as { portFree: boolean }
    if (current === generation.current && result.portFree === false)
      setBusy((rows) => (rows.some((row) => row.id === server.id) ? rows : [...rows, server]))
  }
  return (
    <div ref={root} className="relative ml-auto">
      <button
        type="button"
        data-dev-servers-entry
        aria-label={label}
        title={label}
        onClick={() => (open ? close() : setOpen(true))}
        className="flex items-center gap-1.5 py-0.5 px-1 rounded-control transition-colors hover:bg-app-surface/60 text-app-muted hover:text-app"
      >
        <Server className="w-3.5 h-3.5" />
        {running.length + busy.length}
      </button>
      {open && (
        <div className="absolute right-0 bottom-full mb-1.5 w-64 p-3 rounded-control bg-app-surface border border-app shadow-2xl z-50 text-app animate-in fade-in zoom-in-95 duration-100">
          {running.map((server) => (
            <div key={server.id} className="flex items-center gap-1">
              <span className="min-w-0 flex-1 truncate font-mono text-xs">{server.command}</span>
              {server.port !== undefined && <span>:{server.port}</span>}
              <Tooltip content="Open">
                <button
                  type="button"
                  aria-label="Open"
                  disabled={!server.url}
                  onClick={() => {
                    onOpen(server)
                    close()
                  }}
                  className="p-1 rounded-control text-app-muted hover:text-app hover:bg-app-surface/60 transition-colors disabled:opacity-50"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                </button>
              </Tooltip>
              <Tooltip content="Logs">
                <button
                  type="button"
                  aria-label="Logs"
                  onClick={() => {
                    onLogs(server)
                    close()
                  }}
                  className="p-1 rounded-control text-app-muted hover:text-app hover:bg-app-surface/60 transition-colors disabled:opacity-50"
                >
                  <ScrollText className="w-3.5 h-3.5" />
                </button>
              </Tooltip>
              <Tooltip content="Stop">
                <button
                  type="button"
                  aria-label="Stop"
                  onClick={() => {
                    void stop(server).catch(() => {})
                  }}
                  className="p-1 rounded-control text-app-muted hover:text-app hover:bg-app-surface/60 transition-colors disabled:opacity-50"
                >
                  <Square className="w-3.5 h-3.5" />
                </button>
              </Tooltip>
            </div>
          ))}
          {busy.map((server) => (
            <div key={server.id} className="flex items-center gap-1">
              <span className="min-w-0 flex-1 truncate font-mono text-xs">{server.command}</span>
              <span className="text-app-error">:{server.port} still busy</span>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
