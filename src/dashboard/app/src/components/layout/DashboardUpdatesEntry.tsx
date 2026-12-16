import { CircleArrowUp, RefreshCw } from 'lucide-react'
import { motion, useReducedMotion } from 'motion/react'
import { useEffect, useRef, useState } from 'react'
import { spring } from '@/lib/springs'
import {
  type DashboardBuildResponse,
  getDashboardBuild,
  staleBuild,
  updateDashboard,
  waitForDashboardRestart,
} from '../../api/dashboardBuild'
import { Button } from '../ui/button'

function updateAvailable(info: DashboardBuildResponse | null): info is DashboardBuildResponse {
  return Boolean(info && (info.behind > 0 || staleBuild(info)))
}

type Language = 'en' | 'es'

export function DashboardUpdatesNotice({
  info,
  language,
  open,
  onOpenChange,
  updating,
  error,
  onUpdate,
}: {
  info: DashboardBuildResponse | null
  language: Language
  open: boolean
  onOpenChange: (open: boolean) => void
  updating: boolean
  error: string | null
  onUpdate: () => void
}) {
  const root = useRef<HTMLDivElement>(null)
  const reduceMotion = useReducedMotion()
  const visible = updateAvailable(info)
  useEffect(() => {
    if (!open || !visible) return
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onOpenChange(false)
    }
    const outside = (event: MouseEvent) => {
      if (!root.current?.contains(event.target as Node)) onOpenChange(false)
    }
    document.addEventListener('keydown', key)
    document.addEventListener('mousedown', outside)
    return () => {
      document.removeEventListener('keydown', key)
      document.removeEventListener('mousedown', outside)
    }
  }, [open, visible, onOpenChange])

  if (!visible) return null
  const es = language === 'es'
  const label =
    info.behind > 0 ? `${info.behind} ${es ? 'nuevos' : 'new'}` : es ? 'Reiniciar' : 'Restart'
  return (
    <div ref={root} className="relative">
      <button
        type="button"
        data-dashboard-update-entry
        aria-expanded={open}
        onClick={() => onOpenChange(!open)}
        className="flex items-center gap-1.5 py-0.5 px-1 rounded-control transition-colors hover:bg-app-surface/60 text-app-muted hover:text-app"
      >
        <CircleArrowUp size={14} aria-hidden="true" />
        {label}
      </button>
      {open && (
        <motion.div
          initial={reduceMotion ? false : { opacity: 0, y: 4 }}
          animate={{ opacity: 1, y: 0 }}
          transition={reduceMotion ? { duration: 0 } : spring.fast}
          className="absolute right-0 bottom-full mb-1.5 w-80 max-w-[calc(100vw-1rem)] max-h-[calc(100vh-4rem)] overflow-y-auto p-3 rounded-control bg-app-surface border border-app shadow-2xl z-50 text-app font-sans space-y-3"
        >
          {info.commits.length > 0 && (
            <ul className="space-y-1 text-[11px]">
              {info.commits.map(({ hash, subject }) => (
                <li key={hash} className="flex min-w-0 gap-2">
                  <span className="shrink-0 font-mono">{hash}</span>
                  <span className="truncate" title={subject}>
                    {subject}
                  </span>
                </li>
              ))}
            </ul>
          )}
          <div className="flex items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              disabled={!info.update.safe || updating}
              leadingIcon={updating ? RefreshCw : undefined}
              className={updating ? 'motion-safe:[&_svg]:animate-spin' : undefined}
              onClick={onUpdate}
            >
              {updating ? (es ? 'Actualizando…' : 'Updating…') : es ? 'Actualizar' : 'Update'}
            </Button>
            {!info.update.safe && (
              <p className="truncate text-app-muted text-[11px]" title={info.update.reason}>
                {info.update.reason}
              </p>
            )}
          </div>
          {error && (
            <p role="alert" className="whitespace-pre-wrap break-words text-[11px]">
              {error}
            </p>
          )}
        </motion.div>
      )}
    </div>
  )
}

export function DashboardUpdatesEntry({
  language,
  onVisibilityChange,
}: {
  language: Language
  onVisibilityChange: (visible: boolean) => void
}) {
  const [info, setInfo] = useState<DashboardBuildResponse | null>(null)
  const [open, setOpen] = useState(false)
  const [updating, setUpdating] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const operation = useRef<AbortController | null>(null)
  const visible = updateAvailable(info)

  useEffect(() => onVisibilityChange(visible), [visible, onVisibilityChange])
  useEffect(() => () => operation.current?.abort(), [])
  useEffect(() => {
    const controller = new AbortController()
    async function refresh() {
      if (operation.current) return
      try {
        const result = await getDashboardBuild(controller.signal, language)
        if (!controller.signal.aborted && !operation.current) setInfo(result)
      } catch {
        // Keep the last successful build info while the server is unavailable.
      }
    }
    void refresh()
    const timer = window.setInterval(() => void refresh(), 15_000)
    return () => {
      window.clearInterval(timer)
      controller.abort()
    }
  }, [language])

  async function update() {
    if (operation.current) return
    const controller = new AbortController()
    operation.current = controller
    setUpdating(true)
    setError(null)
    try {
      const { startedAt, log } = await updateDashboard(language, controller.signal)
      const restarted = await waitForDashboardRestart(startedAt, controller.signal)
      if (controller.signal.aborted) return
      if (restarted) {
        window.location.reload()
        return
      }
      setOpen(true)
      setError(
        language === 'es'
          ? `El dashboard no volvió. Log: ${log}`
          : `Dashboard did not return. Log: ${log}`,
      )
    } catch (cause) {
      if (controller.signal.aborted) return
      setOpen(true)
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      operation.current = null
      if (!controller.signal.aborted) setUpdating(false)
    }
  }

  return (
    <DashboardUpdatesNotice
      info={info}
      language={language}
      open={open}
      onOpenChange={setOpen}
      updating={updating}
      error={error}
      onUpdate={() => void update()}
    />
  )
}
