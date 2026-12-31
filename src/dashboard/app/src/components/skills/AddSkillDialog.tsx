import type React from 'react'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import type { FoundSkillRow } from '../../api/projectTabs'
import { t } from '../../i18n'

export interface AddSkillDialogProps {
  onFind: (url: string) => Promise<FoundSkillRow[]>
  onAdd: (url: string, paths?: string[]) => Promise<{ ids: string[]; warnings: string[] }>
  onAdded: (result: { ids: string[]; warnings: string[] }) => void
  onClose: () => void
}

/** Link first; the list appears only when the link holds several skills. */
export const AddSkillDialog: React.FC<AddSkillDialogProps> = ({
  onFind,
  onAdd,
  onAdded,
  onClose,
}) => {
  const [url, setUrl] = useState('')
  const [found, setFound] = useState<FoundSkillRow[] | null>(null)
  const [chosen, setChosen] = useState<string[]>([])
  const [busy, setBusy] = useState<'finding' | 'adding' | null>(null)
  const [error, setError] = useState('')

  const add = async (paths?: string[]) => {
    setBusy('adding')
    onAdded(await onAdd(url, paths))
    onClose()
  }

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    setError('')
    try {
      if (found) return await add(chosen)
      setBusy('finding')
      const skills = await onFind(url)
      const [only] = skills
      if (!only || skills.length > 1) setFound(skills)
      else if (only.installed) setError(t('{name} is already added', { name: only.name }))
      else await add([only.path])
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(null)
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t('Add skill')}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-xs"
    >
      <form
        className="w-full max-w-md space-y-4 rounded-card border border-app bg-app-surface p-5 text-xs shadow-2xl"
        onSubmit={submit}
      >
        <h2 className="text-sm font-semibold text-app">{t('Add skill')}</h2>
        <label className="block space-y-2 text-app-muted">
          <span>{t('Link')}</span>
          <input
            required
            type="text"
            value={url}
            placeholder={'https://github.com/owner/repo'}
            disabled={busy !== null}
            onChange={(event) => {
              setUrl(event.target.value)
              setFound(null)
              setChosen([])
              setError('')
            }}
            className="h-8 w-full rounded-control border border-app bg-app-elevated px-3 text-xs text-app placeholder:text-app-muted focus:outline-none"
          />
        </label>
        {found && (
          <ul data-found-skills className="max-h-64 overflow-y-auto">
            {found.map((skill) => (
              <li key={skill.path}>
                <label className="flex h-11 items-center gap-2 rounded-control px-1 hover:bg-app-elevated">
                  <input
                    type="checkbox"
                    aria-label={skill.name}
                    checked={skill.installed || chosen.includes(skill.path)}
                    disabled={skill.installed || busy !== null}
                    onChange={(event) =>
                      setChosen((paths) =>
                        event.target.checked
                          ? [...paths, skill.path]
                          : paths.filter((path) => path !== skill.path),
                      )
                    }
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium text-app">{skill.name}</span>
                    <span className="block truncate text-app-muted" title={skill.description}>
                      {skill.description}
                    </span>
                  </span>
                  {skill.installed && <span className="text-app-muted">{t('Added')}</span>}
                </label>
              </li>
            ))}
          </ul>
        )}
        {error && (
          <p role="alert" className="text-app-error">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2 border-t border-app pt-2">
          <Button
            type="button"
            variant="ghost"
            size="compact"
            disabled={busy !== null}
            onClick={onClose}
          >
            {t('Cancel')}
          </Button>
          <Button
            type="submit"
            size="compact"
            disabled={busy !== null || (found !== null && !chosen.length)}
          >
            {busy === 'finding'
              ? t('Finding…')
              : busy === 'adding'
                ? t('Adding…')
                : found
                  ? chosen.length
                    ? t('Add {count}', { count: chosen.length })
                    : t('Add')
                  : t('Find')}
          </Button>
        </div>
      </form>
    </div>
  )
}
