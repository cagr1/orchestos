import { ChevronDown, Cpu, Search } from 'lucide-react'
import type React from 'react'
import { useState } from 'react'
import { SettingsSwitch } from '@/components/settings/primitives'
import { Button } from '@/components/ui/button'
import { Tooltip } from '@/components/ui/tooltip'
import type { TaskClass } from '../../../../../router/classify'
import { msg, t, tn } from '../../i18n'
import type { SkillItem } from '../../types/orchestos'
import { ConfirmDialog } from '../common/ConfirmDialog'
import { EmptyState } from '../common/ViewStateFeedback'
import { AddSkillDialog, type AddSkillDialogProps } from './AddSkillDialog'

interface SkillsViewProps {
  skills: SkillItem[]
  onFindLibrarySkills?: AddSkillDialogProps['onFind']
  onAddLibrarySkill?: AddSkillDialogProps['onAdd']
  onRemoveLibrarySkill?: (id: string) => Promise<void>
  onEnableSkill?: (id: string, enabled: boolean) => Promise<void>
  onSetLibrarySkillPhases?: (id: string, phases: TaskClass[]) => Promise<void>
}

const PHASES = [
  ['plan', msg('Plan')],
  ['implement', msg('Build')],
  ['fix', msg('Fix')],
  ['review', msg('Review')],
  ['doc', msg('Docs')],
] as const

const showRow = (row: HTMLElement | null) => row?.scrollIntoView({ block: 'nearest' })

const ORIGINS = {
  project: msg('Project'),
  'user-library': msg('Library'),
  'built-in': msg('Built-in'),
}

const ROW_BORDER = 'border-[color:color-mix(in_srgb,var(--app-border)_50%,transparent)]'

export function skillWhenLabel({ id, when }: Pick<SkillItem, 'id' | 'when'>): string {
  if (when.kind === 'always') return t('Every review')
  if (when.kind === 'profile')
    return id === 'security-audit' ? t("Reviews, if you don't code") : t("Chat, if you don't code")
  if (when.kind === 'matched' && when.chat !== undefined)
    return when.chat ? t('Chat and tasks, when it fits') : t('Tasks, when it fits')
  if (when.kind === 'matched' || !when.phases.length) return t('When it fits the task')
  const triggers = when.triggers.map((trigger) => trigger.replace(/_/g, ' ')).join(', ')
  if (when.phases.length === 1 && when.phases[0] === 'review')
    return triggers ? t('Reviews: {triggers}', { triggers }) : t('Every review')
  const phases = PHASES.filter(([phase]) => when.phases.includes(phase))
    .map(([, label]) => t(label))
    .join(', ')
  return triggers ? `${phases}: ${triggers}` : phases
}

function skillDetail(skill: SkillItem): string {
  const whenToUse = skill.when_to_use
  return whenToUse.length
    ? `${skill.description} Use when: ${whenToUse.join('; ')}`
    : skill.description
}

const without = <T,>(record: Record<string, T>, key: string): Record<string, T> => {
  const next = { ...record }
  delete next[key]
  return next
}

