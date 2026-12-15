import { FilePen, FileText, Globe, Search, Terminal, Wrench, X } from 'lucide-react'
import { motion, useReducedMotion } from 'motion/react'
import { type ReactNode, useEffect, useRef, useState } from 'react'
import {
  ThinkingSteps,
  ThinkingStepsContent,
  ThinkingStepsHeader,
} from '@/components/ui/thinking-steps'
import { Tooltip } from '@/components/ui/tooltip'
import { blockEnter } from '@/lib/springs'
import type { TimelineStep } from '../../api/chat'
import {
  buildTurnActivity,
  previewShotName,
  summarizeTools,
  toolCategory,
  toolLabel,
} from './activity'
import { ThreadMarkdown } from './ThreadMarkdown'
import { formatDuration, formatElapsed } from './thinking'

interface TurnActivityProps {
  projectId?: string | null
  steps: TimelineStep[]
  live?: { elapsed: string; activity?: string }
  /** Duración del turno terminado. */
  workedMs?: number
  /** La respuesta que se escribe en vivo: va tras la actividad y antes de la línea de estado. */
  children?: ReactNode
}

const toolIcons = {
  commands: Terminal,
  edits: FilePen,
  reads: FileText,
  searches: Search,
  web: Globe,
  other: Wrench,
}

function ActivityPulse() {
  const reducedMotion = useReducedMotion()
  return (
    <span aria-hidden="true" className="inline-flex h-3 shrink-0 items-center gap-px">
      {[4, 7, 11, 8, 5].map((height, index) => (
        <motion.span
          key={height}
          className="w-0.5 rounded-full bg-app-accent motion-reduce:transform-none! motion-reduce:opacity-100!"
          style={{ height }}
          animate={
            reducedMotion === false ? { scaleY: [0.65, 1, 0.65], opacity: [0.55, 1, 0.55] } : {}
          }
          transition={{ duration: 1.1, delay: index * 0.1, ease: 'easeInOut', repeat: Infinity }}
        />
      ))}
    </span>
  )
}

function Reasoning({
  text,
  durationMs,
  active,
  elapsed,
}: {
  text: string
  durationMs: number
  active: boolean
  elapsed?: string
}) {
  const [open, setOpen] = useState(active)
  useEffect(() => setOpen(active), [active])
  return (
    <ThinkingSteps open={open} onOpenChange={setOpen} className="-mx-3 w-full">
      <ThinkingStepsHeader className="whitespace-nowrap">
        <span
          className={active ? 'inline-flex items-center gap-2 text-app-accent' : 'text-app-muted'}
        >
          {active && <ActivityPulse />}
          {active
            ? 'Thinking…'
            : durationMs > 0
              ? `Thought for ${formatDuration(durationMs)}`
              : 'Thought'}
        </span>
        {active && <span className="ml-2 tabular-nums text-app-muted">{elapsed}</span>}
      </ThinkingStepsHeader>
      <ThinkingStepsContent className="whitespace-pre-wrap break-words text-app-muted">
        {text}
      </ThinkingStepsContent>
    </ThinkingSteps>
  )
}

function PreviewShot({ projectId, name }: { projectId: string; name: string }) {
  const [image, setImage] = useState<{ source: string; url: string } | null>(null)
  const source = `/api/projects/${encodeURIComponent(projectId)}/previews/${encodeURIComponent(name)}`
  useEffect(() => {
    const controller = new AbortController()
    let url: string | undefined
    void fetch(source, { signal: controller.signal })
      .then(async (response) => (response.ok ? response.blob() : null))
      .then((blob) => {
        if (!blob || controller.signal.aborted) return
        url = URL.createObjectURL(blob)
        setImage({ source, url })
      })
      .catch(() => {})
    return () => {
      controller.abort()
      if (url) URL.revokeObjectURL(url)
    }
  }, [source])
  return image?.source === source ? (
    <a href={image.url} target="_blank" rel="noopener noreferrer">
      <img
        src={image.url}
        alt="Preview screenshot"
        loading="lazy"
        className="my-2 max-w-full w-[360px] rounded-control border border-app"
      />
    </a>
  ) : null
}

