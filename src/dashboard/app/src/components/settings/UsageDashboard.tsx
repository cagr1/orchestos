import { animate, motion } from 'motion/react'
import { type ReactNode, useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Tooltip } from '@/components/ui/tooltip'
import { usePrefersReducedMotion } from '@/hooks/use-prefers-reduced-motion'
import { spring } from '@/lib/springs'
import {
  agentColor,
  byAgent,
  byDay,
  byModel,
  byVendor,
  dayChartStats,
  delta,
  filterRows,
  formatDuration,
  formatTokens,
  formatUsd,
  kpis,
  type UsageDay,
  type UsageRange,
  vendorColor,
  vendorOf,
  weekHourGrid,
  yearActivity,
} from '@/lib/usage-stats'
import type { UsageResponse } from '../../api/settings'
import { getLanguage, t, tn, useLanguage } from '../../i18n'
import { ProviderLogo } from '../common/ProviderLogos'
import { SettingsGroup, SettingsSegmented } from './primitives'

const levels = [
  'bg-app-elevated',
  'bg-app-accent/20 in-data-[theme=carbon]:bg-app-text/20',
  'bg-app-accent/45 in-data-[theme=carbon]:bg-app-text/45',
  'bg-app-accent/70 in-data-[theme=carbon]:bg-app-text/70',
  'bg-app-accent in-data-[theme=carbon]:bg-app-text',
]
const focusClass =
  'outline-none focus-visible:ring-2 focus-visible:ring-app-accent focus-visible:ring-offset-1'
type TokenMetric = 'fresh' | 'cache' | 'output'
const tokenValue = (day: UsageDay, metric: TokenMetric) =>
  metric === 'fresh'
    ? day.freshInputTokens
    : metric === 'cache'
      ? day.cacheReadTokens
      : day.outputTokens
const agentSegments = (day: UsageDay) => {
  const byAgentName = new Map<
    string,
    { agent: string; fresh: number; cache: number; output: number }
  >()
  for (const model of day.models) {
    const entry = byAgentName.get(model.agent) ?? {
      agent: model.agent,
      fresh: 0,
      cache: 0,
      output: 0,
    }
    entry.fresh += model.freshInputTokens
    entry.cache += model.cacheReadTokens
    entry.output += model.outputTokens
    byAgentName.set(model.agent, entry)
  }
  return [...byAgentName.values()].sort((a, b) => a.agent.localeCompare(b.agent))
}
const intensity = (value: number, maximum: number) =>
  value === 0 ? 0 : Math.min(4, Math.max(1, Math.ceil((value / Math.max(1, maximum)) * 4)))
const dayDate = (date: string) => new Date(`${date}T12:00:00`)
const shortDate = (date: string) =>
  dayDate(date).toLocaleDateString(getLanguage(), {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  })

const unpricedSuffix = ({ unpriced }: Pick<UsageDay, 'unpriced'>) =>
  unpriced ? t(' + unpriced') : ''
const formatUsageCost = (usd: number, unpriced: boolean) =>
  unpriced ? (usd === 0 ? '—' : `≥ ${formatUsd(usd)}`) : formatUsd(usd)
const runCount = (runs: number) => tn(runs, '{count} run', '{count} runs')
const activitySummary = (day: UsageDay) =>
  `${shortDate(day.date)} · ${runCount(day.runs)} · ${formatUsageCost(day.usd, day.unpriced)}${unpricedSuffix(day)}`

function TokenDetails({ day, metric }: { day: UsageDay; metric: TokenMetric }) {
  return (
    <div className="space-y-2">
      <div className="font-medium">{shortDate(day.date)}</div>
      {agentSegments(day)
        .filter((segment) => segment[metric] > 0)
        .map((segment) => (
          <div key={segment.agent} className="flex items-center justify-between gap-5">
            <span className="flex items-center gap-1">
              <i
                className="size-2 rounded-xs"
                style={{ backgroundColor: agentColor(segment.agent) }}
              />
              {segment.agent}
            </span>
            <span>{formatTokens(segment[metric])}</span>
          </div>
        ))}
      <div className="flex justify-between gap-5 border-t border-current/20 pt-2">
        <span>{t('Total')}</span>
        <span>{formatTokens(tokenValue(day, metric))}</span>
      </div>
    </div>
  )
}

