import {
  Check,
  ChevronRight,
  CircleAlert,
  FilePen,
  FileText,
  Globe,
  Pause,
  Search,
  Terminal,
  Wrench,
  X,
} from 'lucide-react'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { type ReactNode, useRef, useState } from 'react'
import {
  ThinkingSteps,
  ThinkingStepsContent,
  ThinkingStepsHeader,
} from '@/components/ui/thinking-steps'
import { Tooltip } from '@/components/ui/tooltip'
import { typeClass, useSize } from '@/lib/size-context'
import { blockEnter } from '@/lib/springs'
import type { TimelineStep } from '../../api/chat'
import { t, tx } from '../../i18n'
import { ActivityGlyph, type GlyphVerb } from './ActivityGlyph'
import {
  buildTurnActivity,
  classifyTurnActivity,
  currentGroupCount,
  lastSentence,
  previewShotName,
  summarizeTools,
  toolCategory,
  toolFailed,
  toolLabel,
} from './activity'
import { latestAgentActivity } from './agentActivity'
import { ThreadMarkdown } from './ThreadMarkdown'
import { TurnShots } from './TurnShots'
import { formatDuration, formatElapsed, parseDbTime } from './thinking'

interface TurnActivityProps {
  projectId?: string | null
  projectPath?: string
  steps: TimelineStep[]
  live?: { elapsed: string; hasLiveText?: boolean; textLength?: number }
  /** Duración del turno terminado. */
  workedMs?: number
  /** La respuesta que se escribe en vivo: va tras la actividad y antes de la línea de estado. */
  children?: ReactNode
  /** El turno terminado no dejó texto de respuesta: la última narración ocupa su sitio. */
  answerMissing?: boolean
  failed?: boolean
  /** El turno acaba de terminar a la vista: el ✓ entra con movimiento. */
  fresh?: boolean
  defaultOpen?: boolean
}

const toolIcons = {
  commands: Terminal,
  edits: FilePen,
  reads: FileText,
  searches: Search,
  web: Globe,
  other: Wrench,
}

function Reasoning({ text, durationMs }: { text: string; durationMs: number }) {
  return (
    <ThinkingSteps defaultOpen={false} className="-mx-3 w-full">
      <ThinkingStepsHeader className="whitespace-nowrap text-app-muted">
        <span>
          {durationMs > 0
            ? tx('Thought for {duration}', {
                duration: <span className="tabular-nums">{formatDuration(durationMs)}</span>,
              })
            : t('Thought')}
        </span>
      </ThinkingStepsHeader>
      <ThinkingStepsContent className="whitespace-pre-wrap break-words text-app-muted">
        {text}
      </ThinkingStepsContent>
    </ThinkingSteps>
  )
}

function ToolRow({ step }: { step: TimelineStep }) {
  const Icon = toolIcons[toolCategory(step.tool)]
  const target = toolLabel(step)
  const failed = toolFailed(step)
  const row = (
    <span
      data-tool-step=""
      data-tool-status={failed ? 'failed' : 'done'}
      className="flex min-w-0 flex-1 items-center gap-2 text-xs text-app-muted"
    >
      <Icon className="h-3.5 w-3.5 shrink-0 text-app-accent" />
      {target ? (
        <Tooltip content={target}>
          <span className="min-w-0 flex-1 truncate font-mono">{target}</span>
        </Tooltip>
      ) : (
        <span className="min-w-0 flex-1 truncate font-mono">{target}</span>
      )}
      {(step.durationMs ?? 0) >= 1000 && (
        <span className="shrink-0 tabular-nums">{formatDuration(step.durationMs)}</span>
      )}
      {failed && (
        <Tooltip content={t('Failed')}>
          <span
            className="flex shrink-0 items-center text-app-error"
            role="img"
            aria-label={t('Failed')}
          >
            <X className="h-3 w-3" />
          </span>
        </Tooltip>
      )}
    </span>
  )
  return (
    <>
      {step.output ? (
        <details className="min-w-0 py-1">
          <summary className="flex cursor-pointer list-none [&::-webkit-details-marker]:hidden">
            {row}
          </summary>
          <pre className="mt-1 max-h-60 overflow-auto whitespace-pre-wrap break-words bg-app-surface p-2 font-mono text-xs leading-5 text-app-muted">
            {step.output}
          </pre>
        </details>
      ) : (
        <div className="py-1">{row}</div>
      )}
    </>
  )
}

// Sin salida ni latido en este margen, la fila se queda quieta.
const RECENT_MS = 10_000
const openTransition = { duration: 0.18, ease: [0.16, 1, 0.3, 1] as const }

