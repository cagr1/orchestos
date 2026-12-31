import { Check, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { usePrefersReducedMotion } from '@/hooks/use-prefers-reduced-motion'
import { msg, t } from '../../i18n'
import { amplitude, formatClock, smoothLevel } from '../../lib/dictation-audio'
import type { Dictation, DictationState } from '../../lib/use-dictation'

const WIDTH = 300
const HEIGHT = 28
const STRANDS = [
  { waves: 3, speed: 1, scale: 1, opacity: 0.9 },
  { waves: 4.5, speed: -1.4, scale: 0.75, opacity: 0.55 },
  { waves: 6, speed: 1.9, scale: 0.55, opacity: 0.35 },
  { waves: 2, speed: -0.7, scale: 0.85, opacity: 0.25 },
]
const METER = [1, 2, 3, 4, 5, 6, 7, 8]
const iconButton = 'p-1 rounded-control text-app-muted hover:text-app hover:bg-app-elevated/60'

function Waveform({ getLevel, reduced }: { getLevel: () => number; reduced: boolean }) {
  const paths = useRef<(SVGPathElement | null)[]>([])
  const bars = useRef<(HTMLSpanElement | null)[]>([])
  useEffect(() => {
    const envelope = new Array<number>(48).fill(0)
    let level = 0
    let previous = performance.now()
    let sampled = previous
    let frame = 0
    const draw = (now: number) => {
      level = smoothLevel(level, amplitude(getLevel()), now - previous)
      previous = now
      if (now - sampled > 40) {
        sampled = now
        envelope.shift()
        envelope.push(level)
      }
      if (reduced) {
        const lit = Math.ceil(level * METER.length - 0.05)
        bars.current.forEach((bar, index) => {
          if (bar) bar.style.opacity = index < lit ? '1' : '0.2'
        })
      } else {
        STRANDS.forEach((strand, index) => {
          let d = ''
          for (let i = 0; i <= 60; i++) {
            const x = i / 60
            const recent = envelope[Math.round(x * (envelope.length - 1))]
            const height =
              (level * 0.7 + recent * 0.3) * strand.scale * Math.sin(Math.PI * x) * (HEIGHT / 2 - 1)
            const y =
              HEIGHT / 2 +
              height * Math.sin(2 * Math.PI * (strand.waves * x + (strand.speed * now) / 1000))
            d += `${i ? 'L' : 'M'}${(x * WIDTH).toFixed(1)} ${y.toFixed(1)}`
          }
          paths.current[index]?.setAttribute('d', d)
        })
      }
      frame = requestAnimationFrame(draw)
    }
    frame = requestAnimationFrame(draw)
    return () => cancelAnimationFrame(frame)
  }, [getLevel, reduced])

  if (reduced)
    return (
      <span aria-hidden="true" data-dictation-meter className="flex items-center gap-0.5">
        {METER.map((step, index) => (
          <span
            key={step}
            ref={(element) => {
              bars.current[index] = element
            }}
            className="h-2 w-1 rounded-full bg-app-accent opacity-20"
          />
        ))}
      </span>
    )
  return (
    <svg
      aria-hidden="true"
      data-dictation-wave
      viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
      preserveAspectRatio="none"
      className="h-7 w-full"
    >
      {STRANDS.map((strand, index) => (
        <path
          key={strand.waves}
          ref={(element) => {
            paths.current[index] = element
          }}
          d={`M0 ${HEIGHT / 2}L${WIDTH} ${HEIGHT / 2}`}
          fill="none"
          stroke="var(--app-accent)"
          strokeWidth={1}
          strokeOpacity={strand.opacity}
          vectorEffect="non-scaling-stroke"
        />
      ))}
    </svg>
  )
}

function Clock({ startedAt }: { startedAt: number }) {
  const [now, setNow] = useState(startedAt)
  useEffect(() => {
    const timer = setInterval(() => setNow(performance.now()), 200)
    return () => clearInterval(timer)
  }, [])
  return (
    <span aria-hidden="true" className="font-mono tabular-nums text-app-muted">
      {formatClock(now - startedAt)}
    </span>
  )
}

const MISSING = { engine: msg('Engine'), model: msg('Model') }

export function DictationBar({
  dictation,
  state,
}: {
  dictation: Dictation
  state: DictationState
}) {
  const reduced = usePrefersReducedMotion()
  if (state.status === 'idle' || state.status === 'requesting') return null
  const dismiss = (
    <button
      type="button"
      aria-label={t('Cancel dictation')}
      onClick={dictation.cancel}
      className={iconButton}
    >
      <X className="w-3.5 h-3.5" />
    </button>
  )
  return (
    <div data-dictation={state.status} className="@container pb-2 text-[11px]">
      <div className="flex flex-wrap items-center gap-2">
        {state.status === 'listening' && (
          <>
            <span role="status" className="text-app">
              {t('Listening')}
            </span>
            <Clock startedAt={state.startedAt} />
            <div className="order-last flex basis-full items-center @md:order-none @md:basis-0 @md:grow">
              <Waveform getLevel={dictation.getLevel} reduced={reduced} />
            </div>
            <span className="ml-auto flex items-center gap-1">
              {dismiss}
              <button
                type="button"
                aria-label={t('Confirm dictation')}
                onClick={() => void dictation.confirm()}
                className={iconButton}
              >
                <Check className="w-3.5 h-3.5 text-app-accent" />
              </button>
            </span>
          </>
        )}
        {state.status === 'transcribing' && (
          <>
            <span role="status" className="flex-1 text-app-muted">
              {t('Transcribing')}
            </span>
            {dismiss}
          </>
        )}
        {state.status === 'error' && (
          <>
            <span role="alert" className="flex-1 text-app-error">
              {t(state.message)}
            </span>
            <Button variant="ghost" size="sm" onClick={() => void dictation.start()}>
              {t('Retry')}
            </Button>
            {dismiss}
          </>
        )}
        {state.status === 'setup' && (
          <>
            <span className="text-app">{t('Setup')}</span>
            <span
              role="status"
              className="flex-1 text-app-muted"
              title={state.info.install.message}
            >
              {state.info.install.state === 'running'
                ? t('Installing')
                : state.info.install.state === 'failed'
                  ? t('Install failed')
                  : state.info.missing.map((item) => MISSING[item]).join(', ')}
            </span>
            {state.info.canInstall ? (
              <Button
                variant="primary"
                size="sm"
                disabled={state.info.install.state === 'running'}
                onClick={() => void dictation.install()}
              >
                {t('Install')}
              </Button>
            ) : (
              <span className="font-mono text-app">{state.info.requirement}</span>
            )}
            {dismiss}
          </>
        )}
      </div>
    </div>
  )
}
