import { Globe, RefreshCw, SquareTerminal } from 'lucide-react'
import type React from 'react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Tooltip } from '@/components/ui/tooltip'
import type { SessionStatus } from '../../types/orchestos'
import { ProviderLogo } from '../common/ProviderLogos'
import { CliUpdatesEntry } from './CliUpdatesEntry'
import { DevServersEntry, type DevServersProps } from './DevServersEntry'

export interface CliQuotaInfo {
  id: string
  name: string
  quota5h: number | null // null if no data
  reset5h?: string
  countdown5h?: string
  quotaWeekly: number | null
  resetWeekly?: string
  resetCredits?: { available: number; nextExpiresAt: number | null } | null
  missingData?: string
  wiringWarning?: string
}

export function quotaTone(remaining: number | null): 'normal' | 'warning' | 'error' {
  if (remaining === null) return 'normal'
  const used = 100 - remaining
  if (used > 80) return 'error'
  if (used >= 60) return 'warning'
  return 'normal'
}

export function formatReset(epochSeconds: number | null): string | undefined {
  if (epochSeconds === null || epochSeconds * 1000 <= Date.now()) return undefined
  const date = new Date(epochSeconds * 1000)
  const hours = (epochSeconds * 1000 - Date.now()) / 3_600_000
  const format = new Intl.DateTimeFormat(undefined, {
    ...(hours > 24 ? { weekday: 'short', month: 'short', day: 'numeric' } : {}),
    hour: 'numeric',
    minute: 'numeric',
  })
  return `resets ${format.format(date)}`
}

export function formatCountdown(epochSeconds: number | null): string | undefined {
  if (epochSeconds === null) return undefined
  const remainingSeconds = epochSeconds - Date.now() / 1000
  if (remainingSeconds <= 0) return undefined
  const remainingMinutes = Math.ceil(remainingSeconds / 60)
  const days = Math.floor(remainingMinutes / 1_440)
  const hours = Math.floor((remainingMinutes % 1_440) / 60)
  const minutes = remainingMinutes % 60
  if (days > 0) return `${days}D ${hours}h`
  if (hours > 0) return `${hours}h ${minutes}m`
  return `${remainingMinutes}m`
}

export function formatCreditExpiry(epochSeconds: number | null): string | undefined {
  if (epochSeconds === null) return undefined
  const hours = Math.max(0, (epochSeconds - Date.now() / 1000) / 3600)
  return `expires in ${hours >= 24 ? `${Math.floor(hours / 24)}d` : `${Math.ceil(hours)}h`}`
}

export function mapQuotas(status: SessionStatus | null): CliQuotaInfo[] {
  return (status?.clis ?? [])
    .filter((cli) => cli.functional && cli.quotaSource)
    .map((cli) => {
      const windows = cli.rateLimits?.windows ?? []
      const fiveHour = windows.find((window) => window.windowMinutes === 300)
      const weekly = windows.find((window) => window.windowMinutes === 10080)
      const isStale = (window: typeof fiveHour) => {
        if (!window || window.resetsAt === null || window.resetsAt * 1000 > Date.now()) return false
        const observedAt = Date.parse(window.observedAt ?? cli.observedAt ?? '')
        return !Number.isFinite(observedAt) || observedAt < window.resetsAt * 1000
      }
      const remaining = (window: typeof fiveHour) => {
        if (!window) return null
        if (isStale(window)) return null
        if (window.resetsAt !== null && window.resetsAt * 1000 <= Date.now()) return 100
        return Math.max(0, window.remainingPct ?? 100 - window.usedPct)
      }
      const staleWindow = [fiveHour, weekly].find(isStale)
      const observedAt = Date.parse(staleWindow?.observedAt ?? cli.observedAt ?? '')
      const ageMinutes = Math.max(0, Math.floor((Date.now() - observedAt) / 60_000))
      const age =
        ageMinutes < 60
          ? `${ageMinutes} min`
          : ageMinutes < 1440
            ? `${Math.floor(ageMinutes / 60)} h`
            : `${Math.floor(ageMinutes / 1440)} d`
      return {
        id: cli.id,
        name: cli.label,
        quota5h: remaining(fiveHour),
        reset5h: formatReset(fiveHour?.resetsAt ?? null),
        countdown5h: formatCountdown(fiveHour?.resetsAt ?? null),
        quotaWeekly: remaining(weekly),
        resetWeekly: formatCountdown(weekly?.resetsAt ?? null),
        resetCredits: cli.id === 'codex' ? cli.rateLimits?.resetCredits : undefined,
        missingData: staleWindow
          ? Number.isFinite(observedAt)
            ? `no data since ${age}`
            : 'no data, date unknown'
          : undefined,
        wiringWarning:
          cli.statuslineWired === false
            ? 'Claude statusLine is not routed through OrchestOS'
            : undefined,
      }
    })
}