function recentActivity(steps: TimelineStep[]): boolean {
  const last = Math.max(
    latestAgentActivity(steps)?.lastActivity ?? 0,
    ...steps.map((step) => parseDbTime(step.createdAt) || 0),
  )
  return Date.now() - last < RECENT_MS
}

function Chevron({ open }: { open: boolean }) {
  return (
    <ChevronRight
      aria-hidden="true"
      className={`size-3.5 shrink-0 transition-transform motion-reduce:transition-none ${open ? 'rotate-90' : ''}`}
    />
  )
}

function LiveStep({
  activity: { verb, target, waiting, extra, state },
  count,
  elapsed,
  recent,
  toggle,
}: {
  activity: ReturnType<typeof classifyTurnActivity>
  count?: string
  elapsed: string
  recent: boolean
  toggle?: { open: boolean; onToggle: () => void }
}) {
  const path = !count && (verb === 'Reading' || verb === 'Editing') ? target : undefined
  const label = count ? undefined : (path?.split('/').at(-1) ?? target)
  const BlockIcon = verb === 'Paused' ? Pause : X
  const reducedMotion = useReducedMotion()
  const moves = reducedMotion === false
  const pulse = state === 'active' && recent && moves
  return (
    <motion.div
      data-thread-working=""
      data-pulse={pulse ? '' : undefined}
      animate={{ opacity: pulse ? [1, 0.55, 1] : 1 }}
      transition={
        pulse ? { duration: 1.6, ease: 'easeInOut', repeat: Infinity } : { duration: 0.12 }
      }
      className="flex min-w-0 items-center gap-2 py-1.5 text-sm text-app-muted"
    >
      {state === 'active' && (
        <ActivityGlyph key={verb} verb={verb as GlyphVerb} animate={moves && recent} />
      )}
      {state === 'blocked' && (
        <BlockIcon aria-hidden="true" className="size-3.5 shrink-0 text-app-muted" />
      )}
      <Tooltip content={path} forceOpen={path ? undefined : false}>
        <span
          aria-live="polite"
          aria-atomic="true"
          className="min-w-0 truncate text-app-accent"
          title={path}
          tabIndex={path ? 0 : undefined}
        >
          <motion.span
            key={verb}
            initial={moves ? { opacity: 0 } : false}
            animate={{ opacity: 1 }}
            transition={{ duration: 0.12, ease: 'easeOut' }}
          >
            {waiting ?? t(verb)}
            {count && ` ${count}`}
            {label && (
              <>
                {' '}
                · <code aria-hidden={path ? true : undefined}>{label}</code>
              </>
            )}
            {path && <span className="sr-only">{path}</span>}
          </motion.span>
        </span>
      </Tooltip>
      {!count && extra > 0 && <span className="shrink-0 tabular-nums">+{extra}</span>}
      <span className="shrink-0 tabular-nums">{elapsed}</span>
      {toggle && (
        <button
          type="button"
          data-turn-toggle=""
          aria-expanded={toggle.open}
          aria-label={t('Activity')}
          onClick={toggle.onToggle}
          className="shrink-0 rounded-control p-0.5 hover:text-app"
        >
          <Chevron open={toggle.open} />
        </button>
      )}
    </motion.div>
  )
}