export const SkillsView: React.FC<SkillsViewProps> = ({
  skills,
  onFindLibrarySkills,
  onAddLibrarySkill,
  onRemoveLibrarySkill,
  onEnableSkill,
  onSetLibrarySkillPhases,
}) => {
  const [showAdd, setShowAdd] = useState(false)
  const [added, setAdded] = useState<string[]>([])
  const [removing, setRemoving] = useState<SkillItem | null>(null)
  const [error, setError] = useState('')
  const [warnings, setWarnings] = useState<string[]>([])
  const [pendingEnabled, setPendingEnabled] = useState<Record<string, boolean>>({})
  const [pendingPhases, setPendingPhases] = useState<Record<string, TaskClass[]>>({})
  const [openPhases, setOpenPhases] = useState<string | null>(null)
  const [searchQuery, setSearchQuery] = useState('')

  const query = searchQuery.trim().toLowerCase()
  const filteredSkills = skills.filter((skill) =>
    `${skill.name}\n${skill.description}`.toLowerCase().includes(query),
  )
  const message = (error: unknown) => (error instanceof Error ? error.message : String(error))

  const toggleEnabled = async (id: string, enabled: boolean) => {
    setPendingEnabled((previous) => ({ ...previous, [id]: enabled }))
    setError('')
    try {
      await onEnableSkill?.(id, enabled)
    } catch (error) {
      setError(message(error))
    } finally {
      setPendingEnabled((previous) => without(previous, id))
    }
  }

  const savePhases = async (id: string, phases: TaskClass[]) => {
    setPendingPhases((previous) => ({ ...previous, [id]: phases }))
    setError('')
    try {
      await onSetLibrarySkillPhases?.(id, phases)
    } catch (error) {
      setError(message(error))
    } finally {
      setPendingPhases((previous) => without(previous, id))
    }
  }

  return (
    <div data-view="skills" className="flex min-h-full flex-1 flex-col overflow-hidden">
      <div data-view-header="skills" className="flex items-center justify-between gap-3 px-6 py-3">
        <div className="relative">
          <Search className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-app-muted" />
          <input
            type="text"
            aria-label={t('Search skills')}
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={t('Search skills...')}
            className="h-7 w-56 rounded-control bg-app-elevated pl-8 pr-3 text-xs text-app placeholder:text-app-muted focus:outline-none"
          />
        </div>
        <Button
          size="compact"
          onClick={() => {
            setError('')
            setShowAdd(true)
          }}
          disabled={!onAddLibrarySkill}
        >
          {t('Add skill')}
        </Button>
      </div>

      {error && !showAdd && (
        <p role="alert" className="px-6 text-xs text-app-error">
          {error}
        </p>
      )}
      {warnings.map((warning) => (
        <p key={warning} role="status" className="px-6 text-xs text-app-muted">
          {warning}
        </p>
      ))}
      {showAdd && onFindLibrarySkills && onAddLibrarySkill && (
        <AddSkillDialog
          onFind={onFindLibrarySkills}
          onAdd={onAddLibrarySkill}
          onClose={() => setShowAdd(false)}
          onAdded={({ ids, warnings }) => {
            setWarnings(warnings)
            setSearchQuery('')
            setAdded(ids)
          }}
        />
      )}

      {removing && (
        <ConfirmDialog
          title={t('Remove skill?')}
          body={removing.name}
          confirmLabel={t('Remove')}
          dontAsk={false}
          onCancel={() => setRemoving(null)}
          onConfirm={async () => {
            const { id } = removing
            setRemoving(null)
            setError('')
            try {
              await onRemoveLibrarySkill?.(id)
            } catch (error) {
              setError(message(error))
            }
          }}
        />
      )}

      <div data-view-content="skills" className="flex-1 overflow-y-auto px-6 pb-6">
        {filteredSkills.length === 0 ? (
          <EmptyState
            icon={Cpu}
            title={skills.length ? t('No matching skills') : t('No skills yet')}
            description={
              skills.length
                ? t('Try another name or description.')
                : t('Skills appear here when the project or the library provides one.')
            }
          />
        ) : (
          filteredSkills.map((skill) => {
            const phases = pendingPhases[skill.id] ?? skill.phases
            const editable = skill.origin === 'user-library' && !!onSetLibrarySkillPhases
            const when = skillWhenLabel(skill)
            const open = openPhases === skill.id
            return (
              <div
                key={skill.id}
                data-skill-row={skill.id}
                ref={skill.id === added[0] ? showRow : undefined}
                className={`border-b ${ROW_BORDER} ${added.includes(skill.id) ? 'bg-app-elevated' : ''}`}
              >
                <div className="grid h-11 grid-cols-[minmax(0,1fr)_4rem_minmax(0,1fr)_7rem_4.5rem_2.25rem] items-center gap-3 px-3 text-xs text-app-muted">
                  <Tooltip content={skillDetail(skill)}>
                    <button
                      type="button"
                      className="cursor-help truncate text-left text-[13px] font-medium text-app"
                    >
                      {skill.name}
                    </button>
                  </Tooltip>
                  <span>{t(ORIGINS[skill.origin])}</span>
                  {editable ? (
                    <button
                      type="button"
                      data-skill-when
                      aria-expanded={open}
                      aria-label={t('Edit phases of {name}: {when}', { name: skill.name, when })}
                      className="flex min-w-0 items-center gap-1 text-left hover:text-app"
                      onClick={() => setOpenPhases(open ? null : skill.id)}
                    >
                      <span className="truncate">{when}</span>
                      <ChevronDown className="h-3 w-3 shrink-0" />
                    </button>
                  ) : (
                    <span data-skill-when className="truncate" title={when}>
                      {when}
                    </span>
                  )}
                  <span className="text-right tabular-nums">
                    {tn(skill.usageRuns, '{count} run', '{count} runs')}
                  </span>
                  <span className="flex justify-end">
                    {skill.origin === 'user-library' && onRemoveLibrarySkill && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="compact"
                        aria-label={t('Remove {name}', { name: skill.name })}
                        onClick={() => setRemoving(skill)}
                      >
                        {t('Remove')}
                      </Button>
                    )}
                  </span>
                  {skill.when.kind !== 'always' && (
                    <SettingsSwitch
                      aria-label={t('Use in this project {name}', { name: skill.name })}
                      checked={pendingEnabled[skill.id] ?? skill.enabled}
                      disabled={skill.id in pendingEnabled || !onEnableSkill}
                      onChange={(event) => toggleEnabled(skill.id, event.target.checked)}
                    />
                  )}
                </div>
                {editable && open && (
                  <div className="flex items-center gap-2 px-3 pb-2 text-xs text-app-muted">
                    <span>{t('Applies in')}</span>
                    {PHASES.map(([phase, label]) => {
                      const pressed = phases.includes(phase)
                      return (
                        <button
                          key={phase}
                          type="button"
                          aria-pressed={pressed}
                          disabled={skill.id in pendingPhases}
                          className={`inline-flex h-7 shrink-0 items-center rounded-control px-2 text-[12.5px] font-medium transition-colors disabled:opacity-50 ${
                            pressed
                              ? 'bg-app-elevated text-app'
                              : 'text-app-muted hover:bg-app-elevated hover:text-app'
                          }`}
                          onClick={() =>
                            savePhases(
                              skill.id,
                              pressed
                                ? phases.filter((value) => value !== phase)
                                : [...phases, phase],
                            )
                          }
                        >
                          {t(label)}
                        </button>
                      )
                    })}
                  </div>
                )}
              </div>
            )
          })
        )}
      </div>
    </div>
  )
}