interface ShellStatusBarProps {
  status?: SessionStatus | null
  refreshing?: boolean
  onRefresh?: () => void
  /** Presente solo en Dev: muestra el botón Terminal. */
  onToggleTerminal?: () => void
  terminalOpen?: boolean
  onTogglePreview?: () => void
  previewOpen?: boolean
  servers?: DevServersProps
}

export const ShellStatusBar: React.FC<ShellStatusBarProps> = ({
  status: incomingStatus,
  refreshing = false,
  onRefresh,
  onToggleTerminal,
  terminalOpen = false,
  onTogglePreview,
  previewOpen = false,
  servers,
}) => {
  const [hasUpdates, setHasUpdates] = useState(false)
  const [activeCliId, setActiveCliId] = useState<string | null>(null)
  const [status, setStatus] = useState<SessionStatus | null>(incomingStatus ?? null)
  const [, setNow] = useState(Date.now())
  const panelRef = useRef<HTMLDivElement>(null)

  useEffect(() => setStatus(incomingStatus ?? null), [incomingStatus])

  useEffect(() => {
    const interval = window.setInterval(() => setNow(Date.now()), 60_000)
    return () => window.clearInterval(interval)
  }, [])

  const quotas = mapQuotas(status)

  // Close floating panel on outside click and Escape key
  useLayoutEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setActiveCliId(null)
      }
    }

    const handleClickOutside = (e: MouseEvent) => {
      if (panelRef.current && !panelRef.current.contains(e.target as Node)) {
        setActiveCliId(null)
      }
    }

    if (activeCliId) {
      document.addEventListener('keydown', handleKeyDown)
      document.addEventListener('mousedown', handleClickOutside)
    }

    return () => {
      document.removeEventListener('keydown', handleKeyDown)
      document.removeEventListener('mousedown', handleClickOutside)
    }
  }, [activeCliId])

  const activeCli = quotas.find((c) => c.id === activeCliId)
  const fiveHourTone = quotaTone(activeCli?.quota5h ?? null)
  const weeklyTone = quotaTone(activeCli?.quotaWeekly ?? null)

  return (
    <footer
      className={`${quotas.length === 0 && !onToggleTerminal && !onTogglePreview && !hasUpdates ? 'hidden' : 'flex'} h-7 border-t border-app bg-app-bg px-3 items-center justify-between select-none text-xs flex-shrink-0 z-30 relative font-mono`}
    >
      {/* Functional CLIs with a quota source */}
      <div className="flex items-center gap-4">
        {quotas.map((cli) => {
          const hasData = cli.quota5h !== null || cli.quotaWeekly !== null
          const remaining = hasData ? (cli.quota5h ?? cli.quotaWeekly ?? 0) : null
          const pct = remaining === null ? null : Math.round(100 - remaining)
          const tone = quotaTone(remaining)

          return (
            <Tooltip
              content={`${cli.name}: ${hasData ? `${pct}% ${cli.quota5h === null ? 'weekly' : '5-hour'} quota used` : (cli.missingData ?? 'No quota limits reported')}${hasData && cli.missingData ? ` · ${cli.missingData}` : ''}${cli.wiringWarning ? ` · ${cli.wiringWarning}` : ''}`}
              key={cli.id}
            >
              <button
                type="button"
                data-quota-cli={cli.id}
                onClick={() => setActiveCliId(activeCliId === cli.id ? null : cli.id)}
                className={`flex items-center gap-1.5 py-0.5 px-1 rounded-control transition-colors ${
                  activeCliId === cli.id
                    ? 'bg-app-elevated border border-app text-app'
                    : 'hover:bg-app-surface/60 text-app-muted hover:text-app'
                }`}
              >
                <ProviderLogo id={cli.id} size={14} className="w-3.5 h-3.5 flex-shrink-0" />
                <div className="w-12 h-1 bg-app-elevated rounded-pill overflow-hidden flex-shrink-0">
                  {hasData && (
                    <div
                      className={`h-full ${tone === 'error' ? 'bg-app-error' : tone === 'warning' ? 'bg-orange-500' : 'bg-emerald-400'} rounded-pill transition-all`}
                      data-quota-tone={tone}
                      style={{ width: `${pct}%` }}
                    />
                  )}
                </div>
                <span
                  className={`text-[11px] ${tone === 'error' ? 'text-app-error' : tone === 'warning' ? 'text-orange-400' : 'text-app-muted'}`}
                  data-quota-tone={tone}
                >
                  {hasData ? `${pct}%` : '—'}
                </span>
                {cli.countdown5h && (
                  <span className="text-[11px] text-app-muted"> {cli.countdown5h}</span>
                )}
              </button>
            </Tooltip>
          )
        })}
        {quotas.length > 0 && onRefresh && (
          <Tooltip content="Refresh usage">
            <button
              type="button"
              onClick={onRefresh}
              disabled={refreshing}
              className="p-1 rounded-control text-app-muted hover:text-app hover:bg-app-surface/60 transition-colors disabled:opacity-50"
              aria-label="Refresh usage"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            </button>
          </Tooltip>
        )}
      </div>

      <div className="ml-auto flex items-center">
        {servers && <DevServersEntry key={servers.projectId} {...servers} />}
        <CliUpdatesEntry onVisibilityChange={setHasUpdates} />
        {onTogglePreview && (
          <Tooltip content="Browser">
            <button
              type="button"
              data-preview-toggle
              onClick={onTogglePreview}
              aria-pressed={previewOpen}
              aria-label="Browser"
              className={`${hasUpdates ? '' : 'ml-auto '}flex items-center p-1 rounded-control transition-colors ${
                previewOpen
                  ? 'bg-app-elevated border border-app text-app'
                  : 'hover:bg-app-surface/60 text-app-muted hover:text-app'
              }`}
            >
              <Globe className="w-3.5 h-3.5" />
            </button>
          </Tooltip>
        )}
        {onToggleTerminal && (
          <Tooltip content="Terminal (Ctrl+`)">
            <button
              type="button"
              data-terminal-toggle
              onClick={onToggleTerminal}
              aria-pressed={terminalOpen}
              aria-label="Terminal"
              className={`${onTogglePreview || hasUpdates ? '' : 'ml-auto '}flex items-center p-1 rounded-control transition-colors ${
                terminalOpen
                  ? 'bg-app-elevated border border-app text-app'
                  : 'hover:bg-app-surface/60 text-app-muted hover:text-app'
              }`}
            >
              <SquareTerminal className="w-3.5 h-3.5" />
            </button>
          </Tooltip>
        )}
      </div>

      {/* Floating Detail Panel (above the bar, not clipped) */}
      {activeCli && (
        <div
          ref={panelRef}
          className="absolute left-3 bottom-full mb-1.5 w-64 p-3 rounded-control bg-app-surface border border-app shadow-2xl z-50 text-app animate-in fade-in zoom-in-95 duration-100"
        >
          <div className="flex items-center justify-between pb-2 mb-2 border-b border-app">
            <div className="flex items-center gap-2">
              <ProviderLogo id={activeCli.id} size={16} className="w-4 h-4 flex-shrink-0" />
              <span className="font-semibold text-xs font-sans text-app">{activeCli.name}</span>
            </div>
          </div>
          {(activeCli.missingData || activeCli.wiringWarning) && (
            <div className="text-xs text-app-muted font-sans">
              {activeCli.missingData && <p>{activeCli.missingData}</p>}
              {activeCli.wiringWarning && <p>{activeCli.wiringWarning}</p>}
            </div>
          )}

          {activeCli.quota5h !== null ||
          activeCli.quotaWeekly !== null ||
          (activeCli.resetCredits?.available ?? 0) > 0 ? (
            <div className="space-y-3 font-sans">
              {/* 5-hour quota */}
              {activeCli.quota5h !== null && (
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-app-muted">5-hour</span>
                    <div className="flex items-center gap-1.5 font-mono text-[11px]">
                      <span
                        className={`font-semibold ${fiveHourTone === 'error' ? 'text-app-error' : fiveHourTone === 'warning' ? 'text-orange-400' : 'text-app'}`}
                        data-quota-tone={fiveHourTone}
                      >
                        {Math.round(100 - activeCli.quota5h)}%
                      </span>
                      <span className="text-app-muted">·</span>
                      <span className="text-app-muted text-[10px]">{activeCli.reset5h}</span>
                    </div>
                  </div>
                  <div className="w-full h-1 bg-app-elevated rounded-pill overflow-hidden">
                    <div
                      className={`h-full ${fiveHourTone === 'error' ? 'bg-app-error' : fiveHourTone === 'warning' ? 'bg-orange-500' : 'bg-emerald-400'} rounded-pill`}
                      data-quota-tone={fiveHourTone}
                      style={{ width: `${Math.round(100 - activeCli.quota5h)}%` }}
                    />
                  </div>
                </div>
              )}

              {/* Weekly quota */}
              {activeCli.quotaWeekly !== null && (
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-app-muted">Weekly</span>
                    <div className="flex items-center gap-1.5 font-mono text-[11px]">
                      <span
                        className={`font-semibold ${weeklyTone === 'error' ? 'text-app-error' : weeklyTone === 'warning' ? 'text-orange-400' : 'text-app'}`}
                        data-quota-tone={weeklyTone}
                      >
                        {Math.round(100 - activeCli.quotaWeekly)}%
                      </span>
                      <span className="text-app-muted">·</span>
                      <span className="text-app-muted text-[10px]">{activeCli.resetWeekly}</span>
                    </div>
                  </div>
                  <div className="w-full h-1 bg-app-elevated rounded-pill overflow-hidden">
                    <div
                      className={`h-full ${weeklyTone === 'error' ? 'bg-app-error' : weeklyTone === 'warning' ? 'bg-orange-500' : 'bg-emerald-400'} rounded-pill`}
                      data-quota-tone={weeklyTone}
                      style={{ width: `${Math.round(100 - activeCli.quotaWeekly)}%` }}
                    />
                  </div>
                </div>
              )}
              {(activeCli.resetCredits?.available ?? 0) > 0 && (
                <div className="flex items-center justify-between text-xs">
                  <span className="text-app-muted">Reset credits</span>
                  <div className="flex items-center gap-1.5 font-mono text-[11px]">
                    <span className="font-semibold text-app">
                      {activeCli.resetCredits?.available}
                    </span>
                    {activeCli.resetCredits?.nextExpiresAt != null && (
                      <>
                        <span className="text-app-muted">·</span>
                        <span className="text-app-muted text-[10px]">
                          {formatCreditExpiry(activeCli.resetCredits.nextExpiresAt)}
                        </span>
                      </>
                    )}
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="hidden" aria-hidden="true" />
          )}
        </div>
      )}
    </footer>
  )
}
