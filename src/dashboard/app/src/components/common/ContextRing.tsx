import type React from 'react'
import { useState } from 'react'
import { t } from '../../i18n'

export interface ContextRingProps {
  percent?: number | null // e.g. 64 or 23; null/undefined means no data -> no ring
  usedTokens?: number | string // raw token count; Dev passes integer strings
  maxTokens?: number | string // raw context window size
  modelMax?: number // model maximum, only when the CLI grants less
  className?: string
}

function compactTokens(value: number | string): string {
  const tokens = Number(value)
  if (tokens < 1000) return `${tokens}`
  if (tokens < 1_000_000) return `${Math.round(tokens / 1000)}K`
  return `${Number((tokens / 1_000_000).toFixed(2))}M`
}

export const ContextRing: React.FC<ContextRingProps> = ({
  percent,
  usedTokens,
  maxTokens,
  modelMax,
  className = '',
}) => {
  const [showPopover, setShowPopover] = useState(false)

  // No data -> no ring (never a fake number)
  if (percent === undefined || percent === null || Number.isNaN(percent)) {
    return null
  }

  const clamped = Math.min(100, Math.max(0, percent))
  const r = 7
  const circumference = 2 * Math.PI * r

  let strokeColor = 'var(--app-accent, #6366f1)'
  let textColorClass = 'text-app-accent'
  if (clamped >= 80) {
    strokeColor = '#f43f5e'
    textColorClass = 'text-rose-500'
  } else if (clamped >= 60) {
    strokeColor = '#f59e0b'
    textColorClass = 'text-amber-400'
  }

  return (
    // biome-ignore lint/a11y/noNoninteractiveElementInteractions: Hover y foco muestran información de contexto; no es una acción por clic.
    <div
      role="note"
      className={`relative inline-flex items-center gap-1.5 cursor-default select-none ${className}`}
      onMouseEnter={() => setShowPopover(true)}
      onMouseLeave={() => setShowPopover(false)}
      onFocus={() => setShowPopover(true)}
      onBlur={() => setShowPopover(false)}
      // biome-ignore lint/a11y/noNoninteractiveTabindex: El foco permite consultar el tooltip con teclado sin convertir el indicador en acción.
      tabIndex={0}
      aria-label={t('Context window usage: {pct}%', { pct: String(clamped) })}
    >
      {/* Anillo de 18 px */}
      <svg
        className="w-[18px] h-[18px] -rotate-90 flex-shrink-0"
        viewBox="0 0 20 20"
        aria-hidden="true"
      >
        {/* Track */}
        <circle
          cx="10"
          cy="10"
          r={r}
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          className="text-app-muted/20"
        />
        {clamped > 0 && (
          <circle
            cx="10"
            cy="10"
            r={r}
            fill="none"
            stroke={strokeColor}
            strokeWidth="2"
            strokeLinecap="round"
            strokeDasharray={`${(clamped / 100) * circumference} ${circumference}`}
          />
        )}
      </svg>

      {/* No number under 50%, a short mono 62% from 50% */}
      {clamped >= 50 && (
        <span className={`font-mono text-[11px] font-medium leading-none ${textColorClass}`}>
          {Math.round(clamped)}%
        </span>
      )}

      {/* Hover / Focus Popover */}
      {showPopover && (
        <div
          role="tooltip"
          className="absolute right-0 bottom-full mb-2 w-56 p-3 rounded-control bg-app-surface border border-app shadow-2xl text-app z-50 animate-in fade-in zoom-in-95 duration-100"
        >
          <div className="flex items-baseline justify-between gap-3 font-mono">
            {usedTokens != null && maxTokens != null && (
              <span className="text-xs">{`${compactTokens(usedTokens)} / ${compactTokens(maxTokens)}`}</span>
            )}
            <span className={`text-sm font-semibold ${textColorClass}`}>
              {Math.round(clamped)}%
            </span>
          </div>
          <div className="mt-2 h-1.5 rounded-full bg-app-elevated overflow-hidden">
            <div
              className="h-full rounded-full transition-[width] duration-300"
              style={{
                width: `${clamped}%`,
                minWidth: clamped > 0 ? 4 : 0,
                background: strokeColor,
              }}
            />
          </div>
          {modelMax != null && (
            <div className="mt-2 flex justify-between gap-3 text-[11px] text-app-muted">
              <span>{t('Model max')}</span>
              <span className="font-mono">{compactTokens(modelMax)}</span>
            </div>
          )}

          {clamped >= 80 && (
            <div className="mt-2 pt-1.5 border-t border-app/60 text-[11px] font-medium text-amber-400">
              {t('Start a new session or compact')}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
