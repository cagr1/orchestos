import { RefreshCw } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import {
  type DashboardBuildResponse,
  getDashboardBuild,
  staleBuild,
  updateDashboard,
  waitForDashboardRestart,
} from '../../api/dashboardBuild'
import { Banner, BannerAction, BannerActions, BannerDescription, BannerTitle } from '../ui/banner'

function updateAvailable(info: DashboardBuildResponse | null): info is DashboardBuildResponse {
  return Boolean(info && (info.behind > 0 || staleBuild(info)))
}

type Language = 'en' | 'es'

export function DashboardUpdatesNotice({
  info,
  language,
  dismissed,
  onDismiss,
  updating,
  error,
  onUpdate,
}: {
  info: DashboardBuildResponse | null
  language: Language
  dismissed: boolean
  onDismiss: () => void
  updating: boolean
  error: string | null
  onUpdate: () => void
}) {
  if (!updateAvailable(info)) return null
  if (dismissed && !updating && !error) return null
  const es = language === 'es'
  const title = info.version
    ? `OrchestOS ${info.version} ${es ? 'disponible' : 'available'}`
    : es
      ? 'Actualización disponible'
      : 'Update available'
  const detail = error ?? (info.update.safe ? null : info.update.reason)
  return (
    <div
      data-dashboard-update-entry
      className="fixed right-4 top-14 z-[60] w-80 max-w-[calc(100vw-2rem)] rounded-control bg-app-surface shadow-2xl [body:has([data-task-detail])_&]:right-[calc(min(620px,55vw)+1rem)]"
    >
      <Banner
        status="info"
        dismissible={!updating}
        dismissLabel={es ? 'Cerrar' : 'Dismiss'}
        onDismiss={onDismiss}
        open
      >
        <BannerTitle>{title}</BannerTitle>
        {detail && (
          <BannerDescription>
            <span role={error ? 'alert' : undefined} className="break-words">
              {detail}
            </span>
          </BannerDescription>
        )}
        <BannerActions>
          <BannerAction
            disabled={!info.update.safe || updating}
            leadingIcon={updating ? RefreshCw : undefined}
            className={updating ? 'motion-safe:[&_svg]:animate-spin' : undefined}
            onClick={onUpdate}
          >
            {updating ? (es ? 'Actualizando…' : 'Updating…') : es ? 'Actualizar' : 'Update'}
          </BannerAction>
        </BannerActions>
      </Banner>
    </div>
  )
}

export function DashboardUpdatesEntry({ language }: { language: Language }) {
  const [info, setInfo] = useState<DashboardBuildResponse | null>(null)
  const [dismissedKey, setDismissedKey] = useState<string | null>(null)
  const [updating, setUpdating] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const operation = useRef<AbortController | null>(null)
  // Dismissing hides this version only; a newer one shows the notice again.
  const key = info ? `${info.version ?? ''}:${info.headCommit ?? ''}:${info.behind}` : null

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
      setError(
        language === 'es'
          ? `El dashboard no volvió. Log: ${log}`
          : `Dashboard did not return. Log: ${log}`,
      )
    } catch (cause) {
      if (controller.signal.aborted) return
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
      dismissed={key !== null && key === dismissedKey}
      onDismiss={() => {
        setDismissedKey(key)
        setError(null)
      }}
      updating={updating}
      error={error}
      onUpdate={() => void update()}
    />
  )
}
