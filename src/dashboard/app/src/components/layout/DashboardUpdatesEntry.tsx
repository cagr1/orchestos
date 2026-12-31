import { RefreshCw } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import {
  type DashboardBuildResponse,
  getDashboardBuild,
  staleBuild,
  updateDashboard,
  waitForDashboardRestart,
} from '../../api/dashboardBuild'
import { t } from '../../i18n'
import { Banner, BannerAction, BannerActions, BannerDescription, BannerTitle } from '../ui/banner'

function updateAvailable(info: DashboardBuildResponse | null): info is DashboardBuildResponse {
  return Boolean(info && (info.behind > 0 || staleBuild(info)))
}

export function DashboardUpdatesNotice({
  info,
  dismissed,
  onDismiss,
  updating,
  error,
  onUpdate,
}: {
  info: DashboardBuildResponse | null
  dismissed: boolean
  onDismiss: () => void
  updating: boolean
  error: string | null
  onUpdate: () => void
}) {
  if (!updateAvailable(info)) return null
  if (dismissed && !updating && !error) return null
  const title = info.version ? `OrchestOS ${info.version} ${t('available')}` : t('Update available')
  const detail = error ?? (info.update.safe ? null : info.update.reason)
  return (
    <div
      data-dashboard-update-entry
      className="fixed bottom-24 left-4 z-[60] w-80 max-w-[calc(100vw-2rem)] rounded-control bg-app-surface shadow-2xl"
    >
      <Banner
        status="info"
        dismissible={!updating}
        dismissLabel={t('Dismiss')}
        onDismiss={onDismiss}
        open
      >
        <BannerTitle>{title}</BannerTitle>
        {detail && (
          <BannerDescription>
            <span role={error ? 'alert' : undefined} className="break-words">
              {t(detail)}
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
            {updating ? t('Updating…') : t('Update')}
          </BannerAction>
        </BannerActions>
      </Banner>
    </div>
  )
}

export function DashboardUpdatesEntry() {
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
        const result = await getDashboardBuild(controller.signal)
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
  }, [])

  async function update() {
    if (operation.current) return
    const controller = new AbortController()
    operation.current = controller
    setUpdating(true)
    setError(null)
    try {
      const { startedAt, log } = await updateDashboard(controller.signal)
      const restarted = await waitForDashboardRestart(startedAt, controller.signal)
      if (controller.signal.aborted) return
      if (restarted) {
        window.location.reload()
        return
      }
      setError(t('Dashboard did not return. Log: {log}', { log }))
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
