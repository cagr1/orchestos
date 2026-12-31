import { Bot, Plus, X } from 'lucide-react'
import type React from 'react'
import { useEffect, useState } from 'react'
import { getCliModels } from '../../api/chat'
import { getConfig } from '../../api/settings'
import { t } from '../../i18n'
import { ProviderLogo } from '../common/ProviderLogos'

interface ExecutorMode {
  id: string
  label: string
  detected: boolean
  session?: 'chat' | 'terminal' | null
}

interface NewAgentSelectorModalProps {
  isOpen: boolean
  projectName?: string
  isChatMode?: boolean
  onClose: () => void
  projectOptions?: Array<{ id: string; name: string }>
  selectedProjectId?: string | null
  onCreateAgent: (
    cliId: string,
    modelName: string,
    title: string,
    projectId?: string | null,
    firstMessage?: string,
  ) => void
}

export const NewAgentSelectorModal: React.FC<NewAgentSelectorModalProps> = ({
  isOpen,
  projectName = t('Workspace'),
  isChatMode = false,
  onClose,
  onCreateAgent,
}) => {
  const [selectedCli, setSelectedCli] = useState('claude')
  const [agentTitle, setAgentTitle] = useState('')
  const [modes, setModes] = useState<ExecutorMode[]>([])

  useEffect(() => {
    if (!isOpen) return
    let disposed = false
    const modesPromise = fetch('/api/system/executor-modes').then((response) => {
      if (!response.ok) throw new Error(String(response.status))
      return response.json() as Promise<{ modes: ExecutorMode[] }>
    })
    const availablePromise = Promise.all([modesPromise, getCliModels().catch(() => [])]).then(
      ([executorModes, catalogs]) =>
        executorModes.modes.filter(
          (mode) =>
            mode.detected &&
            !catalogs.some((catalog) => catalog.id === mode.id && catalog.hidden) &&
            (isChatMode ? mode.session === 'chat' : mode.session !== null),
        ),
    )
    void availablePromise
      .then((available) => {
        if (disposed) return
        setModes(available)
        setSelectedCli((current) =>
          available.some((mode) => mode.id === current) ? current : available[0]?.id || '',
        )
      })
      .catch(() => {
        if (!disposed) setModes([])
      })
    if (isChatMode)
      void Promise.all([getConfig('none'), availablePromise])
        .then(([config, available]) => {
          if (disposed) return
          const orchestrator = config.roleAssignments?.orchestrator
          if (orchestrator && available.some((mode) => mode.id === orchestrator.agent)) {
            setSelectedCli((current) =>
              orchestrator.agent === 'opencode'
                ? current === 'opencode'
                  ? ''
                  : current
                : orchestrator.agent,
            )
            setChatModel(orchestrator.model)
          }
        })
        .catch(() => {})
    return () => {
      disposed = true
    }
  }, [isOpen, isChatMode])

  const [chatModel, setChatModel] = useState('')

  if (!isOpen) return null

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    const opt = modes.find((o) => o.id === selectedCli)
    if (!opt) return
    const defaultTitle = isChatMode
      ? `Chat with ${opt.label}`
      : `Agent: ${opt.label} on ${projectName}`
    // En Chat el campo es el primer mensaje (USO.19): el título sale de ese mensaje al enviarlo.
    const typed = agentTitle.trim()
    if (isChatMode) onCreateAgent(opt.id, chatModel, defaultTitle, null, typed || undefined)
    else onCreateAgent(opt.id, chatModel, typed || defaultTitle, undefined)
    setAgentTitle('')
    onClose()
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="new-agent-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-app-bg/70 backdrop-blur-xs"
    >
      <div className="w-full max-w-md rounded-card bg-app-surface border border-app p-5 shadow-2xl space-y-4">
        <div className="flex items-center justify-between border-b border-app pb-3">
          <div className="flex items-center gap-2 text-app font-semibold text-sm">
            <Bot className="w-4 h-4 text-app-accent" />
            <h2 id="new-agent-title">
              {isChatMode
                ? t('Start New Chat with Agent')
                : t('Launch Agent in {projectName}', { projectName })}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-app-muted hover:text-app rounded-control"
            aria-label={t('Close modal')}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3.5 text-xs">
          <div>
            <label htmlFor="new-agent-title" className="block text-app-muted mb-1 font-medium">
              {isChatMode ? t('First message (optional)') : t('Session / Task Objective')}
            </label>
            <input
              id="new-agent-title"
              type="text"
              // biome-ignore lint/a11y/noAutofocus: El buscador o diálogo recién abierto debe enfocar su campo inicial.
              autoFocus
              value={agentTitle}
              onChange={(e) => setAgentTitle(e.target.value)}
              placeholder={
                isChatMode
                  ? t('Ask anything')
                  : t('e.g. Implement payment webhook verification or AST gate')
              }
              className="w-full px-3 py-1.5 rounded-control bg-app-bg border border-app text-app focus:outline-hidden focus:border-app-accent text-xs"
            />
          </div>

          <div>
            <div className="block text-app-muted mb-1.5 font-medium">
              {t('Select Agent / Engine')}
            </div>
            <div className="space-y-1.5 max-h-56 overflow-y-auto pr-1">
              {modes.map((opt) => {
                const isSelected = selectedCli === opt.id
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setSelectedCli(opt.id)}
                    className={`w-full text-left p-2.5 rounded-card border transition-all flex items-start gap-2.5 ${
                      isSelected
                        ? 'bg-app-elevated border-app-accent text-app shadow-xs'
                        : 'bg-app-bg border-app text-app-muted hover:border-app hover:text-app'
                    }`}
                  >
                    <div className="mt-0.5">
                      <ProviderLogo id={opt.id} className="w-4 h-4 text-app-accent" />
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-xs text-app">{opt.label}</span>
                      </div>
                    </div>
                  </button>
                )
              })}
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-app">
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 rounded-control text-app-muted hover:text-app hover:bg-app-elevated transition-colors"
            >
              {t('Cancel')}
            </button>
            <button
              type="submit"
              disabled={!selectedCli}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-control bg-app-accent text-app-bg font-semibold hover:opacity-90 transition-opacity"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{isChatMode ? t('Start Chat') : t('Launch Agent')}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