function ToolRow({ step }: { step: TimelineStep }) {
  const Icon = toolIcons[toolCategory(step.tool)]
  const target = toolLabel(step)
  const failed = step.ok === false || (step.exitCode !== null && step.exitCode !== 0)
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
        <Tooltip content="Failed">
          <span
            className="flex shrink-0 items-center text-app-error"
            role="img"
            aria-label="Failed"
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

function LiveStep({ step, elapsed }: { step?: TimelineStep; elapsed: string }) {
  const category = toolCategory(step?.tool ?? null)
  const verb = {
    commands: 'Running',
    edits: 'Editing',
    reads: 'Reading',
    searches: 'Searching',
    web: 'Fetching',
    other: 'Using',
  }[category]
  const target = step ? toolLabel(step) : 'tool'
  const running = step?.type === 'tool_use' && step.ok === null
  return (
    <div className="flex min-w-0 items-center gap-2 py-1.5 text-sm text-app-muted">
      <ActivityPulse />
      <span className="min-w-0 truncate text-app-accent">
        {running ? (
          <>
            {verb} <code>{target}</code>…
          </>
        ) : step?.type === 'text' ? (
          'Writing…'
        ) : (
          'Thinking…'
        )}
      </span>
      <span className="shrink-0 tabular-nums">{elapsed}</span>
    </div>
  )
}

const FRESH_TURN_MS = 3000

export function isFreshTurn(steps: TimelineStep[], now: number): boolean {
  const first = Math.min(...steps.map((step) => Date.parse(step.createdAt)).filter(Number.isFinite))
  return Number.isFinite(first) && now - first < FRESH_TURN_MS
}

export function TurnActivity({ steps, live, children, projectId, workedMs }: TurnActivityProps) {
  const segments = buildTurnActivity(steps, { pending: Boolean(live) })
  const lastStep = [...steps]
    .sort((a, b) => a.seq - b.seq)
    .filter(
      (step) =>
        step.type !== 'notice' && step.type !== 'step_finish' && step.type !== 'agent_activity',
    )
    .at(-1)
  const activeReasoning = Boolean(
    live && !live.activity && lastStep?.type === 'reasoning' && Boolean(lastStep.detail?.trim()),
  )
  // Lo que ya estaba al montar (historial, o un turno retomado) no entra animado: solo lo que llega en vivo.
  // El primer bloque monta junto con el componente, así que un turno recién empezado entra entero.
  const mountedSeqs = useRef(
    new Set(live && isFreshTurn(steps, Date.now()) ? [] : segments.map((segment) => segment.seq)),
  )
  const reducedMotion =
    typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  return (
    <div
      className="space-y-1 select-text"
      data-turn-activity=""
      {...(live
        ? { 'data-thread-working': '', role: 'status', 'aria-live': 'polite' as const }
        : {})}
    >
      {segments.map((segment, index) => {
        const active = Boolean(live && index === segments.length - 1)
        // La clave es el primer paso del bloque: un texto que se inserta antes no remonta lo que ya se ve.
        const enters = Boolean(live && !mountedSeqs.current.has(segment.seq))
        return (
          <motion.div
            key={segment.seq}
            initial={enters && !reducedMotion ? { opacity: 0 } : false}
            animate={{ opacity: 1 }}
            transition={blockEnter}
            data-block-enter={enters ? 'animate' : 'static'}
          >
            {segment.kind === 'reasoning' && (
              <Reasoning {...segment} active={active && activeReasoning} elapsed={live?.elapsed} />
            )}
            {segment.kind === 'text' && <ThreadMarkdown text={segment.text} streaming={false} />}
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
            {/* USO.21 — las capturas de Preview se ven sin desplegar el grupo de herramientas. */}
            {segment.kind === 'tools' &&
              projectId &&
              segment.items.map((step) => {
                const shot = step.tool?.endsWith('preview_screenshot')
                  ? previewShotName(step.output)
                  : null
                return shot && <PreviewShot key={step.seq} projectId={projectId} name={shot} />
              })}
          </motion.div>
        )
      })}
      {children}
      {!live && workedMs !== undefined && workedMs >= 1000 && (
        <div data-turn-worked="" className="py-1 text-sm tabular-nums text-app-muted">
          Worked for {formatElapsed(workedMs)}
        </div>
      )}
      {live?.activity ? (
        <div className="py-1 text-sm tabular-nums text-app-muted">{live.activity}</div>
      ) : (
        live && !activeReasoning && <LiveStep step={lastStep} elapsed={live.elapsed} />
      )}
    </div>
  )
}
