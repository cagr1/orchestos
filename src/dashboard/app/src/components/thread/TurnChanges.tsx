import { CircleAlert, Redo2, Undo2 } from 'lucide-react'
import { useState } from 'react'
import {
  type FileChangesPreview,
  getFileChanges,
  restoreFileChanges,
  type TurnChanges as TurnChangesInfo,
} from '../../api/chat'
import { ConfirmDialog } from '../common/ConfirmDialog'

const message = (error: unknown) => (error instanceof Error ? error.message : String(error))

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

  const label = dialog?.action === 'redo' ? 'Redo' : 'Undo'
  const Icon = undone ? Redo2 : Undo2
  return (
    <div data-turn-changes="" className="flex items-center gap-2 py-1 text-sm text-app-muted">
      <span className="tabular-nums">
        {changes.files} {changes.files === 1 ? 'file' : 'files'} {undone ? 'restored' : 'changed'}
      </span>
      {(!undone || changes.canRedo) && (
        <button
          type="button"
          aria-label={undone ? 'Redo' : 'Undo'}
          disabled={disabled || busy}
          onClick={() => void open(undone ? 'redo' : 'undo')}
          className="flex items-center gap-1 rounded-control px-1.5 py-0.5 hover:text-app hover:bg-app-elevated disabled:opacity-50"
        >
          <Icon aria-hidden="true" className="size-3.5" />
          {undone ? 'Redo' : 'Undo'}
        </button>
      )}
      {error && !dialog && (
        <span role="alert" className="min-w-0 truncate text-app-error">
          {error}
        </span>
      )}
      {dialog && (
        <ConfirmDialog
          title={`${label} changes from this reply?`}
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
                    edited later
                  </span>
                )}
                <span className="shrink-0">
                  {file.effect === 'delete' ? 'deleted' : 'restored'}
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
