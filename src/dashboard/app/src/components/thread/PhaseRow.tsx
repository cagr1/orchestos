import { Check } from 'lucide-react'
import { useReducedMotion } from 'motion/react'
import { roleColorVar } from '@/lib/roleColors'
import { cn } from '@/lib/utils'
import { msg, t } from '../../i18n'
import { ActivityGlyph, type GlyphVerb } from './ActivityGlyph'
import type { PhaseItem } from './phaseItems'

const GLYPH: Record<PhaseItem['phase'], GlyphVerb> = {
  executor: msg('Working') as 'Working',
  checks: msg('Running') as 'Running',
  reviewer: msg('Reading') as 'Reading',
}

/** USO.80 — Executor › Checks › Reviewer; la activa lleva el color del rol que actúa. */
export function PhaseRow({ items }: { items: readonly PhaseItem[] }) {
  const reduced = useReducedMotion()
  return (
    <ol
      data-phase-row
      aria-label={t('Phases')}
      className="flex flex-wrap items-center gap-1.5 text-xs"
    >
      {items.map((item, index) => {
        const color = item.color ? roleColorVar(item.color) : 'var(--app-text-muted)'
        return (
          <li key={item.phase} className="flex items-center gap-1.5">
            {index > 0 && (
              <span aria-hidden="true" className="text-app-muted opacity-50">
                ›
              </span>
            )}
            <span
              data-phase={item.phase}
              data-phase-state={item.state}
              aria-current={item.state === 'active' ? 'step' : undefined}
              style={
                item.state === 'active'
                  ? ({
                      '--phase-color': color,
                      backgroundColor: 'color-mix(in srgb, var(--phase-color) 12%, transparent)',
                    } as React.CSSProperties)
                  : undefined
              }
              className={cn(
                'flex items-center gap-1.5 rounded-control px-2 py-1 text-app-muted [&>svg]:text-[color:var(--phase-color)]',
                item.state === 'future' && 'opacity-45',
                item.state === 'done' && 'opacity-80',
                item.state === 'skipped' && 'line-through opacity-45',
                item.state === 'active' && 'text-app',
              )}
            >
              {item.state === 'active' && (
                <ActivityGlyph verb={GLYPH[item.phase]} animate={reduced === false} />
              )}
              {item.state === 'done' && <Check aria-hidden="true" className="size-3.5" />}
              {t(item.label)}
              {item.who && <span className="text-app-muted tabular-nums">· {item.who}</span>}
            </span>
          </li>
        )
      })}
    </ol>
  )
}
