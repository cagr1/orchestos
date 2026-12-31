import { ChevronRight } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import type { InstructionFile } from '../../../../../context/instructions'
import { saveExplorerFile } from '../../api/explorer'
import { createInstructions, getInstructions } from '../../api/project'
import { t } from '../../i18n'
import { docLinks } from '../../lib/docLinks'
import { CodeEditor } from '../dev/CodeEditor'
import { SettingsGroup } from '../settings/primitives'
import { ThreadMarkdown } from '../thread/ThreadMarkdown'

interface Edit {
  name: string
  draft: string
  /** Disk version the draft started from; null for a file not created yet. */
  mtimeMs: number | null
  conflict?: { content: string; mtimeMs: number }
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error))

function status(file: InstructionFile): string {
  if (!file.exists) return t('Missing')
  if (file.id === 'context') return t('Not sent')
  return [...file.readers, file.truncatedForApi ? t('API: first 32 KB') : '']
    .filter(Boolean)
    .join(' · ')
}

export function InstructionsView({ projectId }: { projectId: string }) {
  const [files, setFiles] = useState<InstructionFile[]>()
  const [open, setOpen] = useState<string>()
  const [edit, setEdit] = useState<Edit>()
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string>()
  const [loadError, setLoadError] = useState<string>()

  const load = useCallback(async () => {
    try {
      setFiles(await getInstructions(projectId))
      setLoadError(undefined)
    } catch (cause) {
      setLoadError(message(cause))
    }
  }, [projectId])

  useEffect(() => {
    void load()
    window.addEventListener('focus', load)
    return () => window.removeEventListener('focus', load)
  }, [load])

  const save = async (expectedMtimeMs = edit?.mtimeMs) => {
    if (!edit || saving) return
    setSaving(true)
    setError(undefined)
    try {
      if (expectedMtimeMs == null) {
        const result = await createInstructions(projectId, edit.name, edit.draft)
        if (result.conflict) throw new Error(`${edit.name} already exists. Cancel to see it.`)
      } else {
        const result = await saveExplorerFile(edit.name, edit.draft, expectedMtimeMs, projectId)
        if (result.conflict) {
          setEdit({ ...edit, conflict: result })
          return
        }
      }
      setEdit(undefined)
      await load()
    } catch (cause) {
      setError(message(cause))
    } finally {
      setSaving(false)
    }
  }

  const close = () => {
    setEdit(undefined)
    setError(undefined)
    void load()
  }

  return (
    <div data-view="context" className="flex min-h-full flex-1 flex-col">
      <div data-view-content="context" className="flex flex-col gap-2 px-6 py-4">
        {loadError ? (
          <p role="alert" className="text-xs text-app-error">
            {loadError}
          </p>
        ) : null}
        {!files ? (
          !loadError && (
            <p role="status" className="text-xs text-app-muted">
              {t('Loading…')}
            </p>
          )
        ) : (
          <SettingsGroup>
            {files.map((file) => {
              const expanded = open === file.name
              const editing = edit?.name === file.name ? edit : undefined
              return (
                <div key={file.name} data-instruction-file={file.name}>
                  <div className="flex min-h-[52px] items-center gap-4 px-4 py-2">
                    <button
                      type="button"
                      aria-expanded={expanded}
                      // Another row would drop the unsaved draft.
                      disabled={!file.exists || !!edit}
                      onClick={() => {
                        setOpen(expanded ? undefined : file.name)
                        close()
                      }}
                      className="flex min-w-0 flex-1 items-center gap-2 text-left"
                    >
                      <ChevronRight
                        aria-hidden="true"
                        className={`size-3.5 shrink-0 text-app-muted transition-transform ${expanded ? 'rotate-90' : ''} ${file.exists ? '' : 'invisible'}`}
                      />
                      <span className="truncate text-[13px] font-medium text-app">{file.name}</span>
                    </button>
                    <span data-instruction-readers className="text-xs text-app-muted">
                      {status(file)}
                    </span>
                    {file.editable && !edit && (expanded || !file.exists) ? (
                      <Button
                        size="sm"
                        variant="tertiary"
                        onClick={() => {
                          setError(undefined)
                          setOpen(file.name)
                          setEdit({ name: file.name, draft: file.content, mtimeMs: file.mtimeMs })
                        }}
                      >
                        {file.exists ? t('Edit') : t('Create')}
                      </Button>
                    ) : null}
                  </div>
                  {editing ? (
                    <div className="flex flex-col gap-2 border-t border-app px-4 py-3">
                      {editing.conflict ? (
                        <div
                          data-file-conflict
                          className="flex items-center gap-2 text-xs text-app"
                        >
                          <span className="flex-1">{t('Changed on disk')}</span>
                          <Button
                            size="sm"
                            variant="tertiary"
                            onClick={() => void save(editing.conflict?.mtimeMs)}
                          >
                            {t('Keep mine')}
                          </Button>
                          <Button
                            size="sm"
                            variant="tertiary"
                            onClick={() =>
                              editing.conflict &&
                              setEdit({
                                name: editing.name,
                                draft: editing.conflict.content,
                                mtimeMs: editing.conflict.mtimeMs,
                              })
                            }
                          >
                            {t('Reload')}
                          </Button>
                        </div>
                      ) : null}
                      {error ? (
                        <p role="alert" className="text-xs text-app-error">
                          {error}
                        </p>
                      ) : null}
                      {/* Text typed while saving would be lost when the editor closes. */}
                      <div
                        inert={saving}
                        className="h-80 overflow-hidden rounded-control border border-app"
                      >
                        <CodeEditor
                          path={file.name}
                          value={editing.draft}
                          onChange={(draft) =>
                            setEdit((current) => current && { ...current, draft })
                          }
                          onSave={() => void save()}
                        />
                      </div>
                      <div className="flex justify-end gap-2">
                        <Button size="sm" variant="ghost" disabled={saving} onClick={close}>
                          {t('Cancel')}
                        </Button>
                        <Button
                          size="sm"
                          disabled={saving || !!editing.conflict}
                          onClick={() => void save()}
                        >
                          {t('Save')}
                        </Button>
                      </div>
                    </div>
                  ) : expanded && file.exists ? (
                    <div className="max-h-96 overflow-auto border-t border-app px-4 py-3 text-sm">
                      <ThreadMarkdown text={docLinks(file.content)} streaming={false} />
                    </div>
                  ) : null}
                </div>
              )
            })}
          </SettingsGroup>
        )}
      </div>
    </div>
  )
}
