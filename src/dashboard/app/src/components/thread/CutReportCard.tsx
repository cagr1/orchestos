import { Button } from '@/components/ui/button'
import type { CutReport } from '../../../../cut-check'
import { t, tn } from '../../i18n'

export function cutContinuation(handoff: string | null): string {
  return handoff === 'next-md'
    ? 'Continue. Start from NEXT.md.'
    : handoff
      ? `Continue from this handoff:\n\n${handoff}`
      : 'Continue.'
}

export function CutReportCard({
  report,
  onContinue,
  superseded = false,
}: {
  report: CutReport
  onContinue: () => void
  superseded?: boolean
}) {
  return (
    <div
      className={`mt-3 flex flex-col gap-2 whitespace-normal rounded-card border border-app bg-app-surface p-4${superseded ? ' opacity-50' : ''}`}
    >
      <span className="text-sm font-semibold text-app">
        {!report.checkFailed && report.dirtyTotal === 0 && report.ahead === 0
          ? t('Session wrapped up')
          : t('Wrap-up incomplete')}
      </span>
      <div className="text-xs text-app-muted">
        {report.dirtyTotal === 0 ? (
          t('Working tree clean')
        ) : (
          <details>
            <summary>
              {tn(report.dirtyTotal, '{count} uncommitted file', '{count} uncommitted files')}
            </summary>
            <ul>
              {report.dirty.map((path) => (
                <li key={path}>{path}</li>
              ))}
            </ul>
          </details>
        )}
      </div>
      <span className="text-xs text-app-muted">
        {!report.upstream
          ? t('No upstream branch')
          : report.ahead === 0
            ? t('Pushed to {upstream}', { upstream: report.upstream })
            : tn(report.ahead, '{count} commit not pushed', '{count} commits not pushed')}
      </span>
      {report.lock !== 'none' && (
        <span className="text-xs text-app-muted">
          {report.lock === 'released'
            ? t('Writer lock released')
            : report.lock === 'held'
              ? t('Writer lock kept: uncommitted changes')
              : t('Writer lock held by another session')}
        </span>
      )}
      <span className="text-xs text-app-muted">
        {report.handoff === 'next-md'
          ? t('Handoff in NEXT.md')
          : report.handoff
            ? t('Handoff in the last reply')
            : t('No handoff found')}
      </span>
      {!superseded && (
        <Button variant="ghost" size="compact" onClick={onContinue}>
          {t('Continue in new session')}
        </Button>
      )}
    </div>
  )
}
