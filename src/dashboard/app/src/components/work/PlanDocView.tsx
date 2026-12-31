import { useEffect, useState } from 'react'
import { getPlanDoc, type PlanDocResponse } from '../../api/planDoc'
import { t } from '../../i18n'
import { docLinks } from '../../lib/docLinks'
import { ThreadMarkdown } from '../thread/ThreadMarkdown'

export function PlanDocView({ projectId }: { projectId: string }) {
  const [planDoc, setPlanDoc] = useState<PlanDocResponse>()
  const [error, setError] = useState('')

  useEffect(() => {
    let disposed = false
    setPlanDoc(undefined)
    setError('')
    void getPlanDoc(projectId).then(
      (doc) => {
        if (!disposed) setPlanDoc(doc)
      },
      (cause: unknown) => {
        if (!disposed) setError(cause instanceof Error ? cause.message : String(cause))
      },
    )
    return () => {
      disposed = true
    }
  }, [projectId])

  return (
    <div data-plan-doc className="px-6 py-4 [&_li:has(>[role=checkbox])]:list-none">
      {error ? (
        <div className="text-sm text-app-error">{error}</div>
      ) : !planDoc ? (
        <div className="text-sm text-app-muted">{t('Loading PLAN.md…')}</div>
      ) : !planDoc.markdown.trim() ? (
        <div className="text-sm text-app-muted">
          {planDoc.exists ? t('PLAN.md is empty') : t('No PLAN.md in this project')}
        </div>
      ) : (
        <ThreadMarkdown text={docLinks(planDoc.markdown)} streaming={false} />
      )}
    </div>
  )
}
