import { useState } from 'react'
import { getFileChanges } from '../../api/chat'
import { t } from '../../i18n'
import { ConfirmDialog } from '../common/ConfirmDialog'

/** `null` = no enviar; `{}` = conservar los archivos (o no hay cambios). */
export type RewindFiles = { restoreFiles?: true; fingerprint?: string } | null

/** Al editar un mensaje anterior: pregunta qué hacer con los archivos cambiados desde ese turno. */
export function useRewindFiles() {
  const [asking, setAsking] = useState<{ resolve: (files: RewindFiles) => void } | null>(null)
  const ask = async (
    sessionId: string,
    projectId: string | null,
    turnId: string | undefined,
    changed: boolean,
  ): Promise<RewindFiles> => {
    if (!projectId || !turnId || !changed) return {}
    // Si la vista previa falla se propaga: sin saber qué hay, no se envía ni se recorta.
    const preview = await getFileChanges(sessionId, projectId, turnId, 'undo')
    if (!preview.files.length) return {}
    return new Promise((done) => {
      setAsking({
        resolve: (files) => {
          setAsking(null)
          done(files?.restoreFiles ? { ...files, fingerprint: preview.fingerprint } : files)
        },
      })
    })
  }
  const dialog = asking && (
    <ConfirmDialog
      title={t('File changes')}
      secondaryLabel={t('Keep changes')}
      confirmLabel={t('Undo changes')}
      hideCancel
      dontAsk={false}
      onCancel={() => asking.resolve(null)}
      onSecondary={() => asking.resolve({})}
      onConfirm={() => asking.resolve({ restoreFiles: true })}
    />
  )
  return { ask, dialog }
}
