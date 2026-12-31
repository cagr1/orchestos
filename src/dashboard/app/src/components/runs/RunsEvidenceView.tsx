import { Activity, AlertCircle, ArrowLeft, CheckCircle2, Search } from 'lucide-react'
import type React from 'react'
import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { evidenceText, RUNS_PAGE } from '../../api/runs'
import { getLanguage, t, tn } from '../../i18n'
import { failureKindLabels } from '../../lib/failureKind'
import { relativeTime } from '../../lib/relativeTime'
import type { RunItem, TaskItem } from '../../types/orchestos'
import { ProviderLogo } from '../common/ProviderLogos'
import { StatusBadge } from '../common/StatusBadge'
import { EmptyState, SkeletonView } from '../common/ViewStateFeedback'
import { StatStrip } from '../layout/page'
import { SettingsSegmented } from '../settings/primitives'
import { taskTitle } from '../tasks/TaskDetailPanel'
import { RunScreenshots } from './RunScreenshots'

interface RunsEvidenceViewProps {
  initialRunId?: string
  runs: RunItem[]
  tasks?: TaskItem[]
  onInspectRun?: (runId: string) => void
  onFilterStatus?: (status: string) => void
  isLoading?: boolean
  error?: string | null
}

/** QA aprobó el trabajo, pero no llegó a la rama. */
const isHeld = (run: RunItem) => run.status !== 'done' && run.qaVerdict === 'pass'

/** Insignia solo para la excepción: falló, quedó retenido o nada lo verificó. */
export function RunResult({ run }: { run: RunItem }) {
  if (isHeld(run))
    return (
      <span
        data-failure-kind={run.failureKind ?? undefined}
        title={run.failureKind ? t(failureKindLabels[run.failureKind]) : undefined}
      >
        <StatusBadge status="held" label={t('Held')} />
      </span>
    )
  const kind = run.failureKind && run.failureKind !== 'qa' ? run.failureKind : null
  if (kind)
    return (
      <span data-failure-kind={kind} title={t(failureKindLabels[kind])}>
        <StatusBadge status="failed" label={t('Run failed')} />
      </span>
    )
  if (run.qaVerdict === 'fail') {
    if (run.status !== 'done') return <StatusBadge status="failed" label={t('QA failed')} />
    const failed = run.qaEvaluation.filter((item) => item.kind === 'criterion' && !item.passed)
    return failed.length > 0 && failed.every((item) => item.design) ? (
      <span className="text-app-success">{t('QA notes')}</span>
    ) : (
      <StatusBadge status="held" label={t('QA notes')} />
    )
  }
  if (run.status !== 'done') return <StatusBadge status="failed" label={t('Run failed')} />
  if (run.qaVerdict === 'pass') return <span className="text-app-success">{t('QA passed')}</span>
  if (run.qaVerdict === 'skipped') {
    const count = run.deterministicChecks.length
    if (count > 0)
      return (
        <span className="text-app-muted">
          {tn(count, 'No QA · {count} check', 'No QA · {count} checks')}
        </span>
      )
    if (run.taskId) return <StatusBadge status="held" label={t('Unverified')} />
  }
  return null
}

function RunCost({ usd }: { usd?: number | null }) {
  return usd == null ? <span title={t('Unknown cost')}>—</span> : `$${usd.toFixed(4)}`
}

