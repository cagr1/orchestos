import { formatTokens, formatUsd } from '@/lib/usage-stats'
import { cn } from '@/lib/utils'
import type { TaskAttemptSpend } from '@/types/orchestos'
import { t } from '../../i18n'

/** What the task spent and in which attempts; dollars only when every attempt reported them. */
export function TaskSpend({ attempts }: { attempts: TaskAttemptSpend[] }) {
  if (!attempts.length) return null
  const priced = attempts.every(({ usd }) => usd !== null)
  const amount = (attempt: TaskAttemptSpend) => (priced ? (attempt.usd ?? 0) : attempt.tokens)
  const format = (value: number) => (priced ? formatUsd(value) : `${formatTokens(value)} tokens`)
  const total = attempts.reduce((sum, attempt) => sum + amount(attempt), 0)
  const max = Math.max(...attempts.map(amount))
  const failed = attempts.filter((a) => a.failed).reduce((sum, a) => sum + amount(a), 0)
  const share = total ? Math.round((failed / total) * 100) : 0
  const [only] = attempts
  if (attempts.length === 1 && only && !(priced && only.reviewUsd > 0))
    return (
      <p data-task-spend className="text-xs text-app-muted tabular-nums">
        {format(total)}
      </p>
    )
  return (
    <details data-task-spend>
      <summary className="cursor-pointer text-xs text-app-muted tabular-nums">
        {[
          format(total),
          attempts.length > 1 ? t('{count} attempts', { count: attempts.length }) : null,
          share ? t('{pct}% failed', { pct: String(share) }) : null,
        ]
          .filter(Boolean)
          .join(' · ')}
      </summary>
      <ol className="mt-2 space-y-1 text-xs text-app-muted tabular-nums">
        {attempts.map((attempt, index) => (
          <li key={attempt.runId} className="flex items-center gap-2">
            <span className="w-5 shrink-0 text-right">{index + 1}</span>
            <span className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-app-hover">
              <span
                className={cn(
                  'block h-full rounded-full',
                  attempt.failed ? 'bg-app-error' : 'bg-app-success',
                )}
                style={{ width: `${max ? (amount(attempt) / max) * 100 : 0}%` }}
              />
            </span>
            <span className="shrink-0">
              {format(amount(attempt))}
              {priced &&
                attempt.reviewUsd > 0 &&
                ` · ${t('review {cost}', { cost: formatUsd(attempt.reviewUsd) })}`}
            </span>
          </li>
        ))}
      </ol>
    </details>
  )
}
