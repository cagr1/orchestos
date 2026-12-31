import { Check, CircleAlert, CircleDashed, Redo2, Undo2, X } from 'lucide-react'
import { useState } from 'react'
import {
  type FileChangesPreview,
  getFileChanges,
  restoreFileChanges,
  type TurnChanges as TurnChangesInfo,
  type TurnCheck,
} from '../../api/chat'
import { msg, t, tn } from '../../i18n'
import { ConfirmDialog } from '../common/ConfirmDialog'

const message = (error: unknown) => (error instanceof Error ? error.message : String(error))

const CHECKS = {
  passed: { label: msg('Checked'), Icon: Check },
  failed: { label: msg('Failed'), Icon: X },
  unverified: { label: msg('Not checked'), Icon: CircleDashed },
}

/** La prueba de la respuesta, en la fila de sus cambios; con salida, se despliega. */
export function TurnCheckStatus({
  check,
  open,
  onToggle,
}: {
  check: TurnCheck
  open: boolean
  onToggle: () => void
}) {
  const { label, Icon } = CHECKS[check.state]
  const detail = check.state === 'unverified' ? check.reason : check.command
  const content = (
    <>
      <span
        className={`flex shrink-0 items-center gap-1${check.state === 'failed' ? ' text-app-error' : ''}`}
      >
        <Icon aria-hidden="true" className="size-3.5" />
        {t(label)}
      </span>
      {detail && (
        <>
          <span aria-hidden="true">·</span>
          <span
            className={`min-w-0 truncate${check.state === 'unverified' ? '' : ' font-mono'}`}
            title={detail}
          >
            {detail}
          </span>
        </>
      )}
    </>
  )
  if (!check.output) return <span className="flex min-w-0 items-center gap-1">{content}</span>
  return (
    <button
      type="button"
      aria-expanded={open}
      onClick={onToggle}
      className="flex min-w-0 items-center gap-1 rounded-control px-1.5 py-0.5 hover:text-app hover:bg-app-elevated"
    >
      {content}
    </button>
  )
}

export function TurnCheckOutput({ output }: { output: string }) {
  return (
    <pre className="mt-1 max-h-60 overflow-auto whitespace-pre-wrap break-words font-mono text-xs">
      {output}
    </pre>
  )
}

/** Fila al final de una respuesta que cambió archivos: deshacerlos o rehacerlos. */
export function TurnChanges({
  sessionId,
  projectId,
  turnId,
  changes,
  disabled,
  onChanged,
}: {
  sessionId: string
  projectId: string | null
  turnId: string
  changes: TurnChangesInfo
  disabled?: boolean
  onChanged: () => unknown
}) {
  const [dialog, setDialog] = useState<(FileChangesPreview & { action: 'undo' | 'redo' }) | null>(
    null,
  )
  const [busy, setBusy] = useState(false)
  const [showOutput, setShowOutput] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const undone = changes.state === 'undone'

  const restore = async (action: 'undo' | 'redo', fingerprint: string) => {
    await restoreFileChanges(sessionId, projectId, turnId, action, fingerprint)
    setDialog(null)
    await onChanged()
  }
  const open = async (action: 'undo' | 'redo') => {
    setBusy(true)
    setError(null)
    try {
      const preview = await getFileChanges(sessionId, projectId, turnId, action)
      if (action === 'redo' && !preview.files.some((file) => file.editedLater))
        await restore(action, preview.fingerprint)
      else setDialog({ ...preview, action })
    } catch (failure) {
      setError(message(failure))
    } finally {
      setBusy(false)
    }
  }
  const confirm = async () => {
    if (!dialog || busy) return
    setBusy(true)
    setError(null)
    try {
      await restore(dialog.action, dialog.fingerprint)
    } catch (failure) {
      setError(message(failure))
      // La carpeta cambió desde la vista previa: la lista se recarga.
      await getFileChanges(sessionId, projectId, turnId, dialog.action)
        .then((preview) => setDialog({ ...preview, action: dialog.action }))
        .catch(() => setDialog(null))
    } finally {
      setBusy(false)
    }
  }

  const label = dialog?.action === 'redo' ? t('Redo') : t('Undo')
  const Icon = undone ? Redo2 : Undo2
  return (
    <div data-turn-changes="" className="py-1 text-sm text-app-muted">
      <div className="flex min-w-0 items-center gap-2">
        <span className="shrink-0 tabular-nums">
          {tn(changes.files, '{count} file', '{count} files')}{' '}
          {undone ? t('restored') : t('changed')}
        </span>
        {(!undone || changes.canRedo) && (
          <button
            type="button"
            aria-label={undone ? t('Redo') : t('Undo')}
            disabled={disabled || busy}
            onClick={() => void open(undone ? 'redo' : 'undo')}
            className="flex items-center gap-1 rounded-control px-1.5 py-0.5 hover:text-app hover:bg-app-elevated disabled:opacity-50"
          >
            <Icon aria-hidden="true" className="size-3.5" />
            {undone ? t('Redo') : t('Undo')}
          </button>
        )}
        {changes.check && (
          <TurnCheckStatus
            check={changes.check}
            open={showOutput}
            onToggle={() => setShowOutput((value) => !value)}
          />
        )}
        {error && !dialog && (
          <span role="alert" className="min-w-0 truncate text-app-error">
            {error}
          </span>
        )}
      </div>
      {showOutput && changes.check?.output && <TurnCheckOutput output={changes.check.output} />}
      {dialog && (
        <ConfirmDialog
          title={t('{label} changes from this reply?', { label })}
          confirmLabel={label}
          dontAsk={false}
          onCancel={() => {
            setDialog(null)
            setError(null)
          }}
          onConfirm={() => void confirm()}
        >
          <ul className="max-h-60 overflow-auto space-y-1 text-xs text-app-muted">
            {dialog.files.map((file) => (
              <li key={file.path} className="flex items-center gap-2">
                <span className="min-w-0 flex-1 truncate font-mono text-app" title={file.path}>
                  {file.path}
                </span>
                {file.editedLater && (
                  <span className="flex shrink-0 items-center gap-1">
                    <CircleAlert aria-hidden="true" className="size-3.5 text-app-error" />
                    {t('edited later')}
                  </span>
                )}
                <span className="shrink-0">
                  {file.effect === 'delete' ? t('deleted') : t('restored')}
                </span>
              </li>
            ))}
          </ul>
          {error && (
            <p role="alert" className="text-xs text-app-error">
              {error}
            </p>
          )}
        </ConfirmDialog>
      )}
    </div>
  )
}
