import { Lightbulb, Plus } from 'lucide-react'
import type React from 'react'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import type { GraduationPreview } from '../../api/projectTabs'
import { msg, t, tn } from '../../i18n'
import type { InstinctItem } from '../../types/orchestos'
import { ConfirmDialog } from '../common/ConfirmDialog'
import { EmptyState } from '../common/ViewStateFeedback'
import { ListRow } from '../layout/page'
import { SettingsSwitch } from '../settings/primitives'

interface InstinctsViewProps {
  instincts: InstinctItem[]
  loading?: boolean
  error?: string | null
  onApproveInstinct: (id: string) => void | Promise<void>
  onRejectInstinct: (id: string) => void | Promise<void>
  onSetInstinctStatus?: (id: string, status: 'active' | 'retired') => Promise<void>
  onPreviewGraduation?: (id: string) => Promise<GraduationPreview>
  onGraduateInstinct?: (id: string) => Promise<GraduationPreview>
  onUpdateInstinct?: (
    id: string,
    fields: { trigger: string; action: string; why: string },
  ) => Promise<void>
  onAddInstinct: (trigger: string, action: string) => void | Promise<void>
  onOpenRun?: (runId: string) => void
}

const GROUPS = [
  ['proposed', msg('Proposed')],
  ['in-use', msg('In use')],
  ['off', msg('Off')],
] as const

const fieldClass = 'w-full bg-app-elevated rounded-control p-2 text-app text-xs focus:outline-none'

