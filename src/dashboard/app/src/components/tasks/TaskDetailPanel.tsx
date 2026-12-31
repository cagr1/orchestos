import {
  Bot,
  Check,
  Clock,
  Copy,
  Cpu,
  FileOutput,
  GitBranch,
  type LucideIcon,
  Repeat,
  RotateCw,
  Sparkles,
  Tag,
  X,
} from 'lucide-react'
import { motion, useReducedMotion } from 'motion/react'
import { type ReactNode, useEffect, useLayoutEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { spring } from '@/lib/springs'
import { taskReason } from '@/lib/taskReason'
import { removeEscapeScenario } from '../../api/chat'
import { getRun } from '../../api/runs'
import { getLanguage, msg, t } from '../../i18n'
import type { RunItem, TaskItem } from '../../types/orchestos'
import { RunScreenshots } from '../runs/RunScreenshots'
import { resumeNote, taskStatusLabel } from './task-list'

export const TASK_STATUS_DOT: Record<string, string> = {
  done: 'bg-app-success',
  paused: 'bg-app-warning',
  failed: 'bg-app-error',
  failed_permanent: 'bg-app-error',
  running: 'bg-app-accent',
  blocked: 'bg-app-warning',
  pending: 'bg-app-muted',
}

/** Título de la fila y del detalle: `title` o la primera línea de la descripción. */
export function taskTitle(task: Pick<TaskItem, 'title' | 'description'>): string {
  if (task.title) return task.title
  return (task.description ?? '').split('\n')[0] ?? ''
}

function Property({
  icon: Icon,
  label,
  children,
}: {
  icon: LucideIcon
  label: string
  children: ReactNode
}) {
  return (
    <div className="flex items-start gap-2 py-1.5">
      <div className="flex w-28 shrink-0 items-center gap-2 text-[12.5px] text-app-muted">
        <Icon size={14} className="shrink-0" aria-hidden />
        <span>{label}</span>
      </div>
      <div className="min-w-0 flex-1 break-words text-[13px] text-app">{children}</div>
    </div>
  )
}

type Shots = NonNullable<RunItem['screenshots']>

/** Cada fallo lleva su captura al lado; la galería se queda con las demás. */
export function splitShots(run: Pick<RunItem, 'screenshots' | 'scenarios' | 'deadClicks'>) {
  const owned = new Set(
    [...(run.scenarios ?? []), ...(run.deadClicks ?? [])].flatMap(({ shot }) => shot ?? []),
  )
  const all = run.screenshots ?? []
  return {
    owned: all.filter(({ name }) => owned.has(name)),
    rest: all.filter(({ name }) => !owned.has(name)),
  }
}

function FailureShots({ shots, names }: { shots: Shots; names: Array<string | undefined> }) {
  const mine = shots.filter(({ name }) => names.includes(name))
  return mine.length ? (
    <div className="mt-1.5">
      <RunScreenshots screenshots={mine} />
    </div>
  ) : null
}

const SCENARIO_LABELS = { pass: msg('Passed'), fail: msg('Failed'), unverified: msg('Unchecked') }

function ScenarioLine({
  scenario,
  shots,
  projectId,
}: {
  shots: Shots
  scenario: NonNullable<RunItem['scenarios']>[number]
  projectId?: string | null
}) {
  const [state, setState] = useState<'idle' | 'busy' | 'removed' | 'failed'>('idle')
  const { escapeId } = scenario
  if (state === 'removed')
    return (
      <li>
        <s>{scenario.title}</s>
      </li>
    )
  return (
    <li>
      {scenario.title}
      <span className="ml-2 text-xs text-app-muted">{t(SCENARIO_LABELS[scenario.status])}</span>
      {projectId && escapeId ? (
        <button
          type="button"
          disabled={state === 'busy'}
          className="ml-2 text-xs underline hover:text-foreground disabled:opacity-50"
          onClick={() => {
            setState('busy')
            void removeEscapeScenario({ id: escapeId, projectId }).then(
              () => setState('removed'),
              () => setState('failed'),
            )
          }}
        >
          {t('Remove')}
        </button>
      ) : null}
      {state === 'failed' && (
        <span className="ml-2 text-xs text-app-error">{t('Not removed')}</span>
      )}
      {scenario.status === 'fail' ? (
        <>
          <p className="break-words text-xs text-app-muted">{scenario.detail}</p>
          <FailureShots shots={shots} names={[scenario.shot]} />
        </>
      ) : null}
    </li>
  )
}

function Scenarios({
  scenarios,
  shots,
  projectId,
}: {
  shots: Shots
  scenarios: NonNullable<RunItem['scenarios']>
  projectId?: string | null
}) {
  const passed = scenarios.filter((scenario) => scenario.status === 'pass').length
  return (
    <section>
      <h3 className="mb-1 text-[12.5px] text-app-muted">
        {t('Scenarios {passed}/{total}', { passed, total: scenarios.length })}
      </h3>
      <ul className="list-disc space-y-1 pl-4 text-[13px] text-app">
        {scenarios.map((scenario, index) => (
          <ScenarioLine
            key={scenario.escapeId ?? `task-${index}`}
            scenario={scenario}
            shots={shots}
            projectId={projectId}
          />
        ))}
      </ul>
    </section>
  )
}

function DeadClicks({
  clicks,
  shots,
}: {
  clicks: NonNullable<RunItem['deadClicks']>
  shots: Shots
}) {
  const buttons = new Map<
    string,
    { label: string; page: string; widths: number[]; names: Array<string | undefined> }
  >()
  for (const { label, page, width, shot } of clicks) {
    const key = `${page}|${label}`
    const button = buttons.get(key) ?? { label, page, widths: [], names: [] }
    button.widths.push(width)
    button.names.push(shot)
    buttons.set(key, button)
  }
  return (
    <section>
      <h3 className="mb-1 text-[12.5px] text-app-muted">{t('Dead buttons')}</h3>
      <ul className="list-disc space-y-1 pl-4 text-[13px] text-app">
        {[...buttons].map(([key, { label, page, widths, names }]) => (
          <li key={key}>
            {label || t('Unnamed')}
            <span className="ml-2 text-xs text-app-muted">
              {[...(page === '/' ? [] : [page]), ...widths.map((width) => `${width}px`)].join(
                ' · ',
              )}
            </span>
            <FailureShots shots={shots} names={names} />
          </li>
        ))}
      </ul>
    </section>
  )
}

const PREVIEW_FIELDS = [
  ['executor', msg('Executor')],
  ['model', msg('Model')],
  ['inputFiles', msg('Input files')],
  ['checks', msg('Checks')],
] as const

const previewValue = (value: unknown): string => {
  if (Array.isArray(value)) return value.map(previewValue).join(', ') || t('None')
  if (value && typeof value === 'object') return Object.values(value).map(previewValue).join(' ')
  return value ? String(value) : t('None')
}

/** Solo lo que el detalle no muestra ya: salidas y criterios quedan fuera. */
function RunPreview({ load }: { load: () => Promise<Record<string, unknown>> }) {
  const [result, setResult] = useState<Record<string, unknown>>()
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  return (
    <details
      data-run-preview
      onToggle={(event) => {
        if (!event.currentTarget.open || loading || result) return
        setLoading(true)
        setError('')
        void load()
          .then(setResult, (cause: unknown) =>
            setError(cause instanceof Error ? cause.message : String(cause)),
          )
          .finally(() => setLoading(false))
      }}
    >
      <summary className="cursor-pointer text-[12.5px] text-app-muted">{t('Run preview')}</summary>
      {loading ? (
        <p className="mt-2 text-xs text-app-muted">{t('Loading…')}</p>
      ) : error ? (
        <p className="mt-2 text-xs text-app-error" role="alert">
          {error}
        </p>
      ) : result ? (
        <dl className="mt-2 space-y-1 text-[13px]">
          {PREVIEW_FIELDS.map(([key, label]) => (
            <div key={key} className="flex gap-2">
              <dt className="w-28 shrink-0 text-app-muted">{t(label)}</dt>
              <dd className="min-w-0 break-words text-app">{previewValue(result[key])}</dd>
            </div>
          ))}
        </dl>
      ) : null}
    </details>
  )
}

export function TaskDetailPanel({
  task,
  projectId,
  run,
  maxAttempts,
  onClose,
  onRun,
  onViewRun,
  onExplain,
  busy,
}: {
  task: TaskItem
  projectId: string
  run?: RunItem
  maxAttempts: number
  onClose: () => void
  onRun?: () => void
  onViewRun?: (run: RunItem) => void
  onExplain?: () => Promise<Record<string, unknown>>
  busy?: boolean
}) {
  const reduceMotion = useReducedMotion() ?? false
  const [copied, setCopied] = useState(false)
  const [loadedRun, setLoadedRun] = useState<RunItem>()
  const runId = task.runId
  useEffect(() => {
    if (!runId || run || !projectId) return
    let current = true
    void getRun(runId, projectId)
      .then((result) => {
        if (current) setLoadedRun(result)
      })
      .catch(() => undefined)
    return () => {
      current = false
    }
  }, [runId, projectId, run])

  useLayoutEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])

  const title = taskTitle(task)
  const skillIds = [
    ...new Set([task.skill, ...(task.phaseSkills ?? [])].filter((id): id is string => !!id)),
  ]
  const lastRun = task.lastRunAt ? new Date(task.lastRunAt) : null
  const showDescription = task.description.trim() !== '' && task.description !== title
  const criteria = task.acceptance_criteria ?? []
  const latestRun = run ?? (loadedRun?.id === runId ? loadedRun : undefined)
  const shots = splitShots(latestRun ?? {})
  const criterionLabels = new Map(
    latestRun?.qaEvaluation
      .filter(({ kind }) => kind === 'criterion')
      .map(({ criterion, label }) => [criterion, label]),
  )

  const criterionNotes = new Map(
    latestRun?.qaEvaluation.map(({ criterion, note }) => [criterion, note]),
  )

  const explains = ['failed', 'failed_permanent', 'paused', 'blocked', 'pending'].includes(
    task.status,
  )
  const reason = explains ? taskReason(task) : ''
  const resumes =
    task.status === 'paused' ||
    task.status === 'failed_permanent' ||
    task.retryReason === 'Interrupted: the task runner stopped before the task finished.'
  const note = onRun ? resumeNote(task.resume) : undefined

  return (
    <motion.aside
      data-ff
      data-task-detail
      data-task-id={task.id}
      initial={reduceMotion ? { opacity: 0 } : { x: 48, opacity: 0 }}
      animate={reduceMotion ? { opacity: 1 } : { x: 0, opacity: 1 }}
      transition={spring.moderate}
      className="fixed bottom-7 right-0 top-11 z-30 flex w-[min(620px,55vw)] flex-col overflow-y-auto border-l border-[color:color-mix(in_srgb,var(--app-border)_50%,transparent)] bg-app-surface shadow-[-18px_0_40px_-24px_rgba(0,0,0,0.25)]"
    >
      <div className="flex items-center justify-between gap-2 px-5 pt-4">
        <div className="flex min-w-0 items-center gap-1">
          <span className="truncate font-mono text-[11px] text-app-muted">{task.id}</span>
          <Button
            variant="ghost"
            size="icon-compact"
            aria-label={t('Copy task id')}
            onClick={() => {
              void navigator.clipboard.writeText(task.id).then(() => setCopied(true))
            }}
          >
            {copied ? <Check /> : <Copy />}
          </Button>
        </div>
        <Button
          variant="ghost"
          size="icon-compact"
          aria-label={t('Close task detail')}
          onClick={onClose}
        >
          <X />
        </Button>
      </div>
      <div className="space-y-5 px-5 pb-6 pt-2">
        <h2 className="text-xl font-semibold text-app">{title}</h2>
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-[13px] text-app">
            <span
              className={`h-1.5 w-1.5 shrink-0 rounded-full ${TASK_STATUS_DOT[task.status] ?? 'bg-app-muted'}`}
            />
            {taskStatusLabel(task.status)}
          </div>
          {reason ? (
            <p className="break-words text-[13px] text-app-muted">{reason}</p>
          ) : ['failed', 'failed_permanent'].includes(task.status) ? (
            <p className="text-xs text-app-warning">{t('No reason was recorded')}</p>
          ) : null}
        </div>
        {onRun || (task.runId && onViewRun) ? (
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              {onRun ? (
                <Button variant="primary" leadingIcon={RotateCw} disabled={busy} onClick={onRun}>
                  {resumes ? t('Resume') : t('Run')}
                </Button>
              ) : null}
              {task.runId && onViewRun ? (
                <Button
                  variant="ghost"
                  disabled={!latestRun}
                  onClick={() => latestRun && onViewRun(latestRun)}
                >
                  {t('View run')}
                </Button>
              ) : null}
            </div>
            {note ? <p className="text-xs text-app-muted">{note}</p> : null}
          </div>
        ) : null}
        {onRun && onExplain ? <RunPreview key={task.id} load={onExplain} /> : null}
        <div>
          <Property icon={Bot} label={t('Agent')}>
            {task.assignedAgent || t('unassigned')}
          </Property>
          <Property icon={Cpu} label={t('Engine')}>
            {task.engine}
          </Property>
          {skillIds.length ? (
            <Property icon={Sparkles} label={skillIds.length === 1 ? t('Skill') : t('Skills')}>
              {skillIds.join(' · ')}
            </Property>
          ) : null}
          <Property icon={GitBranch} label={t('Depends on')}>
            {task.depends_on.length > 0 ? (
              <span className="font-mono text-xs">{task.depends_on.join(', ')}</span>
            ) : (
              t('None')
            )}
          </Property>
          {task.outputSlice ? (
            <Property icon={FileOutput} label={t('Outputs')}>
              <span className="font-mono text-xs">[{task.outputSlice.join(', ')}]</span>
            </Property>
          ) : null}
          {task.runId ? (
            <Property icon={Tag} label={t('Run')}>
              <span className="font-mono text-xs">{task.runId}</span>
            </Property>
          ) : null}
          {lastRun ? (
            <Property icon={Clock} label={t('Last run')}>
              {lastRun.toLocaleString(getLanguage(), { dateStyle: 'medium', timeStyle: 'short' })}
            </Property>
          ) : null}
          {(task.retryCount ?? 0) > 0 ? (
            <Property icon={Repeat} label={t('Attempts')}>
              {task.retryCount}/{maxAttempts}
            </Property>
          ) : null}
        </div>
        {showDescription ? (
          <section>
            <h3 className="mb-1 text-[12.5px] text-app-muted">{t('Description')}</h3>
            <p className="whitespace-pre-wrap text-[13px] text-app">{task.description}</p>
          </section>
        ) : null}
        {criteria.length > 0 ? (
          <section>
            <h3 className="mb-1 text-[12.5px] text-app-muted">{t('Acceptance criteria')}</h3>
            <ul className="list-disc space-y-1 pl-4 text-[13px] text-app">
              {criteria.map((item) => (
                <li key={item}>
                  {item}
                  {criterionLabels.get(item) ? (
                    <span className="ml-2 text-xs text-app-muted">
                      {t(String(criterionLabels.get(item)))}
                    </span>
                  ) : null}
                  {criterionNotes.get(item) ? (
                    <p className="text-xs text-app-muted">{criterionNotes.get(item)}</p>
                  ) : null}
                </li>
              ))}
            </ul>
          </section>
        ) : null}
        {latestRun?.scenarios?.length ? (
          <Scenarios
            key={latestRun.id}
            scenarios={latestRun.scenarios}
            shots={shots.owned}
            projectId={latestRun.projectId}
          />
        ) : null}
        {latestRun?.deadClicks?.length ? (
          <DeadClicks clicks={latestRun.deadClicks} shots={shots.owned} />
        ) : null}
        <RunScreenshots screenshots={shots.rest} />
        {explains && task.retryReason && task.retryReason.trim() !== reason ? (
          <details data-task-raw>
            <summary className="cursor-pointer text-xs text-app-muted">{t('Raw output')}</summary>
            <pre className="mt-2 whitespace-pre-wrap break-words font-mono text-xs text-app">
              {task.retryReason}
            </pre>
          </details>
        ) : null}
      </div>
    </motion.aside>
  )
}
