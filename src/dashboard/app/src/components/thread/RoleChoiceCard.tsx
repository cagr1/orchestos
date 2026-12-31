import { useEffect, useState } from 'react'
import { type CliModelCatalog, getCliModels } from '@/api/chat'
import { getConfig, getProviders, type ProviderSnapshot, saveConfig } from '@/api/settings'
import { Button } from '@/components/ui/button'
import { t } from '../../i18n'

export interface RoleChoice {
  chat: { id: string; label: string }
  other: { id: string; label: string }
}

/** Aparece sin elección guardada, sin ningún rol asignado y con 2+ CLIs instalados y autenticados, incluido el del chat. */
export function roleChoiceFor(
  providers: ProviderSnapshot[],
  chatCli: string,
  saved: 'solo' | 'team' | null | undefined,
  assignments?: Record<string, unknown> | null,
): RoleChoice | null {
  if (saved) return null
  if (assignments && Object.values(assignments).some(Boolean)) return null
  const ready = providers.filter(
    (provider) => provider.installed && provider.functional && provider.auth.status === 'ok',
  )
  const chat = ready.find((provider) => provider.id === chatCli)
  const other = ready.find((provider) => provider.id !== chatCli)
  if (!chat || !other) return null
  return {
    chat: { id: chat.id, label: chat.label },
    other: { id: other.id, label: other.label },
  }
}

/** The composer's short label for the chat model ("Opus 5.5"), or the raw id when the catalog does not list it. */
export function chatModelLabel(catalogs: CliModelCatalog[], cli: string, model: string): string {
  return (
    catalogs.find((catalog) => catalog.id === cli)?.models.find((option) => option.id === model)
      ?.short ?? model
  )
}

/** Solo no asigna ningún rol; Team asigna el Revisor al otro CLI. */
export function roleChoiceBody(kind: 'solo' | 'team', choice: RoleChoice): Record<string, unknown> {
  return kind === 'solo'
    ? { roleChoice: 'solo' }
    : {
        roleChoice: 'team',
        roleAssignments: { reviewer: { agent: choice.other.id, model: '' } },
      }
}

export function RoleChoiceCardContent({
  choice,
  chatModel,
  error,
  onSolo,
  onTeam,
}: {
  choice: RoleChoice
  chatModel: string
  error?: string
  onSolo: () => void
  onTeam: () => void
}) {
  return (
    <div
      data-role-choice
      className="mt-3 flex flex-col gap-2 whitespace-normal rounded-card border border-app bg-app-surface p-4"
    >
      <span className="text-sm font-semibold text-app">
        {t('{agents} detected', { agents: `${choice.chat.label} · ${choice.other.label}` })}
      </span>
      <div className="flex items-center gap-2">
        <Button variant="secondary" size="compact" onClick={onSolo}>
          {t('Solo {agent}', { agent: chatModel || choice.chat.label })}
        </Button>
        <Button variant="secondary" size="compact" onClick={onTeam}>
          {t('Team — {writer} writes · {reviewer} reviews', {
            writer: choice.chat.label,
            reviewer: choice.other.label,
          })}
        </Button>
      </div>
      {error && (
        <div role="alert" className="text-xs text-app-error">
          {error}
        </div>
      )}
    </div>
  )
}

export function RoleChoiceCard({
  projectId,
  chatCli,
  chatModel,
  onShownChange,
}: {
  projectId: string
  chatCli: string
  chatModel: string
  onShownChange?: (shown: boolean) => void
}) {
  const [choice, setChoice] = useState<RoleChoice | null>(null)
  const [modelLabel, setModelLabel] = useState(chatModel)
  const [error, setError] = useState('')
  useEffect(() => {
    onShownChange?.(choice !== null)
  }, [choice, onShownChange])
  useEffect(() => () => onShownChange?.(false), [onShownChange])
  useEffect(() => {
    let active = true
    // Without this the card would keep offering roles computed for the previous chat CLI.
    setChoice(null)
    void Promise.all([
      getProviders(false, projectId),
      getConfig(projectId),
      chatModel ? getCliModels().catch(() => []) : Promise.resolve([]),
    ])
      .then(([{ providers }, config, catalogs]) => {
        if (!active) return
        setModelLabel(chatModelLabel(catalogs, chatCli, chatModel))
        setChoice(roleChoiceFor(providers, chatCli, config.roleChoice, config.roleAssignments))
      })
      .catch(() => {
        if (active) setChoice(null)
      })
    return () => {
      active = false
    }
  }, [projectId, chatCli, chatModel])
  if (!choice) return null
  // Solo no asigna nada: el Revisor sigue al agente que ejecutó la tarea.
  const save = async (body: Record<string, unknown>) => {
    setError('')
    try {
      await saveConfig(body, projectId)
      setChoice(null)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    }
  }
  return (
    <RoleChoiceCardContent
      choice={choice}
      chatModel={modelLabel}
      error={error}
      onSolo={() => void save(roleChoiceBody('solo', choice))}
      onTeam={() => void save(roleChoiceBody('team', choice))}
    />
  )
}