export const InstinctsView: React.FC<InstinctsViewProps> = ({
  instincts,
  loading,
  error,
  onApproveInstinct,
  onRejectInstinct,
  onSetInstinctStatus,
  onPreviewGraduation,
  onGraduateInstinct,
  onAddInstinct,
  onUpdateInstinct,
  onOpenRun,
}) => {
  // Hook order matters: aud25-ui.test.ts drives the add form by hook index.
  const [openId, setOpenId] = useState<string | null>(null)
  const [showAddModal, setShowAddModal] = useState(false)
  const [newTrigger, setNewTrigger] = useState('')
  const [newAction, setNewAction] = useState('')
  const [saveError, setSaveError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [editing, setEditing] = useState<{
    id: string
    trigger: string
    action: string
    why: string
  } | null>(null)
  const [editError, setEditError] = useState<string | null>(null)
  const [graduation, setGraduation] = useState<(GraduationPreview & { id: string }) | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [dismissing, setDismissing] = useState<InstinctItem | null>(null)

  const act = async (action: () => void | Promise<void>) => {
    if (busy) return
    setBusy(true)
    setActionError(null)
    try {
      await action()
    } catch (failure) {
      setActionError(failure instanceof Error ? failure.message : String(failure))
    } finally {
      setBusy(false)
    }
  }

  const saveEdit = async () => {
    if (!editing || !onUpdateInstinct || busy) return
    setBusy(true)
    setEditError(null)
    try {
      await onUpdateInstinct(editing.id, {
        trigger: editing.trigger.trim(),
        action: editing.action.trim(),
        why: editing.why.trim(),
      })
      setEditing(null)
    } catch (failure) {
      setEditError(failure instanceof Error ? failure.message : String(failure))
    } finally {
      setBusy(false)
    }
  }

  const handleAddSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!newTrigger || !newAction) return
    if (saving) return
    setSaving(true)
    setSaveError(null)
    try {
      await onAddInstinct(newTrigger.trim(), newAction.trim())
      setNewTrigger('')
      setNewAction('')
      setShowAddModal(false)
    } catch (failure) {
      setSaveError(failure instanceof Error ? failure.message : String(failure))
    } finally {
      setSaving(false)
    }
  }

  const detail = (lesson: InstinctItem) => (
    <div data-lesson-detail className="space-y-2 bg-app-elevated px-3 py-3 text-xs">
      {editing?.id === lesson.id ? (
        <form
          className="space-y-2"
          onSubmit={(event) => {
            event.preventDefault()
            void saveEdit()
          }}
        >
          {(['trigger', 'action', 'why'] as const).map((field) => (
            <label key={field} className="block text-app-muted">
              {field === 'trigger' ? t('When') : field === 'action' ? t('Do') : t('Why')}
              <textarea
                required={field !== 'why'}
                maxLength={field === 'why' ? 1000 : 500}
                value={editing[field]}
                onChange={(event) => setEditing({ ...editing, [field]: event.target.value })}
                className="w-full bg-app-bg rounded-control p-2 text-app text-xs focus:outline-none"
              />
            </label>
          ))}
          {editError && (
            <p role="alert" className="text-app-error">
              {editError}
            </p>
          )}
          <div className="flex items-center gap-2">
            <Button
              type="submit"
              size="compact"
              variant="secondary"
              disabled={busy || !editing.trigger.trim() || !editing.action.trim()}
            >
              {t('Save')}
            </Button>
            <Button
              type="button"
              size="compact"
              variant="ghost"
              disabled={busy}
              onClick={() => setEditing(null)}
            >
              {t('Cancel')}
            </Button>
          </div>
        </form>
      ) : (
        <>
          <dl className="grid grid-cols-[5rem_1fr] gap-x-3 gap-y-1 break-words">
            {[
              [t('When'), lesson.trigger],
              [t('Do'), lesson.action],
              [t('Why'), lesson.why],
              [
                t('Evidence'),
                Object.entries(lesson.evidence ?? {})
                  .map(([key, value]) => `${key}: ${value}`)
                  .join(' · '),
              ],
              [t('Origin'), lesson.source === 'auto' ? t('Proposed by agent') : t('Added by you')],
              ['ID', lesson.id],
            ]
              .filter(([, value]) => value)
              .map(([label, value]) => (
                <div key={label} className="contents">
                  <dt className="text-app-muted">{label}</dt>
                  <dd className="text-app">{value}</dd>
                </div>
              ))}
          </dl>
          <div className="flex items-center gap-2">
            {onUpdateInstinct && (
              <Button
                size="compact"
                variant="ghost"
                onClick={() => {
                  setEditing({
                    id: lesson.id,
                    trigger: lesson.trigger,
                    action: lesson.action,
                    why: lesson.why ?? '',
                  })
                  setEditError(null)
                }}
              >
                {t('Edit')}
              </Button>
            )}
            {lesson.state === 'in-use' && lesson.projectId != null && onPreviewGraduation && (
              <Button
                size="compact"
                variant="ghost"
                disabled={busy}
                onClick={() =>
                  void act(async () => {
                    const preview = await onPreviewGraduation(lesson.id)
                    setGraduation({ ...preview, id: lesson.id })
                  })
                }
              >
                {t('Add to AGENTS.md')}
              </Button>
            )}
          </div>
        </>
      )}
    </div>
  )

  const row = (lesson: InstinctItem) => (
    <div key={lesson.id}>
      <ListRow
        data-lesson-row=""
        data-lesson-id={lesson.id}
        selected={openId === lesson.id}
        onOpen={() => {
          setOpenId(openId === lesson.id ? null : lesson.id)
          setEditing(null)
        }}
        title={lesson.trigger}
        subtitle={lesson.action}
        meta={
          <>
            {[
              lesson.projectId == null ? t('Global') : '',
              lesson.status === 'review' ? t('Unused for 60 days') : '',
              lesson.usedRuns
                ? tn(lesson.usedRuns, 'Used in {count} run', 'Used in {count} runs')
                : '',
            ]
              .filter(Boolean)
              .join(' · ')}
            {lesson.repeatedRuns > 0 && lesson.lastRepeatedRunId && (
              <button
                type="button"
                data-lesson-repeated
                className="ml-2 text-app-warning hover:underline"
                onClick={(event) => {
                  event.stopPropagation()
                  if (lesson.lastRepeatedRunId) onOpenRun?.(lesson.lastRepeatedRunId)
                }}
              >
                {t('failed again {count}', { count: lesson.repeatedRuns })}
              </button>
            )}
          </>
        }
        trailing={
          lesson.state === 'proposed' ? (
            <>
              <Button
                size="compact"
                variant="ghost"
                disabled={busy}
                onClick={() => void act(() => onApproveInstinct(lesson.id))}
              >
                {t('Use')}
              </Button>
              <Button
                size="compact"
                variant="ghost"
                disabled={busy}
                onClick={() => setDismissing(lesson)}
              >
                {t('Dismiss')}
              </Button>
            </>
          ) : (
            <SettingsSwitch
              aria-label={t('Use lesson: {trigger}', { trigger: lesson.trigger })}
              checked={lesson.state === 'in-use'}
              disabled={busy || !onSetInstinctStatus}
              onChange={() =>
                void act(() =>
                  onSetInstinctStatus?.(
                    lesson.id,
                    lesson.state === 'in-use' ? 'retired' : 'active',
                  ),
                )
              }
            />
          )
        }
      />
      {openId === lesson.id && detail(lesson)}
    </div>
  )

  return (
    <div data-instincts-view className="flex min-h-full flex-1 flex-col overflow-hidden">
      <div className="flex items-center justify-end px-6 py-3">
        <Button
          variant="primary"
          size="compact"
          leadingIcon={Plus}
          onClick={() => setShowAddModal(true)}
        >
          {t('Add lesson')}
        </Button>
      </div>

      <div className="flex-1 space-y-3 overflow-y-auto px-6 pb-6">
        {(error || actionError) && (
          <p role="alert" className="text-xs text-app-error">
            {error || actionError}
          </p>
        )}
        {instincts.length === 0 && loading && !error ? (
          <p role="status" className="text-xs text-app-muted">
            {t('Loading…')}
          </p>
        ) : instincts.length === 0 && !error ? (
          <EmptyState
            icon={Lightbulb}
            title={t('No lessons yet')}
            description={t('Saved and proposed lessons appear here.')}
          />
        ) : (
          GROUPS.map(([state, title]) => {
            const lessons = instincts.filter((lesson) => lesson.state === state)
            return lessons.length ? (
              <section key={state} data-lesson-group={state}>
                <h3 className="px-3 pb-1 text-xs font-medium text-app-muted">
                  {t(title)} · {lessons.length}
                </h3>
                {lessons.map(row)}
              </section>
            ) : null
          })
        )}
      </div>

      {dismissing && (
        <ConfirmDialog
          title={t('Dismiss lesson?')}
          body={dismissing.trigger}
          confirmLabel={t('Dismiss')}
          dontAsk={false}
          onCancel={() => setDismissing(null)}
          onConfirm={() => {
            const { id } = dismissing
            setDismissing(null)
            void act(() => onRejectInstinct(id))
          }}
        />
      )}

      {graduation && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-label={t('Add to AGENTS.md')}
            className="w-full max-w-lg bg-app-surface rounded-card p-5 space-y-4"
          >
            <h3 className="font-bold text-sm text-app">{t('Add to AGENTS.md')}</h3>
            <p className="text-xs text-app-muted break-all">{graduation.path}</p>
            {graduation.created && (
              <p className="text-xs text-app-muted">{t('Creates AGENTS.md')}</p>
            )}
            <pre className="p-3 rounded-card bg-app-elevated text-xs text-app-success whitespace-pre-wrap">
              {graduation.added.map((line) => `+ ${line}`).join('\n')}
            </pre>
            {actionError && (
              <p role="alert" className="text-xs text-app-error">
                {actionError}
              </p>
            )}
            <div className="flex justify-end gap-2">
              <Button
                size="compact"
                variant="ghost"
                disabled={busy}
                onClick={() => {
                  setGraduation(null)
                  setActionError(null)
                }}
              >
                {t('Cancel')}
              </Button>
              <Button
                size="compact"
                variant="secondary"
                disabled={busy || !onGraduateInstinct}
                onClick={() =>
                  void act(async () => {
                    if (!onGraduateInstinct) return
                    await onGraduateInstinct(graduation.id)
                    setGraduation(null)
                  })
                }
              >
                {t('Add')}
              </Button>
            </div>
          </div>
        </div>
      )}

      {showAddModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <form
            role="dialog"
            aria-label={t('Add lesson')}
            onSubmit={handleAddSubmit}
            className="w-full max-w-lg bg-app-surface rounded-card p-5 space-y-3 text-xs"
          >
            <h3 className="font-bold text-sm text-app">{t('Add lesson')}</h3>
            {saveError && (
              <p role="alert" className="text-app-error">
                {saveError}
              </p>
            )}
            <label className="block text-app font-semibold">
              {t('When')}
              <input
                type="text"
                required
                value={newTrigger}
                onChange={(e) => setNewTrigger(e.target.value)}
                className={`mt-1 font-normal ${fieldClass}`}
              />
            </label>
            <label className="block text-app font-semibold">
              {t('Do')}
              <textarea
                required
                rows={3}
                value={newAction}
                onChange={(e) => setNewAction(e.target.value)}
                className={`mt-1 font-normal ${fieldClass}`}
              />
            </label>
            <div className="flex justify-end gap-2">
              <Button
                variant="ghost"
                size="compact"
                type="button"
                onClick={() => setShowAddModal(false)}
              >
                {t('Cancel')}
              </Button>
              <Button type="submit" variant="secondary" disabled={saving} size="compact">
                {t('Save')}
              </Button>
            </div>
          </form>
        </div>
      )}
    </div>
  )
}