export const RunsEvidenceView: React.FC<RunsEvidenceViewProps> = ({
  runs,
  tasks = [],
  initialRunId,
  onInspectRun,
  isLoading = false,
  error = null,
}) => {
  const [selectedRunId, setSelectedRunId] = useState(initialRunId)
  const selectedRun = runs.find((run) => run.id === selectedRunId) ?? null
  useEffect(() => setSelectedRunId(initialRunId), [initialRunId])
  const [searchQuery, setSearchQuery] = useState('')
  const [statusFilter, setStatusFilter] = useState<'all' | 'passed' | 'failed'>('all')
  const [evidenceTab, setEvidenceTab] = useState<'contract' | 'diffs' | 'cost' | 'qa'>('contract')

  // KPI calculations
  const totalRuns = runs.length
  const evaluatedRuns = runs.filter((r) => r.qaVerdict === 'pass' || r.qaVerdict === 'fail')
  const passedRuns = evaluatedRuns.filter((r) => r.qaVerdict === 'pass').length
  const totalCostUnknown = runs.some((run) => run.costUsd == null)
  const totalCost = runs.reduce((acc, r) => acc + (r.costUsd ?? r.knownCostUsd ?? 0), 0)
  const runTitle = (run: RunItem) => {
    const task = tasks.find((item) => item.id === run.taskId)
    return task ? taskTitle(task) : run.taskDescription
  }
  const openRun = (id: string) => {
    setSelectedRunId(id)
    onInspectRun?.(id)
  }
  useEffect(() => {
    if (!selectedRunId) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setSelectedRunId(undefined)
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [selectedRunId])

  const filteredRuns = runs.filter((run) => {
    const matchesSearch =
      run.id.toLowerCase().includes(searchQuery.toLowerCase()) ||
      run.taskId.toLowerCase().includes(searchQuery.toLowerCase()) ||
      run.taskDescription.toLowerCase().includes(searchQuery.toLowerCase()) ||
      runTitle(run).toLowerCase().includes(searchQuery.toLowerCase())
    const matchesStatus =
      statusFilter === 'all' ||
      (statusFilter === 'passed' && run.status === 'done' && run.qaVerdict === 'pass') ||
      (statusFilter === 'failed' && run.status !== 'done' && !isHeld(run))
    return matchesSearch && matchesStatus
  })

  if (isLoading) {
    return <SkeletonView rows={5} type="table" />
  }

  if (error && !selectedRun) {
    return <EmptyState icon={AlertCircle} title={t('Runs unavailable')} description={error} />
  }

  // El detalle reemplaza la lista para no aplastar la tabla.
  if (selectedRun) {
    const skipped = selectedRun.qaEvaluation.filter((item) => item.kind === 'skipped')
    const reviewed = !!selectedRun.qaModel && selectedRun.qaVerdict !== 'skipped'
    const tokens = selectedRun.engine?.startsWith('cli:')
      ? t('Not measured')
      : selectedRun.tokensUsed?.toLocaleString(getLanguage())
    return (
      <div data-run-detail className="flex-1 overflow-y-auto text-app">
        <div className="flex items-center justify-between gap-2 px-6 pt-4">
          <Button
            variant="ghost"
            size="compact"
            leadingIcon={ArrowLeft}
            onClick={() => setSelectedRunId(undefined)}
          >
            {t('Back to Runs')}
          </Button>
          <span className="truncate font-mono text-[11px] text-app-muted">{selectedRun.id}</span>
        </div>
        <div className="space-y-5 px-6 pb-6 pt-2">
          <h2 className="text-xl font-semibold text-app">{selectedRun.taskDescription}</h2>
          <RunResult run={selectedRun} />
          <dl className="space-y-1">
            {(
              [
                ...(selectedRun.taskId ? [[t('Task'), selectedRun.taskId] as const] : []),
                [t('Status'), selectedRun.status],
                [t('Agent'), selectedRun.agentModel],
                [t('Duration'), selectedRun.duration],
                [t('Cost'), <RunCost key="cost" usd={selectedRun.costUsd} />],
                ['Tokens', tokens],
              ] as const
            ).map(([label, value]) => (
              <div key={label} className="flex items-start gap-2 py-1">
                <dt className="w-28 shrink-0 text-[12.5px] text-app-muted">{label}</dt>
                <dd className="min-w-0 break-words text-[13px] text-app">{value}</dd>
              </div>
            ))}
          </dl>

          <div className="flex max-w-md items-center gap-1">
            {(
              [
                ['contract', t('Contract')],
                ['diffs', t('Diffs ({count})', { count: selectedRun.fileDiffs.length })],
                ['cost', t('Cost ($)')],
                ['qa', t('QA Assertions')],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setEvidenceTab(id)}
                className={`app-tab-btn flex-1 justify-center ${
                  evidenceTab === id ? 'app-tab-btn-active' : 'app-tab-btn-inactive'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {evidenceTab === 'contract' && (
            <div className="space-y-5">
              {selectedRun.failureReason && (
                <p className="break-words text-[13px] text-app-warning">
                  {selectedRun.failureReason}
                </p>
              )}
              {selectedRun.executorReply && (
                <section>
                  <h3 className="mb-1 text-[12.5px] text-app-muted">
                    {t("Agent's report (unverified)")}
                  </h3>
                  <pre className="overflow-x-auto whitespace-pre-wrap font-mono text-xs leading-relaxed text-app">
                    {selectedRun.executorReply}
                  </pre>
                </section>
              )}
              <section>
                <h3 className="mb-1 text-[12.5px] text-app-muted">{t('Allowed files')}</h3>
                <ul className="space-y-1 font-mono text-xs text-app">
                  {(selectedRun.outputSlice || []).map((file) => (
                    <li key={file} className="flex items-center gap-2">
                      <CheckCircle2 className="h-3.5 w-3.5 text-app-success" />
                      <span>{file}</span>
                    </li>
                  ))}
                  {selectedRun.filesBlocked.map((file) => (
                    <li key={file} className="flex items-center gap-2 text-app-warning">
                      <AlertCircle className="h-3.5 w-3.5" />
                      <span>{t('Blocked: {file}', { file })}</span>
                    </li>
                  ))}
                  {selectedRun.outputSlice?.length === 0 &&
                    selectedRun.filesBlocked.length === 0 && (
                      <li className="text-app-muted">{t('No files recorded')}</li>
                    )}
                </ul>
                <p className="mt-2 text-xs text-app-muted">
                  {t('{authorized} authorized · {blocked} blocked', {
                    authorized: selectedRun.filesAuthorized.length,
                    blocked: selectedRun.filesBlocked.length,
                  })}
                </p>
              </section>
            </div>
          )}

          {evidenceTab === 'diffs' && (
            <div className="space-y-5">
              {selectedRun.fileDiffs.length === 0 ? (
                <p className="text-xs text-app-muted">{t('No diffs recorded')}</p>
              ) : (
                selectedRun.fileDiffs.map((diff) => (
                  <section key={diff.filePath || diff.path} className="text-xs">
                    <h3 className="mb-1 flex items-center justify-between gap-2 font-mono">
                      <span className="font-medium text-app">{diff.filePath}</span>
                      <span>
                        <span className="text-app-success [[data-diff-palette=colorblind]_&]:text-sky-400">
                          +{diff.additions}
                        </span>{' '}
                        <span className="text-app-error [[data-diff-palette=colorblind]_&]:text-orange-400">
                          -{diff.deletions}
                        </span>
                      </span>
                    </h3>
                    <pre className="overflow-x-auto rounded-control bg-app-bg p-3 font-mono text-xs leading-relaxed text-app">
                      {diff.patch}
                    </pre>
                  </section>
                ))
              )}
            </div>
          )}

          {evidenceTab === 'cost' && !selectedRun.costBreakdown?.length && (
            <p className="text-[13px] text-app-muted">{t('No cost breakdown')}</p>
          )}
          {evidenceTab === 'cost' && selectedRun.costBreakdown?.length > 0 && (
            <ul className="space-y-1">
              {selectedRun.costBreakdown.map((entry, index) => (
                <li
                  key={`${entry.label}-${index}`}
                  data-testid="cost-breakdown-row"
                  className="flex flex-wrap items-center gap-3 py-1 font-mono text-xs"
                >
                  <span className="text-app">
                    {entry.label === 'reviewer' ? t('Reviewer') : entry.label}
                  </span>
                  <span className="text-app-muted">{entry.model}</span>
                  <span className="text-app-muted">
                    {entry.source === 'unknown'
                      ? t('Not measured')
                      : (entry.inputTokens + entry.outputTokens).toLocaleString(getLanguage())}
                  </span>
                  <span className="text-app">
                    <RunCost usd={entry.source === 'unknown' ? null : entry.costUsd} />
                  </span>
                </li>
              ))}
            </ul>
          )}

          {evidenceTab === 'qa' && (
            <div className="space-y-5 text-xs">
              <RunScreenshots screenshots={selectedRun.screenshots} />
              {selectedRun.deterministicChecks.length > 0 && (
                <section>
                  <h3 className="mb-1 text-[12.5px] text-app-muted">{t('Checks')}</h3>
                  <ul className="space-y-1 font-mono">
                    {selectedRun.deterministicChecks.map((check) => (
                      <li
                        key={`${check.command}-${check.exitCode}`}
                        className={check.passed ? 'text-app-success' : 'text-app-error'}
                      >
                        {check.passed ? '✓' : '✗'}{' '}
                        {t('{command} (exit {code})', {
                          command: check.command,
                          code: String(check.exitCode),
                        })}
                        {!check.passed && check.output && (
                          <pre className="overflow-x-auto p-3 leading-relaxed text-app">
                            {check.output}
                          </pre>
                        )}
                      </li>
                    ))}
                  </ul>
                </section>
              )}
              {skipped.map((item) => (
                <p key={item.criterion} className="text-app-muted">
                  {evidenceText(item.criterion)}: {evidenceText(item.rationale)}
                </p>
              ))}
              {reviewed && (
                <section>
                  <h3 className="mb-1 text-[12.5px] text-app-muted">
                    {t('Reviewer ({model})', { model: selectedRun.qaModel ?? '' })}
                  </h3>
                  <ul className="space-y-1 font-mono">
                    {selectedRun.qaEvaluation
                      .filter((item) => item.kind !== 'skipped')
                      .map((item) => (
                        <li
                          key={item.criterion}
                          className={item.passed ? 'text-app-success' : 'text-app-error'}
                        >
                          {item.passed ? '✓' : '✗'} {evidenceText(item.criterion)}:{' '}
                          {evidenceText(item.rationale)}
                        </li>
                      ))}
                  </ul>
                </section>
              )}
              {selectedRun.deterministicChecks.length === 0 && !reviewed && (
                <p className="text-app-warning">{t('Nothing verified this run')}</p>
              )}
            </div>
          )}
        </div>
      </div>
    )
  }

  // Normal List View
  return (
    <div className="flex-1 flex flex-col overflow-hidden text-app px-6">
      <div className="flex-shrink-0 pt-4">
        <StatStrip
          items={[
            { label: totalRuns < RUNS_PAGE ? t('Total runs') : t('Latest runs'), value: totalRuns },
            ...(evaluatedRuns.length
              ? [
                  {
                    label: t('Approved by QA'),
                    value: t('{passed} of {total}', {
                      passed: passedRuns,
                      total: evaluatedRuns.length,
                    }),
                  },
                ]
              : []),
            {
              label: t('Cost'),
              value: `${totalCostUnknown ? '≥ ' : ''}$${totalCost.toFixed(2)}`,
              hint: totalCostUnknown ? t('Unknown cost in some runs') : undefined,
            },
          ]}
        />
      </div>

      {/* Filter / Search Bar */}
      <div className="py-3 flex flex-wrap items-center justify-between gap-2 flex-shrink-0">
        <div className="relative flex-1 min-w-[180px] max-w-sm">
          <Search className="w-3.5 h-3.5 text-app-muted absolute left-2.5 top-[7px]" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={t('Search runs by ID, task or description...')}
            className="w-full h-7 pl-8 pr-2.5 text-xs bg-app-elevated rounded-control focus:outline-hidden text-app placeholder:text-app-muted"
          />
        </div>

        <SettingsSegmented<'all' | 'passed' | 'failed'>
          ariaLabel={t('Run status filter')}
          value={statusFilter}
          onChange={setStatusFilter}
          options={[
            { value: 'all', label: t('All') },
            { value: 'passed', label: t('Passed') },
            { value: 'failed', label: t('Failed') },
          ]}
        />
      </div>

      {/* Runs Table with accessible markup */}
      <div className="flex-1 overflow-auto">
        {filteredRuns.length === 0 ? (
          runs.length === 0 ? (
            <EmptyState
              icon={Activity}
              title={t('No runs recorded')}
              description={t('Task runs appear here with their cost and result.')}
            />
          ) : (
            <EmptyState
              icon={Search}
              title={t('No matching runs')}
              description={t('Change the search or the filter.')}
            />
          )
        ) : (
          <table className="w-full text-left text-[13px] border-collapse">
            <thead>
              <tr className="text-app-muted font-medium text-xs">
                <th className="h-10 px-3 font-medium whitespace-nowrap">{t('Task')}</th>
                <th className="h-10 px-3 font-medium whitespace-nowrap">{t('Model')}</th>
                <th className="h-10 px-3 font-medium whitespace-nowrap">{t('Duration')}</th>
                <th className="h-10 px-3 font-medium whitespace-nowrap">{t('Cost')}</th>
                <th className="h-10 px-3 font-medium whitespace-nowrap">{t('Result')}</th>
                <th className="h-10 px-3 font-medium text-right whitespace-nowrap">{t('When')}</th>
              </tr>
            </thead>
            <tbody>
              {filteredRuns.map((run) => (
                <tr
                  key={run.id}
                  data-run-id={run.id}
                  data-task-id={run.taskId}
                  tabIndex={0}
                  aria-label={t('Open run {id}', { id: run.id })}
                  onClick={() => openRun(run.id)}
                  onKeyDown={(event) => {
                    if (event.key !== 'Enter' && event.key !== ' ') return
                    event.preventDefault()
                    openRun(run.id)
                  }}
                  className="h-10 border-b border-[color:color-mix(in_srgb,var(--app-border)_50%,transparent)] hover:bg-app-elevated cursor-pointer transition-colors"
                >
                  <td className="px-3 max-w-xs truncate whitespace-nowrap text-app">
                    {runTitle(run)}
                  </td>
                  <td className="px-3 text-app-muted whitespace-nowrap">
                    <span className="flex items-center gap-1.5">
                      <ProviderLogo id={run.provider} className="size-4" />
                      {run.agentModel}
                    </span>
                  </td>
                  <td className="px-3 tabular-nums text-app-muted whitespace-nowrap">
                    {run.duration}
                  </td>
                  <td className="px-3 tabular-nums text-app-muted whitespace-nowrap">
                    <RunCost usd={run.costUsd} />
                  </td>
                  <td className="px-3 whitespace-nowrap">
                    <RunResult run={run} />
                  </td>
                  <td className="px-3 text-right text-app-muted whitespace-nowrap">
                    {relativeTime(run.createdAt)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  )
}