const tokenSummary = (day: UsageDay, metric: TokenMetric) =>
  [
    shortDate(day.date),
    ...agentSegments(day).map((segment) => `${segment.agent} ${formatTokens(segment[metric])}`),
    t('Total {tokens}', { tokens: formatTokens(tokenValue(day, metric)) }),
  ].join(' · ')

type HoverBinding = (
  content: ReactNode,
  label: string,
) => {
  tabIndex: number
  'aria-label': string
  'aria-describedby': string
  onMouseEnter: (event: React.MouseEvent<HTMLElement>) => void
  onMouseLeave: () => void
  onFocus: (event: React.FocusEvent<HTMLElement>) => void
  onBlur: () => void
  onKeyDown: (event: React.KeyboardEvent<HTMLElement>) => void
}

// A single persistent card per chart; measuring the target avoids per-cell tooltip mounts.
function HoverChart({
  children,
  heatmap = false,
}: {
  children: (bind: HoverBinding) => ReactNode
  heatmap?: boolean
}) {
  const id = useId()
  const reduce = usePrefersReducedMotion()
  const card = useRef<HTMLDivElement>(null)
  const [hover, setHover] = useState<{
    content: ReactNode
    x: number
    y: number
    visible: boolean
  } | null>(null)
  const hide = () => setHover((value) => (value ? { ...value, visible: false } : null))
  useEffect(() => {
    const hideOnScroll = () =>
      setHover((value) => (value?.visible ? { ...value, visible: false } : value))
    window.addEventListener('scroll', hideOnScroll, true)
    window.addEventListener('resize', hideOnScroll)
    return () => {
      window.removeEventListener('scroll', hideOnScroll, true)
      window.removeEventListener('resize', hideOnScroll)
    }
  }, [])
  const bind: HoverBinding = (content, label) => {
    const show = (event: React.MouseEvent<HTMLElement> | React.FocusEvent<HTMLElement>) => {
      const rect = event.currentTarget.getBoundingClientRect()
      const width = card.current?.getBoundingClientRect().width || 320
      const height = card.current?.getBoundingClientRect().height || 300
      setHover({
        content,
        visible: true,
        x: Math.max(8, Math.min(rect.left, window.innerWidth - width - 8)),
        y:
          rect.bottom + height + 8 < window.innerHeight
            ? rect.bottom + 8
            : Math.max(8, rect.top - height - 8),
      })
    }
    return {
      tabIndex: 0,
      'aria-label': label,
      'aria-describedby': id,
      onMouseEnter: show,
      onMouseLeave: hide,
      onFocus: show,
      onBlur: hide,
      onKeyDown: (event) => {
        if (event.key === 'Escape') hide()
      },
    }
  }
  return (
    <>
      {children(bind)}
      {createPortal(
        <motion.div
          ref={card}
          id={id}
          role="tooltip"
          data-heatmap-tooltip={heatmap ? '' : undefined}
          aria-hidden={!hover?.visible}
          initial={false}
          animate={{ opacity: hover?.visible ? 1 : 0, x: hover?.x ?? 0, y: hover?.y ?? 0 }}
          transition={
            reduce
              ? { duration: 0 }
              : {
                  x: spring.moderate,
                  y: spring.moderate,
                  opacity: hover?.visible ? spring.fast : spring.fast.exit,
                }
          }
          className="pointer-events-none fixed left-0 top-0 z-50 w-80 max-w-[calc(100vw-16px)] rounded-card border border-app-border bg-app-elevated px-3 py-2 text-xs text-app-text shadow-lg tabular-nums"
        >
          {hover?.content}
        </motion.div>,
        document.body,
      )}
    </>
  )
}

function Legend() {
  return (
    <div className="flex items-center gap-1 text-[10px] text-app-muted">
      <span>{t('less')}</span>
      {levels.map((level) => (
        <span key={level} className={`size-2.5 rounded-xs ${level}`} />
      ))}
      <span>{t('more')}</span>
    </div>
  )
}

