import { ExternalLink, ScrollText, Server, Square } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Tooltip } from '@/components/ui/tooltip'
import { t } from '../../i18n'

export interface DevServer {
  id: string
  command: string
  code: number | null
  url?: string
  port?: number
  project?: string
}
export interface DevServersProps {
  entries: DevServer[]
  projectId: string
  projects: { id: string; name: string }[]
  onOpen: (server: DevServer) => void
  onLogs: (server: DevServer) => void
}
export function groupServers(
  entries: DevServer[],
  projectId: string,
  projects: DevServersProps['projects'],
) {
  return [...projects]
    .sort((a, b) => Number(b.id === projectId) - Number(a.id === projectId))
    .map(({ id, name }) => ({ id, name, servers: entries.filter((entry) => entry.project === id) }))
    .filter((group) => group.servers.length)
}
export function DevServersEntry({ entries, projectId, projects, onOpen, onLogs }: DevServersProps) {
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
  const isBusy = (server: DevServer) => busy.some((row) => row.id === server.id)
  const groups = groupServers(
    [...entries.filter((entry) => entry.code === null && !isBusy(entry)), ...busy],
    projectId,
    projects,
  )
  const shown = groups.flatMap((group) => group.servers)
  const running = shown.filter((server) => !isBusy(server))
  const headed = groups.length > 1 || groups[0]?.id !== projectId
  if (!shown.length) return null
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
    ...shown.filter(isBusy).map((row) => `:${row.port} busy`),
  ]
    .filter(Boolean)
    .join(' · ')
  async function stop(server: DevServer) {
    const current = generation.current
    const response = await fetch(
      `/api/dev-processes/${encodeURIComponent(server.id)}/stop?project=${encodeURIComponent(server.project ?? projectId)}`,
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
        {shown.length}
      </button>
      {open && (
        <div className="absolute right-0 bottom-full mb-1.5 w-64 p-3 rounded-control bg-app-surface border border-app shadow-2xl z-50 max-h-80 overflow-y-auto space-y-2 text-app animate-in fade-in zoom-in-95 duration-100">
          {groups.map((group) => (
            <div key={group.id} data-server-project={group.id}>
              {headed && <div className="truncate text-app-muted text-xs">{group.name}</div>}
              {group.servers.map((server) =>
                isBusy(server) ? (
                  <div key={server.id} className="flex items-center gap-1">
                    <span className="min-w-0 flex-1 truncate font-mono text-xs">
                      {server.command}
                    </span>
                    <span className="text-app-error">
                      {t(':{port} still busy', { port: String(server.port) })}
                    </span>
                  </div>
                ) : (
                  <div key={server.id} className="flex items-center gap-1">
                    <span className="min-w-0 flex-1 truncate font-mono text-xs">
                      {server.command}
                    </span>
                    {server.port !== undefined && <span>:{server.port}</span>}
                    <Tooltip content={t('Open')}>
                      <button
                        type="button"
                        aria-label={t('Open')}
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
                    <Tooltip content={t('Logs')}>
                      <button
                        type="button"
                        aria-label={t('Logs')}
                        onClick={() => {
                          onLogs(server)
                          close()
                        }}
                        className="p-1 rounded-control text-app-muted hover:text-app hover:bg-app-surface/60 transition-colors disabled:opacity-50"
                      >
                        <ScrollText className="w-3.5 h-3.5" />
                      </button>
                    </Tooltip>
                    <Tooltip content={t('Stop')}>
                      <button
                        type="button"
                        aria-label={t('Stop')}
                        onClick={() => {
                          void stop(server).catch(() => {})
                        }}
                        className="p-1 rounded-control text-app-muted hover:text-app hover:bg-app-surface/60 transition-colors disabled:opacity-50"
                      >
                        <Square className="w-3.5 h-3.5" />
                      </button>
                    </Tooltip>
                  </div>
                ),
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