export function TurnActivity({
  steps,
  live,
  children,
  projectId,
  projectPath,
  workedMs,
  answerMissing,
  failed,
  fresh,
  defaultOpen = false,
}: TurnActivityProps) {
  const all = buildTurnActivity(steps, { pending: Boolean(live) })
  const fallback =
    !live && answerMissing ? all.findLast((segment) => segment.kind === 'text') : undefined
  const segments = all.filter((segment) => segment !== fallback)
  const activity = classifyTurnActivity(steps, {
    pending: Boolean(live),
    hasLiveText: live?.hasLiveText,
    projectPath,
  })
  const idle = activity.verb === 'Paused' ? latestAgentActivity(steps) : null
  const elapsed =
    idle?.openCommands === 0 ? formatElapsed(Date.now() - idle.lastActivity) : live?.elapsed
  // Los primeros pasos pueden venir de una reconexión, incluso si el turno acaba de empezar.
  const [mountedSeqs] = useState(() => new Set(segments.map((segment) => segment.seq)))
  const [open, setOpen] = useState(defaultOpen)
  const textAt = useRef({ length: 0, at: 0 })
  const textLength = live?.textLength ?? 0
  if (textLength !== textAt.current.length) textAt.current = { length: textLength, at: Date.now() }
  const reducedMotion = useReducedMotion()
  const answerType = typeClass('subtitle', useSize().variant === 'compact' ? 'compact' : 'default')
  const toggle = () => setOpen((value) => !value)
  const narration = segments.findLast((segment) => segment.kind === 'text')
  const shots = steps.flatMap((step) => {
    const shot = step.tool?.endsWith('preview_screenshot') ? previewShotName(step.output) : null
    return shot ? [shot] : []
  })
  const count =
    activity.state === 'active' && !activity.waiting && activity.verb !== 'Writing'
      ? activity.verb === 'Thinking'
        ? undefined
        : currentGroupCount(segments, activity.verb)
      : undefined
  const ResultIcon = failed ? CircleAlert : Check
  return (
    <div className="space-y-1 select-text" data-turn-activity="">
      {!live && segments.length > 0 && (
        <button
          type="button"
          data-turn-toggle=""
          aria-expanded={open}
          onClick={toggle}
          className="flex items-center gap-2 py-1 text-sm tabular-nums text-app-muted hover:text-app"
        >
          <motion.span
            data-turn-result={failed ? 'failed' : 'done'}
            initial={fresh && !reducedMotion ? { opacity: 0 } : false}
            animate={{ opacity: 1 }}
            transition={{ duration: 0.15, ease: 'easeOut' }}
            className="flex shrink-0"
          >
            <ResultIcon aria-hidden="true" className="size-3.5" />
          </motion.span>
          {workedMs !== undefined ? (
            <span data-turn-worked="">
              {t(activity.verb)} {formatElapsed(workedMs)}
            </span>
          ) : (
            <span>{t('Activity')}</span>
          )}
          <Chevron open={open} />
        </button>
      )}
      {elapsed !== undefined && (
        <LiveStep
          activity={activity}
          count={count}
          elapsed={elapsed}
          recent={Date.now() - textAt.current.at < RECENT_MS || recentActivity(steps)}
          toggle={segments.length > 0 ? { open, onToggle: toggle } : undefined}
        />
      )}
      <AnimatePresence initial={false}>
        {open && segments.length > 0 && (
          <motion.div
            data-turn-details=""
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={reducedMotion ? { duration: 0 } : openTransition}
            className="space-y-1 overflow-hidden"
          >
            {segments.map((segment) => {
              // La clave es el primer paso del bloque: un texto que se inserta antes no remonta lo que ya se ve.
              const enters = Boolean(live && !mountedSeqs.has(segment.seq))
              return (
                <motion.div
                  key={segment.seq}
                  initial={enters && !reducedMotion ? { opacity: 0 } : false}
                  animate={{ opacity: 1 }}
                  transition={blockEnter}
                  data-block-enter={enters ? 'animate' : 'static'}
                >
                  {segment.kind === 'reasoning' && <Reasoning {...segment} />}
                  {segment.kind === 'text' && (
                    <div className={answerType}>
                      <ThreadMarkdown text={segment.text} streaming={false} />
                    </div>
                  )}
                  {segment.kind === 'tools' && (
                    <ThinkingSteps
                      defaultOpen={false}
                      className="-mx-3 w-full"
                      data-thread-tools=""
                      data-tool-count={segment.items.length}
                      data-tool-failed={segment.summary.failed}
                    >
                      <ThinkingStepsHeader>
                        <span className="text-app-muted">{summarizeTools(segment.summary)}</span>
                        {(segment.summary.added > 0 || segment.summary.removed > 0) && (
                          <span className="ml-2 font-mono">
                            <span className="text-emerald-400 [[data-diff-palette=colorblind]_&]:text-sky-400">
                              +{segment.summary.added}
                            </span>{' '}
                            <span className="text-rose-400 [[data-diff-palette=colorblind]_&]:text-orange-400">
                              −{segment.summary.removed}
                            </span>
                          </span>
                        )}
                      </ThinkingStepsHeader>
                      <ThinkingStepsContent>
                        {segment.items.map((step) => (
                          <ToolRow key={step.seq} step={step} />
                        ))}
                      </ThinkingStepsContent>
                    </ThinkingSteps>
                  )}
                </motion.div>
              )
            })}
          </motion.div>
        )}
      </AnimatePresence>
      {live && !open && !live.hasLiveText && narration?.kind === 'text' && (
        <p data-turn-narration="" className={`line-clamp-2 text-app ${answerType}`}>
          {lastSentence(narration.text)}
        </p>
      )}
      {projectId && shots.length > 0 && <TurnShots projectId={projectId} names={shots} />}
      {fallback?.kind === 'text' && (
        <div data-turn-fallback="" className={answerType}>
          <ThreadMarkdown text={fallback.text} streaming={false} />
        </div>
      )}
      {children}
    </div>
  )
}