function AnnualActivity({
  usage,
  agent,
  now,
}: {
  usage: UsageResponse
  agent: string | null
  now: Date
}) {
  const reduce = usePrefersReducedMotion()
  const scroll = useRef<HTMLDivElement>(null)
  const totalRef = useRef(0)
  const [animatedTotal, setAnimatedTotal] = useState(0)
  const { days, total } = yearActivity(usage.byHour, usage.byDayModel, agent, now)
  const monthStarts = Array.from({ length: 53 }, (_, week) => week).filter(
    (week) => !week || days[week * 7].date.slice(0, 7) !== days[(week - 1) * 7].date.slice(0, 7),
  )
  // El primer mes puede durar una semana y su etiqueta se encima con la siguiente.
  if (monthStarts[1] < 3) monthStarts.shift()
  useEffect(() => {
    if (scroll.current) scroll.current.scrollLeft = scroll.current.scrollWidth
  }, [])
  useEffect(() => {
    if (reduce) {
      totalRef.current = total
      setAnimatedTotal(total)
      return
    }
    const animation = animate(totalRef.current, total, {
      ...spring.slow,
      onUpdate: (value) => {
        totalRef.current = value
        setAnimatedTotal(Math.round(value))
      },
    })
    return () => animation.stop()
  }, [reduce, total])
  return (
    <SettingsGroup>
      <div data-settings-anchor="usage-activity" className="space-y-3 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2">
            <h2 className="font-medium text-app">{t('Yearly activity')}</h2>
            <span data-heatmap-total className="tabular-nums text-app-muted">
              {tn(reduce ? total : animatedTotal, '{count} run', '{count} runs')}
            </span>
          </div>
          <Legend />
        </div>
        <HoverChart heatmap>
          {(bind) => (
            <div className="relative">
              <div ref={scroll} className="overflow-x-auto pb-1">
                <div className="mx-auto max-w-[960px]">
                  <div className="mb-1 grid grid-cols-[repeat(53,minmax(8px,1fr))] gap-[3px] text-[10px] text-app-muted">
                    {Array.from({ length: 53 }, (_, week) => {
                      const day = days[week * 7]
                      return (
                        <span key={day.date}>
                          {monthStarts.includes(week)
                            ? dayDate(day.date).toLocaleDateString(getLanguage(), {
                                month: 'short',
                              })
                            : ''}
                        </span>
                      )
                    })}
                  </div>
                  <div
                    data-heatmap-grid
                    className="grid grid-cols-[repeat(53,minmax(8px,1fr))] gap-[3px]"
                  >
                    {Array.from({ length: 53 }, (_, week) => (
                      <div key={days[week * 7].date} className="flex min-w-0 flex-col gap-[3px]">
                        {days.slice(week * 7, week * 7 + 7).map((day) => (
                          <motion.button
                            key={day.date}
                            type="button"
                            data-heatmap-cell
                            data-date={day.date}
                            initial={reduce ? false : { opacity: 0, scale: 0.6 }}
                            animate={{ opacity: 1, scale: 1 }}
                            transition={
                              reduce
                                ? { duration: 0 }
                                : { ...spring.fast, delay: (week / 52) * spring.slow.duration * 2 }
                            }
                            className={`aspect-square w-full cursor-pointer rounded-[2px] transition-colors hover:ring-1 hover:ring-app-accent in-data-[theme=carbon]:hover:ring-app-text ${focusClass} ${levels[day.runs === 0 ? 0 : day.runs < 2 ? 1 : day.runs < 5 ? 2 : day.runs < 10 ? 3 : 4]}`}
                            {...bind(activitySummary(day), activitySummary(day))}
                          />
                        ))}
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          )}
        </HoverChart>
      </div>
    </SettingsGroup>
  )
}

const escapeRatio = (escaped: number, done: number) =>
  tn(done, '{escaped} of {count} task', '{escaped} of {count} tasks', { escaped })

export function EscapesCard({ rows }: { rows: NonNullable<UsageResponse['escapes']> }) {
  const projects = rows.filter((row) => row.done > 0)
  if (!projects.length) return null
  const escaped = projects.reduce((sum, row) => sum + row.escaped, 0)
  const done = projects.reduce((sum, row) => sum + row.done, 0)
  return (
    <SettingsGroup>
      <div data-settings-anchor="usage-escapes" className="space-y-4 p-4">
        <div className="flex justify-between gap-2">
          <h2 className="text-sm font-medium text-app">{t('Failed after approval')}</h2>
          <span className="text-xs tabular-nums text-app">{escapeRatio(escaped, done)}</span>
        </div>
        {escaped > 0 && (
          <ul className="space-y-2 text-xs tabular-nums text-app-muted">
            {projects
              .filter((row) => row.escaped > 0)
              .map((row) => (
                <li key={row.projectId} className="break-all">
                  <span className="text-app">{row.name}</span> ·{' '}
                  {escapeRatio(row.escaped, row.done)}
                </li>
              ))}
          </ul>
        )}
      </div>
    </SettingsGroup>
  )
}

export function UsageDashboard({
  usage,
  loading,
  error,
}: {
  usage: UsageResponse | null
  loading: boolean
  error: string | null
}) {
  useLanguage()
  const [range, setRange] = useState<UsageRange>('30d')
  const [agent, setAgent] = useState<string | null>(null)
  const [expanded, setExpanded] = useState(false)
  const [tokenMetric, setTokenMetric] = useState<'fresh' | 'cache' | 'output'>('fresh')
  const now = new Date()
  if (loading)
    return (
      <div
        role="status"
        aria-label={t('Loading usage')}
        className="grid grid-cols-2 gap-3 xl:grid-cols-5 motion-safe:animate-pulse"
      >
        {['spend', 'runs', 'input', 'output', 'time'].map((key) => (
          <div key={key} className="h-24 rounded-card bg-app-card p-4">
            <div className="h-3 w-16 rounded-control bg-app-elevated" />
            <div className="mt-4 h-7 w-24 rounded-control bg-app-elevated" />
          </div>
        ))}
      </div>
    )
  if (error)
    return (
      <p role="alert" className="text-xs text-app-muted">
        {error}
      </p>
    )
  if (!usage) return <p className="text-xs text-app-muted">{t('No activity in this period')}</p>
  const { current, previous } = filterRows(usage.byHour, { range, agent, now })
  const totals = kpis(current)
  const before = previous === null ? null : kpis(previous)
  const days = byDay(current, range, now)
  const chart = dayChartStats(days)
  const maxMetric = Math.max(1, ...days.map((day) => tokenValue(day, tokenMetric)))
  const tokensPerDay = days.length
    ? days.reduce((sum, day) => sum + tokenValue(day, tokenMetric), 0) / days.length
    : 0
  const grid = weekHourGrid(current)
  const models = byModel(current)
  // La tabla de agentes ignora el filtro de agente: así se puede pasar de uno a otro.
  const agents = byAgent(filterRows(usage.byHour, { range, agent: null, now }).current).filter(
    (row) => row.inputTokens || row.outputTokens,
  )
  const vendors = byVendor(current).filter((vendor) => Math.round(vendor.share * 100) > 0)
  // 2024-01-01 fue lunes.
  const weekdayNames = (weekday: 'long' | 'narrow') => {
    const format = new Intl.DateTimeFormat(getLanguage(), { weekday })
    return Array.from({ length: 7 }, (_, day) => format.format(new Date(2024, 0, 1 + day)))
  }
  const weekdays = weekdayNames('long')
  const initials = weekdayNames('narrow')
  const metrics = [
    {
      key: 'usd',
      title: t('Spend'),
      value: formatUsageCost(totals.usd, totals.unpriced),
      sub:
        totals.unpriced && totals.avgUsdPerRun > 0
          ? t('At least {cost} per run', { cost: formatUsd(totals.avgUsdPerRun) })
          : t('{cost} per run', {
              cost: formatUsageCost(totals.avgUsdPerRun, totals.unpriced),
            }),
      anchor: 'usage-spend',
    },
    {
      key: 'runs',
      title: t('Runs'),
      value: totals.runs.toLocaleString(getLanguage()),
      sub: tn(totals.turns, '{count} turn', '{count} turns'),
      anchor: 'usage-runs',
    },
    {
      key: 'inputTokens',
      title: t('Input'),
      value: formatTokens(totals.inputTokens),
      sub: t('{pct}% cached', { pct: String(Math.round(totals.cachePct)) }),
    },
    {
      key: 'outputTokens',
      title: t('Output'),
      value: formatTokens(totals.outputTokens),
      sub: t('{tokens} per turn', { tokens: formatTokens(totals.outputPerTurn) }),
    },
    {
      key: 'activeMs',
      title: t('Agent time'),
      value: `~${formatDuration(totals.activeMs)}`,
      sub: t('estimated'),
    },
  ] as const
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3 text-xs text-app-muted">
          <span>
            {t('{date} – today', {
              date: dayDate(days[0].date).toLocaleDateString(getLanguage(), {
                day: 'numeric',
                month: 'short',
              }),
            })}
          </span>
          {agent && (
            <button
              type="button"
              onClick={() => setAgent(null)}
              aria-label={t('Clear agent filter')}
              className={`rounded-control bg-app-elevated px-2 py-1 text-app ${focusClass}`}
            >
              {t('Agent')}: {agent} ×
            </button>
          )}
        </div>
        <SettingsSegmented<UsageRange>
          value={range}
          onChange={setRange}
          ariaLabel={t('Usage period')}
          options={[
            { value: '7d', label: '7 d' },
            { value: '30d', label: '30 d' },
            { value: '90d', label: '90 d' },
            { value: 'all', label: t('All') },
          ]}
        />
      </div>
      {current.length === 0 ? (
        <p className="py-6 text-sm text-app-muted">{t('No activity in this period')}</p>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 xl:grid-cols-5 [&>section>div]:h-full">
            {metrics.map((metric) => {
              const change =
                metric.key === 'usd' && (totals.unpriced || before?.unpriced)
                  ? null
                  : delta(totals[metric.key], before?.[metric.key] ?? null)
              return (
                <SettingsGroup key={metric.key}>
                  <div
                    data-settings-anchor={'anchor' in metric ? metric.anchor : undefined}
                    className="space-y-2 p-4"
                  >
                    <div className="text-xs text-app-muted">{metric.title}</div>
                    <div className="text-2xl font-semibold tracking-tight tabular-nums text-app">
                      {metric.value}
                    </div>
                    <div
                      data-settings-anchor={metric.key === 'usd' ? 'usage-average' : undefined}
                      className="text-[11px] tabular-nums text-app-muted"
                    >
                      {metric.key === 'usd' && totals.unpriced ? (
                        <Tooltip content={t('Some runs have no known price')}>
                          <button type="button" className={focusClass}>
                            {metric.sub}
                          </button>
                        </Tooltip>
                      ) : (
                        metric.sub
                      )}
                    </div>
                    {change !== null && (
                      <div className="min-h-4 text-[10px] tabular-nums text-app-muted">
                        {`${change < 0 ? '↓' : '↑'} ${t('{pct}% vs. previous period', { pct: Math.abs(change).toFixed(0) })}`}
                      </div>
                    )}
                  </div>
                </SettingsGroup>
              )
            })}
          </div>
          <div className="grid gap-4 xl:grid-cols-2 [&>section>div]:flex-1">
            <SettingsGroup>
              <div className="space-y-4 p-4">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-sm font-medium text-app">{t('Tokens per day')}</h2>
                  <SettingsSegmented<TokenMetric>
                    value={tokenMetric}
                    onChange={setTokenMetric}
                    ariaLabel={t('Token metric')}
                    options={[
                      { value: 'fresh', label: t('Input') },
                      { value: 'cache', label: t('Cache') },
                      { value: 'output', label: t('Output') },
                    ]}
                  />
                </div>
                <div className="flex flex-wrap gap-x-3 gap-y-1 text-[10px] text-app-muted">
                  {agents.map((row) => (
                    <span key={row.agent} className="flex items-center gap-1">
                      <i
                        className="size-2 rounded-xs"
                        style={{ backgroundColor: agentColor(row.agent) }}
                      />
                      {row.agent}
                    </span>
                  ))}
                </div>
                <HoverChart>
                  {(bind) => (
                    <div className="flex h-44 gap-2">
                      <div className="flex w-10 shrink-0 flex-col justify-between text-right text-[10px] tabular-nums text-app-muted">
                        <span>{formatTokens(maxMetric)}</span>
                        <span>{formatTokens(maxMetric / 2)}</span>
                        <span>0</span>
                      </div>
                      <div className="relative flex h-full min-w-0 flex-1 gap-0.5">
                        <div
                          aria-hidden
                          className="pointer-events-none absolute inset-x-0 top-0 border-t border-app/50"
                        />
                        <div
                          aria-hidden
                          className="pointer-events-none absolute inset-x-0 top-1/2 border-t border-app/50"
                        />
                        <div
                          aria-hidden
                          className="pointer-events-none absolute inset-x-0 bottom-0 border-t border-app/50"
                        />
                        {days.map((day) => (
                          <button
                            type="button"
                            key={day.date}
                            className={`relative flex h-full min-w-0 flex-1 flex-col-reverse ${focusClass}`}
                            {...bind(
                              <TokenDetails day={day} metric={tokenMetric} />,
                              tokenSummary(day, tokenMetric),
                            )}
                          >
                            {agentSegments(day)
                              .filter((segment) => segment[tokenMetric] > 0)
                              .map((segment, index, segments) => (
                                <span
                                  key={segment.agent}
                                  className={index === segments.length - 1 ? 'rounded-t-xs' : ''}
                                  style={{
                                    height: `${(segment[tokenMetric] / maxMetric) * 100}%`,
                                    backgroundColor: agentColor(segment.agent),
                                  }}
                                />
                              ))}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </HoverChart>
                <div className="flex justify-between text-[10px] text-app-muted">
                  <span>{shortDate(days[0].date)}</span>
                  <span>{shortDate(days[days.length - 1].date)}</span>
                </div>
                <p className="text-xs tabular-nums text-app-muted">
                  {t('{active} of {total} active days · {tokens}/day', {
                    active: chart.activeDays,
                    total: days.length,
                    tokens: formatTokens(tokensPerDay),
                  })}
                </p>
              </div>
            </SettingsGroup>
            <SettingsGroup>
              <div className="space-y-4 p-4">
                <h2 className="text-sm font-medium text-app">{t('When they work')}</h2>
                <HoverChart>
                  {(bind) => (
                    <div className="overflow-x-auto">
                      <div className="mx-auto min-w-72 max-w-[480px] space-y-1">
                        <div className="flex gap-1 text-[10px] text-app-muted">
                          <span className="w-4 shrink-0" />
                          <div className="grid flex-1 grid-cols-24 gap-1">
                            {Array.from({ length: 24 }, (_, hour) => (
                              <span key={String(hour)}>{hour % 6 === 0 ? hour : ''}</span>
                            ))}
                          </div>
                        </div>
                        {grid.cells.map((row, day) => (
                          <div key={weekdays[day]} className="flex items-center gap-1">
                            <span className="w-4 shrink-0 text-[10px] text-app-muted">
                              {initials[day]}
                            </span>
                            <div className="grid flex-1 grid-cols-24 gap-1">
                              {row.map((cell) => {
                                const label = t(
                                  '{day} {from}–{to} h · {runs} · {tokens} tokens · {cost} · ~{time}',
                                  {
                                    day: weekdays[day],
                                    from: String(cell.hour),
                                    to: String(cell.hour + 1),
                                    runs: runCount(cell.runs),
                                    tokens: formatTokens(cell.tokens),
                                    cost: `${formatUsageCost(cell.usd, cell.unpriced)}${unpricedSuffix(cell)}`,
                                    time: formatDuration(cell.activeMs),
                                  },
                                )
                                return (
                                  <button
                                    key={cell.hour}
                                    type="button"
                                    className={`aspect-square rounded-xs ${focusClass} ${levels[intensity(cell.tokens, grid.max?.tokens ?? 0)]}`}
                                    {...bind(label, label)}
                                  />
                                )
                              })}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </HoverChart>
                <div className="mx-auto flex w-full max-w-[480px] flex-wrap justify-between gap-2">
                  <Legend />
                  <span className="text-[10px] text-app-muted">
                    {grid.max
                      ? t('Most active: {day} {hour} h', {
                          day: weekdays[grid.max.day].slice(0, 3),
                          hour: String(grid.max.hour),
                        })
                      : t('No activity')}
                  </span>
                </div>
              </div>
            </SettingsGroup>
          </div>
        </>
      )}
      <AnnualActivity usage={usage} agent={agent} now={now} />
      <EscapesCard rows={usage.escapes ?? []} />
      {current.length > 0 && (
        <div className="grid gap-4 xl:grid-cols-2 [&>section>div]:flex-1">
          <SettingsGroup>
            <div data-settings-anchor="usage-models" className="space-y-4 p-4">
              <h2 className="text-sm font-medium text-app">{t('Models')}</h2>
              <div className="flex h-2 overflow-hidden rounded-control bg-app-elevated" aria-hidden>
                {vendors.map((vendor) => (
                  <div
                    key={vendor.vendor}
                    style={{
                      width: `${vendor.share * 100}%`,
                      backgroundColor: vendorColor(vendor.vendor),
                    }}
                  />
                ))}
              </div>
              <div className="flex flex-wrap gap-x-3 gap-y-1 text-[10px] tabular-nums text-app-muted">
                {vendors.map((vendor) => (
                  <span key={vendor.vendor} className="flex items-center gap-1">
                    <i
                      className="size-2 rounded-xs"
                      style={{ backgroundColor: vendorColor(vendor.vendor) }}
                    />
                    {t(vendor.vendor)} {Math.round(vendor.share * 100)} %
                  </span>
                ))}
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs tabular-nums">
                  <thead className="text-[10px] text-app-muted">
                    <tr>
                      {[t('Model'), t('Input'), t('Output'), t('Runs'), t('Spend')].map((label) => (
                        <th key={label} className="px-1 py-2 font-normal">
                          {label}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {(expanded ? models : models.slice(0, 6)).map((model) => (
                      <tr key={model.model} className="text-app-muted">
                        <td className="max-w-44 px-1 py-2">
                          <div className="flex items-center gap-1.5">
                            <ProviderLogo
                              id={vendorOf(model.model)}
                              className="size-3.5 shrink-0"
                            />
                            <span className="break-all font-mono text-app">{model.model}</span>
                          </div>
                          <div className="mt-1 h-1 rounded-control bg-app-elevated">
                            <div
                              className="h-full rounded-control"
                              style={{
                                width: `${model.share * 100}%`,
                                backgroundColor: vendorColor(vendorOf(model.model)),
                              }}
                            />
                          </div>
                        </td>
                        <td className="px-1 py-2">{formatTokens(model.inputTokens)}</td>
                        <td className="px-1 py-2">{formatTokens(model.outputTokens)}</td>
                        <td className="px-1 py-2">{model.runs}</td>
                        <td
                          className="whitespace-nowrap px-1 py-2 text-app"
                          title={model.unpriced ? t('Unknown cost') : undefined}
                        >
                          {formatUsageCost(model.usd, model.unpriced)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {models.length > 6 && (
                <button
                  type="button"
                  onClick={() => setExpanded(!expanded)}
                  aria-expanded={expanded}
                  className={`w-full rounded-control bg-app-elevated py-2 text-xs text-app-muted ${focusClass}`}
                >
                  {expanded ? t('Show less') : t('{count} more', { count: models.length - 6 })}
                </button>
              )}
            </div>
          </SettingsGroup>
          <SettingsGroup>
            <div className="space-y-4 p-4">
              <h2 className="text-sm font-medium text-app">{t('Agents')}</h2>
              <div className="overflow-x-auto">
                <div className="min-w-80">
                  <div className="grid grid-cols-[minmax(90px,1fr)_48px_48px_60px] gap-2 px-2 py-2 text-[10px] text-app-muted">
                    <span>{t('Agent')}</span>
                    <span>{t('Input')}</span>
                    <span>{t('Output')}</span>
                    <span>{t('Time')}</span>
                  </div>
                  {agents.map((row) => (
                    <button
                      type="button"
                      key={row.agent}
                      aria-pressed={row.agent === agent}
                      onClick={() => setAgent(agent === row.agent ? null : row.agent)}
                      className={`grid w-full grid-cols-[minmax(90px,1fr)_48px_48px_60px] items-center gap-2 rounded-control px-2 py-3 text-left text-xs tabular-nums text-app-muted transition-colors hover:bg-app-elevated ${focusClass} ${agent === row.agent ? 'bg-app-elevated ring-1 ring-app-accent/40' : ''}`}
                    >
                      <span>
                        <span className="inline-flex items-center gap-1.5 text-app">
                          <i
                            className="size-2 rounded-full"
                            style={{ backgroundColor: agentColor(row.agent) }}
                          />
                          {row.agent}
                        </span>
                        <span className="mt-1 block h-1 rounded-control bg-app-elevated">
                          <span
                            className="block h-full rounded-control"
                            style={{
                              width: `${row.share * 100}%`,
                              backgroundColor: agentColor(row.agent),
                            }}
                          />
                        </span>
                      </span>
                      <span>{formatTokens(row.inputTokens)}</span>
                      <span>{formatTokens(row.outputTokens)}</span>
                      <span>~{formatDuration(row.activeMs)}</span>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </SettingsGroup>
        </div>
      )}
    </div>
  )
}
