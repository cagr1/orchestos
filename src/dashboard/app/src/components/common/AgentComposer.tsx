import {
  AlertCircle,
  ArrowUp,
  Brain,
  Check,
  ChevronDown,
  Hand,
  Loader2,
  Mic,
  Paperclip,
  PenLine,
  RotateCw,
  Square,
  Terminal,
  X,
  Zap,
} from 'lucide-react'
import type React from 'react'
import { Fragment, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { IconSwap } from '@/components/ui/icon-swap'
import { Tooltip } from '@/components/ui/tooltip'
import {
  type CliCommand,
  type CliModelOption,
  getCachedSessionContext,
  getChatModels,
  getCliCommands,
  getCliModels,
  runCliCommand,
  subscribeSessionContext,
  uploadChatFile,
} from '../../api/chat'
import { findExplorerFiles } from '../../api/explorer'
import { getLocalProvider } from '../../api/settings'
import { useLocalProviderOnFocus } from '../../hooks/useLocalProviderOnFocus'
import {
  type ComposerMessageContext,
  cancelQueuedChatMessage,
  chatQueueDeleted,
  chatQueueSending,
  lockChatQueue,
  nextQueuedChatMessage,
  type QueuedMessage,
  readChatQueue,
  retryQueuedChatMessage,
  settleQueuedChatMessage,
  subscribeChatQueue,
  takeQueuedChatMessage,
  unlockChatQueue,
  writeChatQueue,
} from '../../lib/chat-queue'
import { isMacPlatform, sendIntent, useChatSettings } from '../../lib/chat-settings'
import {
  readComposerDraft,
  readComposerEffort,
  subscribeComposerDrafts,
  writeComposerDraft,
  writeComposerEffort,
} from '../../lib/composer-drafts'
import { consumeComposerFiles, subscribeComposerFiles } from '../../lib/composer-pending-files'
import { useDictation } from '../../lib/use-dictation'
import type { ApprovalMode, ChatAttachment } from '../../types/orchestos'
import { Button } from '../ui/button'
import { FileThumbnail } from '../ui/file-thumbnail'
import { ActionMenuButton } from './ActionMenuButton'
import { ContextRing } from './ContextRing'
import { DictationBar } from './DictationBar'
import { ProviderLogo } from './ProviderLogos'

export function fileReferenceToken(text: string, cursor: number) {
  const match = /(?:^|\s)@([^\s@]*)$/.exec(text.slice(0, cursor))
  return match ? { start: cursor - match[1].length - 1, end: cursor, query: match[1] } : null
}

export type CliId = string

export interface CliConfig {
  id: CliId
  name: string
  defaultModel: string
  models: CliModelOption[]
  efforts: string[]
  error?: string
}

const CLIS: CliConfig[] = [
  { id: 'api', name: 'OpenRouter', defaultModel: '', models: [], efforts: [] },
  { id: 'claude', name: 'Claude', defaultModel: '', models: [], efforts: [] },
  { id: 'codex', name: 'Codex', defaultModel: '', models: [], efforts: [] },
  { id: 'deepseek', name: 'DeepSeek', defaultModel: '', models: [], efforts: [] },
  { id: 'gemini', name: 'Gemini', defaultModel: '', models: [], efforts: [] },
  { id: 'local', name: 'Local (Ollama)', defaultModel: '', models: [], efforts: [] },
]

export const LOCAL_UNAVAILABLE = 'Ollama is not running or has no models. Start it and reload.'

/**
 * WIN.13: the local agent offers the Ollama models the backend detects (`ollama/<name>`). Without models the
 * entry only exists for a local chat, carrying the reason, so the composer never sits disabled and silent.
 */
export function localCliConfig(
  models: Array<{ id: string }>,
  sessionCli?: CliId,
): CliConfig | null {
  if (!models.length)
    return sessionCli === 'local'
      ? {
          id: 'local',
          name: 'Local (Ollama)',
          defaultModel: '',
          models: [],
          efforts: [],
          error: LOCAL_UNAVAILABLE,
        }
      : null
  return {
    id: 'local',
    name: 'Local (Ollama)',
    defaultModel: models[0].id,
    models: models.map((model) => {
      const name = model.id.replace(/^ollama\//, '')
      return { id: model.id, name, short: name, vendor: 'ollama' }
    }),
    efforts: [],
  }
}

export function cliDisplayName(id: string, label?: string): string {
  if (id === 'opencode') return 'OpenCode'
  return CLIS.find((cli) => cli.id === id)?.name ?? label ?? id
}

// Alias de Claude (opus, sonnet…) y modelos sin marca conocida caen al logo del CLI que los sirve.
export function modelLogoId(model: { id: string; vendor?: string }, cliId: string): string {
  if (model.vendor) return model.vendor
  const id = model.id.toLowerCase()
  if (/\b(opus|sonnet|haiku|fable)\b/.test(id)) return 'claude'
  return /claude|anthropic|gpt|openai|codex|deepseek|gemini|kimi|grok|glm|qwen|ollama/.test(id)
    ? id
    : cliId
}

export const APPROVAL_MODES: {
  value: ApprovalMode
  label: string
  description: string
  icon: typeof Hand
}[] = [
  {
    value: 'supervised',
    label: 'Supervised',
    description: 'Asks before every edit and command',
    icon: Hand,
  },
  {
    value: 'auto-edit',
    label: 'Auto-edit',
    description: 'Edits and runs commands; asks before publishing',
    icon: PenLine,
  },
  { value: 'full', label: 'Full access', description: 'Runs without asking', icon: Zap },
]
export function readApprovalMode(storage?: Pick<Storage, 'getItem'>): ApprovalMode {
  try {
    const value = (storage ?? localStorage).getItem('orchestos.approvalMode')
    return APPROVAL_MODES.some((option) => option.value === value)
      ? (value as ApprovalMode)
      : 'auto-edit'
  } catch {
    return 'auto-edit'
  }
}
export function persistApprovalMode(mode: ApprovalMode, storage?: Pick<Storage, 'setItem'>): void {
  try {
    ;(storage ?? localStorage).setItem('orchestos.approvalMode', mode)
  } catch {
    /* Storage may be unavailable. */
  }
}

export type EffortLevel = string

/** Tope de adjuntos por mensaje (`MAX_CHAT_ATTACHMENTS`, src/dashboard/handlers/chat.ts). */
export const MAX_CHAT_ATTACHMENTS = 5

function attachmentFromFile(file: File): ChatAttachment {
  return {
    id: `att_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
    name: file.name,
    size: `${(file.size / 1024).toFixed(1)} KB`,
    type: file.type.startsWith('image/')
      ? 'image'
      : file.name.toLowerCase().endsWith('.pdf')
        ? 'pdf'
        : 'file',
    file,
    status: 'uploading',
  }
}

export function selectionFromDefaults(
  defaultCli: CliId,
  defaultModel: string | undefined,
  defaultEffort?: EffortLevel,
  lockedCli?: CliId,
) {
  return {
    cli: lockedCli ?? defaultCli,
    model: defaultModel ?? '',
    effort: defaultEffort ?? '',
  }
}

export async function sendComposerDraft(send: () => unknown): Promise<boolean> {
  try {
    return (await send()) !== false
  } catch {
    return false
  }
}

interface SlashCommand {
  cmd: string
  label: string
  source: CliCommand['source']
  plugin?: string
}

export function commandSourceLabel(command: Pick<CliCommand, 'source' | 'plugin'>): string {
  switch (command.source) {
    case 'custom':
      return 'Custom command'
    case 'skill':
      return 'Skill'
    case 'plugin':
      return command.plugin ?? ''
    default:
      return ''
  }
}

const SLASH_COMMANDS: SlashCommand[] = [
  { cmd: '/cut', label: 'Wrap up: hand off, commit and push', source: 'builtin' },
  { cmd: '/rename', label: 'Rename this conversation', source: 'builtin' },
  { cmd: '/usage', label: 'Open CLI usage', source: 'builtin' },
  { cmd: '/model', label: 'Choose model', source: 'builtin' },
  { cmd: '/archive', label: 'Archive this conversation', source: 'builtin' },
]

export function slashCommandGroups(
  text: string,
  cli: string,
  commands: CliCommand[],
  loading = false,
  mode: 'chat' | 'dev' = 'dev',
) {
  if (!/^\/[^\s]*$/.test(text)) return []
  return [
    {
      label: 'OrchestOS',
      commands: SLASH_COMMANDS.filter((command) => mode === 'dev' || command.cmd !== '/cut'),
    },
    {
      label: cliDisplayName(cli),
      ...(loading ? { loading: true } : {}),
      commands: commands
        .filter(
          (command) =>
            command.cli === cli && !SLASH_COMMANDS.some((own) => own.cmd === `/${command.name}`),
        )
        .map(
          (command): SlashCommand => ({
            cmd: `/${command.name}`,
            label: command.description,
            source: command.source,
            plugin: command.plugin,
          }),
        ),
    },
  ]
    .map((group) => ({
      ...group,
      commands: group.commands.filter((command) =>
        cli === 'codex' && command.source === 'skill'
          ? command.cmd.toLowerCase().startsWith(text.toLowerCase())
          : command.cmd.startsWith(text),
      ),
    }))
    .filter(
      (group) =>
        (mode === 'dev' || group.label === 'OrchestOS') &&
        (group.commands.length > 0 || group.loading),
    )
}

export function codexSkillPrompt(content: string, commands: CliCommand[]): string | undefined {
  const name = content.match(/^\/([^\s]+)/)?.[1]
  if (!name || SLASH_COMMANDS.some((own) => own.cmd === `/${name.toLowerCase()}`)) return
  const skill = commands.find(
    (command) =>
      command.cli === 'codex' &&
      command.kind === 'prompt' &&
      command.source === 'skill' &&
      command.name.toLowerCase() === name.toLowerCase(),
  )
  if (skill) return `$${skill.name}${content.slice(name.length + 1)}`
}

export async function sendComposerCliCommand(
  content: string,
  commands: CliCommand[],
  sessionId: string | undefined,
  projectId?: string,
  execute = runCliCommand,
  onComplete?: (message: string) => void,
  mode: 'chat' | 'dev' = 'dev',
  language: 'en' | 'es' = 'en',
): Promise<boolean> {
  const name = content.split(/\s+/)[0]?.slice(1)
  const command = commands.find(
    (command) => command.name === name && !SLASH_COMMANDS.some((own) => own.cmd === `/${name}`),
  )
  if (!content.startsWith('/') || !command) return false
  if (mode === 'chat') {
    if (command.cli === 'codex' && command.source === 'skill') return false
    onComplete?.(
      language === 'es'
        ? 'Los comandos del CLI se usan en Dev'
        : 'CLI commands are available in Dev',
    )
    return true
  }
  if (command.kind !== 'rpc') return false
  if (!sessionId) throw new Error('No Codex thread. Start a conversation first.')
  await execute(sessionId, command.name, projectId)
  onComplete?.(language === 'es' ? 'Conversación compactada' : 'Conversation compacted')
  return true
}

export function ComposerCommandStatus({ message }: { message: string | null }) {
  return message ? (
    <div role="status" className="pt-2 text-[11px] text-app-muted">
      {message}
    </div>
  ) : null
}

export interface AgentComposerProps {
  mode?: 'chat' | 'dev'
  language?: 'en' | 'es'
  onSendMessage: (
    content: string,
    attachments?: ChatAttachment[],
    cli?: string,
    model?: string,
    effort?: string,
    isShellCmd?: boolean,
    approvalMode?: ApprovalMode,
  ) => unknown
  shellMode?: boolean
  projectId?: string
  hasProject?: boolean
  contextSessionId?: string
  defaultCli?: CliId
  useCliDefaultModel?: boolean
  defaultModel?: string
  defaultEffort?: EffortLevel
  lockedCli?: CliId
  /** ERP.4.14: la config de roles aún se lee; ni aviso ni envío hasta saberlo. */
  orchestratorLoading?: boolean
  busy?: boolean
  onStop?: () => Promise<void>
  stopping?: boolean
  onSlashCommand?: (command: string, argument?: string) => void
  onSelectionChange?: (cli: CliId, model: string) => void
  className?: string
  messageContext?: ComposerMessageContext
}

const devDraftAttachments = new Map<string, ChatAttachment[]>()
const attachmentListeners = new Set<() => void>()
const emptyAttachments: ChatAttachment[] = []
const subscribeDraftAttachments = (listener: () => void) => {
  attachmentListeners.add(listener)
  return () => attachmentListeners.delete(listener)
}

export const AgentComposer: React.FC<AgentComposerProps> = ({
  onSendMessage,
  mode = 'chat',
  language = 'en',
  shellMode = false,
  hasProject = false,
  projectId,
  contextSessionId,
  defaultCli = 'claude',
  defaultModel,
  useCliDefaultModel = false,
  defaultEffort,
  lockedCli,
  orchestratorLoading = false,
  busy = false,
  onStop,
  stopping = false,
  onSlashCommand,
  onSelectionChange,
  className = '',
  messageContext,
}) => {
  const chatSettings = useChatSettings()
  const queueThread = contextSessionId ?? `new:${projectId ?? 'workspace'}`
  const currentQueueThread = useRef(queueThread)
  currentQueueThread.current = queueThread
  const queuedMessages = useSyncExternalStore(subscribeChatQueue, () => readChatQueue(queueThread))
  const [sending, setSending] = useState(false)
  const context = useSyncExternalStore(subscribeSessionContext, () =>
    getCachedSessionContext(contextSessionId),
  )
  const [availableClis, setAvailableClis] = useState<CliConfig[]>([])
  const [isLoadingModels, setIsLoadingModels] = useState(true)
  // IDs de los adjuntos que se subían cuando se pidió el envío; null = nada pendiente.
  const [sendPending, setSendPending] = useState<{
    uploads: string[]
    selectionId?: string
  } | null>(null)
  const [activeCli, setActiveCli] = useState<CliId>(lockedCli ?? defaultCli)
  const fallbackCli = CLIS.find((cli) => cli.id === (lockedCli ?? defaultCli)) ?? CLIS[0]
  const initialModel = defaultModel ?? ''
  const currentCliConfig =
    availableClis.find((c) => c.id === activeCli) ??
    (initialModel
      ? {
          ...fallbackCli,
          models: [{ id: initialModel, name: initialModel, short: initialModel }],
        }
      : fallbackCli)

  const [selectedModel, setSelectedModel] = useState<string>(
    initialModel || currentCliConfig.defaultModel || '',
  )
  const [selectedEffort, setSelectedEffort] = useState<EffortLevel>(
    readComposerEffort(queueThread) ?? defaultEffort ?? '',
  )
  // USO.48: lo elegido a mano en esta sesión gana sobre el effort de routing.
  const chooseEffort = (effort: EffortLevel) => {
    setSelectedEffort(effort)
    writeComposerEffort(queueThread, effort)
  }

  useEffect(() => {
    const next = selectionFromDefaults(defaultCli, defaultModel, defaultEffort, lockedCli)
    setActiveCli(next.cli)
    setSelectedModel(useCliDefaultModel && !defaultModel ? '' : next.model)
    setSelectedEffort(readComposerEffort(queueThread) ?? next.effort)
  }, [queueThread, lockedCli, defaultCli, defaultModel, defaultEffort, useCliDefaultModel])

  const inputText = useSyncExternalStore(subscribeComposerDrafts, () =>
    readComposerDraft(queueThread),
  )
  const setInputText = (value: React.SetStateAction<string>) => {
    writeComposerDraft(
      queueThread,
      typeof value === 'function' ? value(readComposerDraft(queueThread)) : value,
    )
  }
  const [interrupted, setInterrupted] = useState<{
    userContent: string | null
    hasAttachments: boolean
  } | null>(null)
  useEffect(() => {
    setInterrupted(null)
    if (!contextSessionId || busy) return
    const controller = new AbortController()
    const query = projectId ? '' : '?project=none'
    void fetch(`/api/chat/sessions/${encodeURIComponent(contextSessionId)}/turn-status${query}`, {
      headers: projectId ? { 'x-orchestos-project-id': projectId } : {},
      signal: controller.signal,
    })
      .then(async (response) => (response.ok ? response.json() : null))
      .then((status) => {
        if (!controller.signal.aborted && status?.kind === 'interrupted') setInterrupted(status)
      })
      .catch(() => {})
    return () => controller.abort()
  }, [contextSessionId, projectId, busy])
  const [referenceToken, setReferenceToken] = useState<ReturnType<typeof fileReferenceToken>>(null)
  const [referenceFiles, setReferenceFiles] = useState<string[]>([])
  const [referenceError, setReferenceError] = useState(false)
  const [referenceLoading, setReferenceLoading] = useState(false)
  const [activeReferenceIndex, setActiveReferenceIndex] = useState(0)
  useEffect(() => {
    setReferenceFiles([])
    setReferenceError(false)
    setReferenceLoading(!!referenceToken && !!projectId)
    setActiveReferenceIndex(0)
    if (!referenceToken || !projectId) return
    const controller = new AbortController()
    const timer = setTimeout(() => {
      void findExplorerFiles(referenceToken.query, projectId, controller.signal)
        .then((files) => {
          if (!controller.signal.aborted) {
            setReferenceFiles(files.map((file) => file.path))
            setReferenceLoading(false)
          }
        })
        .catch(() => {
          if (!controller.signal.aborted) {
            setReferenceError(true)
            setReferenceLoading(false)
          }
        })
    }, 200)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [referenceToken, projectId])
  const [isShellMode, setIsShellMode] = useState(false)
  const [showSlashMenu, setShowSlashMenu] = useState(false)
  const [cliCommands, setCliCommands] = useState<{
    cli: string
    projectId?: string
    commands: CliCommand[]
  }>({ cli: '', commands: [] })
  const activeCommands =
    cliCommands.cli === activeCli && cliCommands.projectId === projectId ? cliCommands.commands : []
  const commandsLoading = cliCommands.cli !== activeCli || cliCommands.projectId !== projectId
  const slashGroups = slashCommandGroups(
    inputText,
    activeCli,
    activeCommands,
    commandsLoading,
    mode,
  )
  const slashCommands = slashGroups.flatMap((group) => group.commands)
  const [slashIndex, setSlashIndex] = useState(0)
  const selectedSlashIndex = Math.min(slashIndex, slashCommands.length - 1)
  const selectedSlashCommand = slashCommands[selectedSlashIndex]?.cmd
  const selectedSlashRef = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (showSlashMenu && selectedSlashCommand)
      selectedSlashRef.current?.scrollIntoView({ block: 'nearest' })
  }, [showSlashMenu, selectedSlashCommand])
  useEffect(() => {
    let cancelled = false
    void getCliCommands(activeCli, projectId)
      .then((commands) => {
        if (!cancelled) setCliCommands({ cli: activeCli, projectId, commands })
      })
      .catch(() => {
        if (!cancelled) setCliCommands({ cli: activeCli, projectId, commands: [] })
      })
    return () => {
      cancelled = true
    }
  }, [activeCli, projectId])
  const [commandStatus, setCommandStatus] = useState<{
    message: string
    sessionId?: string
    cli: string
    projectId?: string
  } | null>(null)
  useEffect(() => {
    if (!commandStatus) return
    const timer = setTimeout(() => setCommandStatus(null), 4000)
    return () => clearTimeout(timer)
  }, [commandStatus])
  const [showDropdown, setShowDropdown] = useState(false)
  const [approvalMode, setApprovalMode] = useState<ApprovalMode>(() => readApprovalMode())
  const [showApprovalMenu, setShowApprovalMenu] = useState(false)
  const approvalMenuRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!showApprovalMenu) return
    const close = (event: MouseEvent) => {
      if (!approvalMenuRef.current?.contains(event.target as Node)) setShowApprovalMenu(false)
    }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [showApprovalMenu])
  const [showEffortMenu, setShowEffortMenu] = useState(false)
  const effortMenuRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!showEffortMenu) return
    const close = (event: MouseEvent) => {
      if (!effortMenuRef.current?.contains(event.target as Node)) setShowEffortMenu(false)
    }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [showEffortMenu])
  const [activeModelIndex, setActiveModelIndex] = useState(0)
  const persistentAttachments = mode === 'dev' && !!contextSessionId
  const [localAttachments, setLocalAttachments] = useState<ChatAttachment[]>([])
  const storedAttachments = useSyncExternalStore(
    subscribeDraftAttachments,
    () => devDraftAttachments.get(queueThread) ?? emptyAttachments,
  )
  const attachments = persistentAttachments ? storedAttachments : localAttachments
  const setAttachments = (
    update: ChatAttachment[] | ((previous: ChatAttachment[]) => ChatAttachment[]),
  ) => {
    if (!persistentAttachments) {
      setLocalAttachments(update)
      return
    }
    const next =
      typeof update === 'function'
        ? update(devDraftAttachments.get(queueThread) ?? emptyAttachments)
        : update
    if (next.length) devDraftAttachments.set(queueThread, next)
    else devDraftAttachments.delete(queueThread)
    for (const listener of attachmentListeners) listener()
  }
  const [attachError, setAttachError] = useState<string | null>(null)
  const [limitBlocked, setLimitBlocked] = useState(false)
  const [dragging, setDragging] = useState(false)
  const uploadControllers = useRef(new Map<string, AbortController>())
  useEffect(() => {
    if (persistentAttachments) return
    const controllers = uploadControllers.current
    return () => {
      for (const controller of controllers.values()) controller.abort()
      controllers.clear()
    }
  }, [persistentAttachments])

  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const composerRef = useRef<HTMLDivElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const dropdownRef = useRef<HTMLDivElement>(null)

  const { dictation, state: dictationState } = useDictation({
    scope: JSON.stringify([queueThread, projectId]),
    draft: () => readComposerDraft(queueThread),
    setDraft: setInputText,
    textarea: textareaRef,
  })
  const dictating =
    dictationState.status === 'requesting' ||
    dictationState.status === 'listening' ||
    dictationState.status === 'transcribing'
  useEffect(() => {
    if (isShellMode) dictation.cancel()
  }, [isShellMode, dictation])

  const localModelIds = useRef<string | null>(null)
  const [localRevision, setLocalRevision] = useState(0)
  useLocalProviderOnFocus((local) => {
    const ids = local.models.map((model) => model.id).join('\n')
    if (localModelIds.current !== null && ids !== localModelIds.current)
      setLocalRevision((revision) => revision + 1)
  })

  // biome-ignore lint/correctness/useExhaustiveDependencies: localRevision relee los modelos cuando Ollama cambia.
  useEffect(() => {
    let disposed = false
    void Promise.all([
      getChatModels().catch(() => []),
      getCliModels().catch(() => []),
      getLocalProvider()
        .then((local) => (local.available ? local.models : []))
        .catch(() => []),
    ]).then(([models, cliCatalogs, localModels]) => {
      if (disposed) return
      localModelIds.current = localModels.map((model) => model.id).join('\n')
      const detected: CliConfig[] = cliCatalogs
        .filter((catalog) => catalog.chat && catalog.installed)
        .map((catalog) => ({
          id: catalog.id,
          name: cliDisplayName(catalog.id, catalog.label),
          defaultModel: '',
          models: catalog.models,
          efforts: catalog.efforts,
          error: catalog.error,
        }))
      const apiModels = models.map((model) => ({
        id: model.id,
        name: model.id,
        short: model.name || model.id,
      }))
      const local = localCliConfig(localModels, lockedCli ?? defaultCli)
      if (local) detected.push(local)
      const next = apiModels.length
        ? [
            ...detected,
            {
              id: 'api' as const,
              name: 'OpenRouter',
              defaultModel: apiModels[0].name,
              models: apiModels,
              efforts: ['low', 'medium', 'high'],
            },
          ]
        : detected
      setAvailableClis(next)
      const sessionCli = lockedCli ?? defaultCli
      const sessionConfig = next.find((cli) => cli.id === sessionCli)
      if (sessionConfig?.models.length && !useCliDefaultModel) {
        setSelectedModel((current) =>
          sessionConfig.models.some((model) => model.id === current)
            ? current
            : (sessionConfig.models[0]?.id ?? current),
        )
      }
      setActiveCli((current) => {
        if (lockedCli) return lockedCli
        return next.some((cli) => cli.id === current) ? current : sessionCli
      })
      setIsLoadingModels(false)
    })
    return () => {
      disposed = true
    }
  }, [lockedCli, defaultCli, useCliDefaultModel, localRevision])

  // Sync model if CLI changes and model is not in list
  useEffect(() => {
    const valid = currentCliConfig.models.some((m) => m.id === selectedModel)
    if (!valid && currentCliConfig.models[0] && !(useCliDefaultModel && !selectedModel)) {
      setSelectedModel(
        currentCliConfig.models.some((model) => model.id === defaultModel)
          ? defaultModel!
          : currentCliConfig.models[0].id,
      )
    }
  }, [currentCliConfig, selectedModel, useCliDefaultModel, defaultModel])

  useEffect(() => {
    if (
      selectedEffort !== '' &&
      currentCliConfig.efforts.length > 0 &&
      !currentCliConfig.efforts.includes(selectedEffort)
    ) {
      setSelectedEffort(currentCliConfig.efforts[0] ?? '')
    }
  }, [currentCliConfig, selectedEffort])

  // Close dropdown on outside click
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setShowDropdown(false)
      }
    }
    if (showDropdown) {
      document.addEventListener('mousedown', handleClickOutside)
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside)
    }
  }, [showDropdown])

  const handleInputChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    const val = e.target.value

    // Check for ! shell prefix
    if (shellMode && !isShellMode && val === '!') {
      setIsShellMode(true)
      setReferenceToken(null)
      setInputText('')
      setShowSlashMenu(false)
      return
    }

    setSlashIndex(0)
    setShowSlashMenu(/^\/[^\s]*$/.test(val))

    setInputText(val)
    setReferenceToken(
      projectId && !isShellMode ? fileReferenceToken(val, e.target.selectionStart) : null,
    )
  }

  const selectReference = (path: string) => {
    if (!referenceToken) return
    const inserted = `@${path} `
    const cursor = referenceToken.start + inserted.length
    setInputText(
      inputText.slice(0, referenceToken.start) + inserted + inputText.slice(referenceToken.end),
    )
    setReferenceToken(null)
    requestAnimationFrame(() => {
      textareaRef.current?.focus()
      textareaRef.current?.setSelectionRange(cursor, cursor)
    })
  }

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (referenceToken && projectId) {
      if (e.key === 'Escape') {
        e.preventDefault()
        setReferenceToken(null)
        return
      }
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault()
        if (referenceFiles.length)
          setActiveReferenceIndex(
            (index) =>
              (index + (e.key === 'ArrowDown' ? 1 : -1) + referenceFiles.length) %
              referenceFiles.length,
          )
        return
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault()
        if (referenceFiles[activeReferenceIndex])
          selectReference(referenceFiles[activeReferenceIndex])
        return
      }
    }
    if (showSlashMenu && slashCommands.length) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault()
        setSlashIndex(
          (selectedSlashIndex + (e.key === 'ArrowDown' ? 1 : -1) + slashCommands.length) %
            slashCommands.length,
        )
        return
      }
      if ((e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) || e.key === 'Tab') {
        e.preventDefault()
        setInputText(`${selectedSlashCommand} `)
        setShowSlashMenu(false)
        return
      }
    }
    if (e.key === 'Backspace' && isShellMode && inputText === '') {
      setIsShellMode(false)
      return
    }

    if (
      sendIntent(
        {
          key: e.key,
          shiftKey: e.shiftKey,
          metaKey: e.metaKey,
          ctrlKey: e.ctrlKey,
          isComposing: e.nativeEvent.isComposing,
        },
        chatSettings.sendKey,
        isMacPlatform(),
      ) === 'send'
    ) {
      e.preventDefault()
      if (!dictating) handleSend()
    } else if (e.key === 'Escape') {
      setShowSlashMenu(false)
      setShowDropdown(false)
      if (isShellMode && inputText === '') {
        setIsShellMode(false)
      }
    }
  }

  const hasSendableAttachments = attachments.some((att) => att.status !== 'error')
  const sendContext = isShellMode ? undefined : messageContext
  // Derivado, no guardado: el aviso se va solo al quitar un archivo o la selección.
  const limitError =
    limitBlocked && overAttachmentLimit(attachments, sendContext?.attachmentCount ?? 0)
      ? `Up to ${MAX_CHAT_ATTACHMENTS} attachments per message`
      : null
  const shownAttachError = attachError ?? limitError
  useEffect(() => {
    if (limitBlocked && !limitError) setLimitBlocked(false)
  }, [limitBlocked, limitError])
  const hasDraft = !!inputText.trim() || hasSendableAttachments || !!sendContext

  const handleSend = async () => {
    if (orchestratorLoading || !hasDraft) return
    if (overAttachmentLimit(attachments, sendContext?.attachmentCount ?? 0)) {
      setLimitBlocked(true)
      return
    }
    // Un Enter durante la subida de un adjunto o la carga de modelos no se descarta: se recuerda y
    // sale al quedar listo (a la cola si el turno sigue).
    if (sendMustWait(attachments, isShellMode, isLoadingModels)) {
      setSendPending({
        uploads: attachments.filter((att) => att.status === 'uploading').map((att) => att.id),
        selectionId: sendContext?.selectionId,
      })
      return
    }
    if (!isShellMode && currentCliConfig.models.length === 0) return
    const content = inputText.trim()
    setReferenceToken(null)
    if (content.startsWith('/')) {
      const [command, ...argument] = content.split(/\s+/)
      if (command === '/cut' && mode === 'chat') {
        setAttachError('/cut is available in Dev')
        return
      }
      if (command !== '/cut' && SLASH_COMMANDS.some((item) => item.cmd === command)) {
        if (command === '/model') {
          setShowDropdown(true)
        } else {
          onSlashCommand?.(command, argument.join(' ') || undefined)
        }
        setInputText('')
        setShowSlashMenu(false)
        return
      }
    }

    let skillPrompt: string | undefined
    if (
      !isShellMode &&
      content.startsWith('/') &&
      content !== '/cut' &&
      (activeCli === 'codex' || activeCli === 'claude')
    ) {
      setSending(true)
      setAttachError(null)
      setCommandStatus(null)
      try {
        const commands =
          cliCommands.cli === activeCli && cliCommands.projectId === projectId
            ? activeCommands
            : await getCliCommands(activeCli, projectId).catch((error) => {
                if (activeCli !== 'codex') throw error
                return []
              })
        if (
          await sendComposerCliCommand(
            content,
            commands,
            contextSessionId,
            projectId,
            runCliCommand,
            (message) =>
              setCommandStatus({ message, sessionId: contextSessionId, cli: activeCli, projectId }),
            mode,
            language,
          )
        ) {
          setInputText('')
          setShowSlashMenu(false)
          return
        }
        if (activeCli === 'codex' && mode === 'dev') {
          skillPrompt = codexSkillPrompt(content, commands)
        }
      } catch (error) {
        setAttachError(error instanceof Error ? error.message : String(error))
        return
      } finally {
        setSending(false)
      }
    }

    const previousAttachments = attachments.filter((att) => att.status !== 'error')
    setInputText('')
    setAttachments([])
    setAttachError(null)
    setShowSlashMenu(false)
    setIsShellMode(false)

    sendContext?.onQueued()
    const message: QueuedMessage = {
      id: crypto.randomUUID(),
      content: skillPrompt === undefined ? content : inputText,
      ...(skillPrompt === undefined ? {} : { skillPrompt }),
      context: sendContext,
      attachments: previousAttachments,
      cli: activeCli,
      model: effectiveSelectedModel,
      effort: effortSteps.includes(selectedEffort) ? selectedEffort : undefined,
      isShellCmd: isShellMode,
      approvalMode: hasProject ? approvalMode : undefined,
    }
    if (busy || chatQueueSending(queueThread)) {
      writeChatQueue(queueThread, [...readChatQueue(queueThread), message])
      if (busy && chatSettings.whileRunning === 'stop-and-send' && onStop && !stopping)
        void onStop().catch(() => {})
      return
    }
    await transmit(message, queueThread)
  }

  const transmit = async (message: QueuedMessage, thread: string) => {
    lockChatQueue(thread)
    setSending(true)
    const accepted = await sendComposerDraft(async () => {
      let content = message.skillPrompt ?? message.content
      const attachments = [...message.attachments]
      if (message.context) {
        try {
          const prepared = await message.context.prepare()
          if (attachments.length + prepared.files.length > MAX_CHAT_ATTACHMENTS)
            throw new Error(`Up to ${MAX_CHAT_ATTACHMENTS} attachments per message`)
          for (const file of prepared.files) {
            const { fileId } = await uploadChatFile(file)
            attachments.push({ ...attachmentFromFile(file), status: 'ready', fileId })
          }
          content = content ? `${content}\n\n${prepared.content}` : prepared.content
        } catch (error) {
          setAttachError(error instanceof Error ? error.message : String(error))
          return false
        }
      }
      return onSendMessage(
        content,
        attachments.length ? attachments : undefined,
        message.cli,
        message.model,
        message.effort,
        message.isShellCmd,
        message.approvalMode,
      )
    })
    settleQueuedChatMessage(
      thread,
      message,
      accepted,
      !readComposerDraft(thread) && !devDraftAttachments.get(thread)?.length,
    )
    unlockChatQueue(thread)
    setSending(false)
  }

  useEffect(() => {
    const first = nextQueuedChatMessage(queuedMessages)
    if (!first || chatQueueDeleted(queueThread)) return
    if (first.failed) {
      setInputText((current) => (current ? `${first.content}\n${current}` : first.content))
      setAttachments((current) => [...first.attachments, ...current])
      setIsShellMode(first.isShellCmd)
      takeQueuedChatMessage(queueThread, first.id)
      return
    }
    if (busy || sending || chatQueueSending(queueThread) || orchestratorLoading || isLoadingModels)
      return
    // A selected thread owns its callback; never drain another thread through this closure.
    if (currentQueueThread.current !== queueThread) return
    // Sin `cli` toma la selección del composer: esperar a que se resincronice con el hilo nuevo.
    if (!first.cli && activeCli !== (lockedCli ?? defaultCli)) return
    if (!takeQueuedChatMessage(queueThread, first.id)) return
    // Un mensaje encolado sin CLI ni modelo (el primero de New chat, USO.19) sale con la selección
    // de este composer, como si se hubiera escrito aquí.
    void transmit(
      first.cli
        ? first
        : {
            ...first,
            cli: activeCli,
            model: effectiveSelectedModel,
            effort: effortSteps.includes(selectedEffort) ? selectedEffort : undefined,
          },
      queueThread,
    )
  })

  const handleSelectSlashCommand = (cmd: string) => {
    if (cmd === '/model') {
      setShowDropdown(true)
      setShowSlashMenu(false)
      return
    }
    setInputText(`${cmd} `)
    setShowSlashMenu(false)
    textareaRef.current?.focus()
  }

  const patchAttachment = (id: string, patch: Partial<ChatAttachment>) =>
    setAttachments((prev) => prev.map((att) => (att.id === id ? { ...att, ...patch } : att)))

  const startUpload = (att: ChatAttachment) => {
    if (!att.file) return
    const controller = new AbortController()
    uploadControllers.current.set(att.id, controller)
    patchAttachment(att.id, { status: 'uploading', error: undefined })
    uploadChatFile(att.file, controller.signal)
      .then((uploaded) => patchAttachment(att.id, { status: 'ready', fileId: uploaded.fileId }))
      .catch((error: unknown) => {
        if (controller.signal.aborted) return
        patchAttachment(att.id, {
          status: 'error',
          error: error instanceof Error ? error.message : 'Upload failed',
        })
      })
      .finally(() => {
        if (uploadControllers.current.get(att.id) === controller)
          uploadControllers.current.delete(att.id)
      })
  }

  const addFiles = (files: File[]) => {
    if (files.length === 0) return
    const room = Math.max(
      0,
      MAX_CHAT_ATTACHMENTS - attachments.length - (messageContext?.attachmentCount ?? 0),
    )
    const accepted = files.slice(0, room)
    setAttachError(
      files.length > accepted.length
        ? `Up to ${MAX_CHAT_ATTACHMENTS} attachments per message; ${files.length - accepted.length} not added.`
        : null,
    )
    const entries = accepted.map(attachmentFromFile)
    setAttachments((prev) => [...prev, ...entries])
    for (const entry of entries) startUpload(entry)
  }

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files ? Array.from(e.target.files) : []
    e.target.value = ''
    addFiles(files)
  }

  useEffect(() => {
    const consume = () => addFiles(consumeComposerFiles(queueThread))
    const unsubscribe = subscribeComposerFiles(consume)
    consume()
    return unsubscribe
  })

  const handlePaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const files = Array.from(e.clipboardData.files)
    if (files.length === 0) return
    e.preventDefault()
    addFiles(files)
  }

  const removeAttachment = (id: string) => {
    uploadControllers.current.get(id)?.abort()
    uploadControllers.current.delete(id)
    setAttachments((prev) => prev.filter((a) => a.id !== id))
  }

  const retryAttachment = (id: string) => {
    const att = attachments.find((item) => item.id === id)
    if (att) startUpload(att)
  }

  // Find short model label
  const effectiveSelectedModel =
    useCliDefaultModel && !selectedModel
      ? ''
      : currentCliConfig.models.some((model) => model.id === selectedModel)
        ? selectedModel
        : (currentCliConfig.models[0]?.id ?? selectedModel)
  const currentModelObj = currentCliConfig.models.find((m) => m.id === effectiveSelectedModel)
  const shortModelLabel = currentModelObj
    ? currentModelObj.short
    : effectiveSelectedModel.split(' ')[0] || 'CLI default'
  const effortSteps = currentModelObj?.efforts?.length
    ? currentModelObj.efforts
    : currentCliConfig.id === 'api'
      ? currentCliConfig.efforts
      : []
  const filteredModels = currentCliConfig.models
  const modelsReady = !isLoadingModels && currentCliConfig.models.length > 0

  // biome-ignore lint/correctness/useExhaustiveDependencies: un envío pendiente no viaja a otro hilo
  useEffect(() => setSendPending(null), [queueThread])
  // Un envío en espera de una subida mandaría también lo dictado.
  useEffect(() => {
    if (dictating) setSendPending(null)
  }, [dictating])

  useEffect(() => {
    if (!sendPending || dictating) return
    if (sendPending.selectionId !== sendContext?.selectionId) {
      setSendPending(null)
      return
    }
    if (sendMustWait(attachments, isShellMode, isLoadingModels)) return
    setSendPending(null)
    // Si falló la subida que se esperaba, no se manda el texto sin su archivo: queda el error a la vista.
    if (pendingUploadFailed(sendPending.uploads, attachments)) return
    void handleSend()
  })

  useEffect(() => {
    onSelectionChange?.(activeCli, effectiveSelectedModel)
  }, [activeCli, effectiveSelectedModel, onSelectionChange])

  return (
    <div className={`relative w-full ${className}`}>
      {interrupted && (
        <div
          role="status"
          className="mb-2 rounded-card border border-app bg-app-surface p-4 space-y-3"
        >
          <p className="text-xs text-app-muted">The last turn was interrupted.</p>
          {interrupted.hasAttachments && interrupted.userContent !== null && (
            <p className="text-xs text-app-muted">Attach the files again before sending.</p>
          )}
          {interrupted.userContent !== null && (
            <Button
              variant="primary"
              leadingIcon={RotateCw}
              disabled={busy || sending || orchestratorLoading || isLoadingModels}
              onClick={() => {
                const { userContent, hasAttachments } = interrupted
                if (userContent === null) return
                setInterrupted(null)
                if (hasAttachments) {
                  setInputText(userContent)
                  textareaRef.current?.focus()
                } else {
                  void transmit(
                    {
                      id: crypto.randomUUID(),
                      content: userContent,
                      attachments: [],
                      cli: activeCli,
                      model: effectiveSelectedModel,
                      effort: effortSteps.includes(selectedEffort) ? selectedEffort : undefined,
                      isShellCmd: false,
                      approvalMode: hasProject ? approvalMode : undefined,
                    },
                    queueThread,
                  )
                }
              }}
            >
              {interrupted.hasAttachments ? 'Restore message' : 'Resume'}
            </Button>
          )}
        </div>
      )}
      {sendPending !== null && (
        <div
          data-pending-message
          className="flex items-center gap-2 mb-2 px-3 py-2 rounded-control bg-app-surface border border-app text-xs text-app-muted"
        >
          <span className="flex-1">Pending</span>
          <button
            type="button"
            aria-label="Cancel pending send"
            className="p-1 rounded-control hover:bg-app-elevated hover:text-app"
            onClick={() => setSendPending(null)}
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
      {queuedMessages.map((message) => (
        <div
          key={message.id}
          data-queued-message
          className="flex items-center gap-2 mb-2 px-3 py-2 rounded-control bg-app-surface border border-app text-xs text-app-muted"
        >
          <span>{message.failed ? 'Failed' : 'Queued'}</span>
          <div className="min-w-0 flex-1">
            <div className="truncate">
              {message.content ||
                message.attachments.map((attachment) => attachment.name).join(', ')}
            </div>
            {message.failed && message.context && (
              <div className="flex items-center gap-2">{message.context.preview}</div>
            )}
          </div>
          {message.failed && message.context && (
            <button
              type="button"
              className="p-1 rounded-control hover:bg-app-elevated hover:text-app"
              onClick={() => retryQueuedChatMessage(queueThread, message.id)}
            >
              Retry
            </button>
          )}
          <button
            type="button"
            aria-label="Remove queued message"
            className="p-1 rounded-control hover:bg-app-elevated hover:text-app"
            onClick={() => cancelQueuedChatMessage(queueThread, message.id)}
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      ))}
      {referenceToken && projectId && (
        <div
          role="listbox"
          aria-label="Project files"
          className="absolute left-3 bottom-full mb-2 w-80 max-h-64 overflow-y-auto rounded-card bg-app-surface border border-app shadow-2xl p-1 text-xs space-y-0.5 z-50 animate-in fade-in duration-100"
        >
          <div className="px-2 py-1 text-[10px] font-mono text-app-muted uppercase tracking-wider border-b border-app/60">
            Files
          </div>
          {referenceFiles.map((path, index) => (
            <button
              key={path}
              type="button"
              role="option"
              aria-selected={index === activeReferenceIndex}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => selectReference(path)}
              className={`w-full truncate px-2.5 py-1.5 rounded-control text-left font-mono text-app hover:bg-app-elevated ${index === activeReferenceIndex ? 'bg-app-elevated' : ''}`}
            >
              {path}
            </button>
          ))}
          {!referenceFiles.length && (
            <div role="status" className="px-2.5 py-1.5 text-app-muted">
              {referenceError
                ? 'Unable to load files'
                : referenceLoading
                  ? 'Searching files…'
                  : 'No matching files'}
            </div>
          )}
        </div>
      )}
      {/* Slash command autocomplete menu */}
      {showSlashMenu && slashGroups.length > 0 && (
        <div className="absolute left-3 bottom-full mb-2 w-80 max-h-64 overflow-y-auto rounded-card bg-app-surface border border-app shadow-2xl p-1 text-xs space-y-0.5 z-40 animate-in fade-in duration-100">
          {slashGroups.map((group) => (
            <Fragment key={group.label}>
              <div className="px-2 py-1 text-[10px] font-mono text-app-muted uppercase tracking-wider border-b border-app/60">
                {group.label}
              </div>
              {group.loading && (
                <div role="status" className="px-2.5 py-1.5 text-app-muted">
                  Loading…
                </div>
              )}
              {group.commands.map((item) => (
                <Tooltip
                  key={item.cmd}
                  content={item.label}
                  side="right"
                  forceOpen={item.cmd === selectedSlashCommand && Boolean(item.label)}
                  className="w-64 whitespace-normal break-words bg-app-elevated text-app border border-app"
                >
                  <button
                    ref={item.cmd === selectedSlashCommand ? selectedSlashRef : undefined}
                    type="button"
                    onClick={() => handleSelectSlashCommand(item.cmd)}
                    onMouseEnter={() =>
                      setSlashIndex(slashCommands.findIndex((command) => command.cmd === item.cmd))
                    }
                    className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-control text-left hover:bg-app-elevated transition-colors group ${item.cmd === selectedSlashCommand ? 'bg-app-elevated' : ''}`}
                  >
                    <span className="shrink-0 font-mono font-bold text-app-accent group-hover:text-app">
                      {item.cmd}
                    </span>
                    {commandSourceLabel(item) && (
                      <span className="min-w-0 text-[10px] text-app-muted truncate pl-2">
                        {commandSourceLabel(item)}
                      </span>
                    )}
                  </button>
                </Tooltip>
              ))}
            </Fragment>
          ))}
        </div>
      )}

      {/* Model Dropdown */}
      {showDropdown && (
        // biome-ignore lint/a11y/noNoninteractiveElementInteractions: Captura navegación y Escape de los controles del selector; no es una acción por clic.
        <div
          ref={dropdownRef}
          role="dialog"
          aria-label="Model selector"
          className="absolute left-10 bottom-12 w-72 max-h-[55vh] overflow-hidden rounded-card bg-app-surface border border-app shadow-2xl p-3 z-50 animate-in fade-in duration-100 text-xs text-app select-none"
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              setShowDropdown(false)
              return
            }
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              event.preventDefault()
              if (filteredModels.length)
                setActiveModelIndex(
                  (index) =>
                    (index + (event.key === 'ArrowDown' ? 1 : -1) + filteredModels.length) %
                    filteredModels.length,
                )
            }
            if (event.key === 'Enter' && filteredModels[activeModelIndex]) {
              event.preventDefault()
              setSelectedModel(filteredModels[activeModelIndex].id)
              setShowDropdown(false)
            }
          }}
        >
          <div>
            <div className="min-w-0 space-y-1 px-2">
              <div className="text-[10px] font-mono uppercase tracking-wider text-app-muted mb-1.5">
                Model
              </div>
              <div className="max-h-[40vh] overflow-y-auto space-y-0.5 -mx-2">
                {filteredModels.length === 0 ? (
                  <div className="px-2 py-2 text-app-muted">No models match</div>
                ) : (
                  filteredModels.map((m, index) => {
                    const isSelected = m.id === effectiveSelectedModel
                    const previous = filteredModels[index - 1]
                    return (
                      <Fragment key={m.id}>
                        {m.group && m.group !== previous?.group && (
                          <div className="px-2 pt-2 pb-1 text-[10px] font-mono uppercase tracking-wider text-app-muted">
                            {m.group}
                          </div>
                        )}
                        {m.id ? (
                          <Tooltip content={m.id}>
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedModel(m.id)
                                chooseEffort(
                                  m.efforts?.[0] ??
                                    (currentCliConfig.id === 'api'
                                      ? (currentCliConfig.efforts[0] ?? '')
                                      : ''),
                                )
                                setShowDropdown(false)
                              }}
                              className={`w-full flex items-center justify-between px-2 py-1.5 rounded-control text-left transition-colors ${
                                isSelected
                                  ? 'bg-app-elevated text-app font-medium border border-app'
                                  : 'text-app-muted hover:text-app hover:bg-app-elevated/40'
                              }`}
                            >
                              <span className="flex min-w-0 items-center gap-2">
                                <ProviderLogo
                                  id={modelLogoId(m, currentCliConfig.id)}
                                  brandColor={false}
                                  className="w-3.5 h-3.5 shrink-0"
                                />
                                <span className="truncate">{m.name}</span>
                              </span>
                              <span className="flex items-center gap-2 flex-shrink-0">
                                {m.vendor && (
                                  <span className="text-[10px] text-app-muted">{m.vendor}</span>
                                )}
                                {isSelected && <Check className="w-3.5 h-3.5 text-app-accent" />}
                              </span>
                            </button>
                          </Tooltip>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedModel(m.id)
                              chooseEffort(
                                m.efforts?.[0] ??
                                  (currentCliConfig.id === 'api'
                                    ? (currentCliConfig.efforts[0] ?? '')
                                    : ''),
                              )
                              setShowDropdown(false)
                            }}
                            className={`w-full flex items-center justify-between px-2 py-1.5 rounded-control text-left transition-colors ${
                              isSelected
                                ? 'bg-app-elevated text-app font-medium border border-app'
                                : 'text-app-muted hover:text-app hover:bg-app-elevated/40'
                            }`}
                          >
                            <span className="flex min-w-0 items-center gap-2">
                              <ProviderLogo
                                id={modelLogoId(m, currentCliConfig.id)}
                                brandColor={false}
                                className="w-3.5 h-3.5 shrink-0"
                              />
                              <span className="truncate">{m.name}</span>
                            </span>
                            <span className="flex items-center gap-2 flex-shrink-0">
                              {m.vendor && (
                                <span className="text-[10px] text-app-muted">{m.vendor}</span>
                              )}
                              {isSelected && <Check className="w-3.5 h-3.5 text-app-accent" />}
                            </span>
                          </button>
                        )}
                      </Fragment>
                    )
                  })
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Main Composer Box */}
      {/* biome-ignore lint/a11y/noNoninteractiveElementInteractions: Zona de arrastre de archivos que contiene controles; no es una acción por clic. */}
      {/* biome-ignore lint/a11y/noStaticElementInteractions: Zona de arrastre de archivos que contiene controles; no es una acción por clic. */}
      <div
        ref={composerRef}
        className={`relative rounded-card border bg-app-surface focus-within:border-app-accent/80 transition-all flex flex-col p-2.5 shadow-xs ${
          dragging ? 'border-app-accent border-dashed' : 'border-app'
        }`}
        onDragOver={(e) => {
          if (!e.dataTransfer.types.includes('Files')) return
          e.preventDefault()
          setDragging(true)
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false)
        }}
        onDrop={(e) => {
          if (e.dataTransfer.files.length === 0) return
          e.preventDefault()
          setDragging(false)
          addFiles(Array.from(e.dataTransfer.files))
        }}
      >
        {dragging && (
          <div className="pb-2 text-[11px] font-mono text-app-accent" role="status">
            Drop files to attach
          </div>
        )}
        {/* Attachments list */}
        {attachments.length > 0 && (
          <div className="flex flex-wrap gap-2 pb-2">
            {attachments.map((att) =>
              (att.error ?? att.name) ? (
                <Tooltip content={att.error ?? att.name} key={att.id}>
                  <div
                    data-attachment-name={att.name}
                    data-attachment-status={att.status}
                    className="relative flex items-center gap-2 max-w-[200px]"
                  >
                    <div className="relative shrink-0">
                      {att.file ? <FileThumbnail file={att.file} size={48} /> : null}
                      {att.status === 'uploading' && (
                        <div className="absolute inset-0 flex items-center justify-center rounded-control bg-app-bg/60">
                          <Loader2 className="w-4 h-4 animate-spin text-app" />
                        </div>
                      )}
                      {att.status === 'error' && (
                        <div className="absolute inset-0 flex items-center justify-center rounded-control bg-app-bg/70">
                          <AlertCircle className="w-4 h-4 text-app-error" />
                        </div>
                      )}
                    </div>
                    <div className="min-w-0 flex flex-col text-[11px] font-mono">
                      <span className="text-app truncate">{att.name}</span>
                      {att.status === 'error' && (
                        <span className="text-app-error truncate">{att.error}</span>
                      )}
                    </div>
                    {att.status === 'error' && (
                      <button
                        type="button"
                        onClick={() => retryAttachment(att.id)}
                        className="text-app-muted hover:text-app"
                        aria-label="Retry upload"
                      >
                        <RotateCw className="w-3 h-3" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => removeAttachment(att.id)}
                      className="text-app-muted hover:text-app"
                      aria-label="Remove attachment"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                </Tooltip>
              ) : (
                <div
                  key={att.id}
                  data-attachment-name={att.name}
                  data-attachment-status={att.status}
                  className="relative flex items-center gap-2 max-w-[200px]"
                >
                  <div className="relative shrink-0">
                    {att.file ? <FileThumbnail file={att.file} size={48} /> : null}
                    {att.status === 'uploading' && (
                      <div className="absolute inset-0 flex items-center justify-center rounded-control bg-app-bg/60">
                        <Loader2 className="w-4 h-4 animate-spin text-app" />
                      </div>
                    )}
                    {att.status === 'error' && (
                      <div className="absolute inset-0 flex items-center justify-center rounded-control bg-app-bg/70">
                        <AlertCircle className="w-4 h-4 text-app-error" />
                      </div>
                    )}
                  </div>
                  <div className="min-w-0 flex flex-col text-[11px] font-mono">
                    <span className="text-app truncate">{att.name}</span>
                    {att.status === 'error' && (
                      <span className="text-app-error truncate">{att.error}</span>
                    )}
                  </div>
                  {att.status === 'error' && (
                    <button
                      type="button"
                      onClick={() => retryAttachment(att.id)}
                      className="text-app-muted hover:text-app"
                      aria-label="Retry upload"
                    >
                      <RotateCw className="w-3 h-3" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => removeAttachment(att.id)}
                    className="text-app-muted hover:text-app"
                    aria-label="Remove attachment"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              ),
            )}
          </div>
        )}
        {shownAttachError && (
          <div className="pb-2 text-[11px] text-app-error" role="alert">
            {shownAttachError}
          </div>
        )}

        <DictationBar dictation={dictation} state={dictationState} />

        {/* Text Input Row with optional Shell Chip */}
        <div className="flex items-start gap-1.5">
          {isShellMode && (
            <div className="flex items-center gap-1 px-1.5 py-0.5 rounded-control bg-app-bg border border-app text-[11px] font-mono text-amber-400 select-none flex-shrink-0 mt-0.5">
              <Terminal className="w-3 h-3" />
              <span>shell</span>
            </div>
          )}
          <textarea
            ref={textareaRef}
            rows={2}
            value={inputText}
            onChange={handleInputChange}
            onKeyDown={handleKeyDown}
            onPaste={handlePaste}
            onClick={(event) =>
              setReferenceToken(
                projectId && !isShellMode
                  ? fileReferenceToken(inputText, event.currentTarget.selectionStart)
                  : null,
              )
            }
            onKeyUp={(event) => {
              if (
                event.key === 'ArrowLeft' ||
                event.key === 'ArrowRight' ||
                event.key === 'Home' ||
                event.key === 'End'
              ) {
                setReferenceToken(
                  projectId && !isShellMode
                    ? fileReferenceToken(inputText, event.currentTarget.selectionStart)
                    : null,
                )
              }
            }}
            placeholder={
              isShellMode
                ? 'Enter bash command to execute in sandbox…'
                : isLoadingModels
                  ? 'Loading models…'
                  : `Message ${currentCliConfig.name}…${projectId ? ' / for commands, @ for files' : ''}`
            }
            className="flex-1 bg-transparent border-none text-sm text-app placeholder:text-app-muted resize-none focus:outline-hidden leading-relaxed font-sans"
          />
        </div>

        {/* Bottom Bar inside Composer */}
        <div className="flex flex-wrap items-center justify-between gap-y-1 pt-2 mt-1 text-xs">
          {/* Left: Attachment + CLI Selector + Model/Effort Dropdown */}
          <div className="flex min-w-0 items-center gap-1">
            {/* Attachment paperclip */}
            <input
              type="file"
              ref={fileInputRef}
              onChange={handleFileUpload}
              className="hidden"
              multiple
            />
            <ActionMenuButton
              anchorRef={composerRef}
              label="Attach file"
              menuLabel="Attach files"
              className="p-1 rounded-control text-app-muted hover:text-app hover:bg-app-elevated/60 transition-colors"
              options={[
                { label: 'Upload from computer', action: () => fileInputRef.current?.click() },
                ...(projectId
                  ? [
                      {
                        label: 'File from project',
                        action: () => {
                          const start = textareaRef.current?.selectionStart ?? inputText.length
                          const end = textareaRef.current?.selectionEnd ?? start
                          const inserted = `${start > 0 && !/\s/.test(inputText[start - 1]) ? ' ' : ''}@`
                          const text = inputText.slice(0, start) + inserted + inputText.slice(end)
                          const cursor = start + inserted.length
                          setIsShellMode(false)
                          setInputText(text)
                          setReferenceToken(fileReferenceToken(text, cursor))
                          requestAnimationFrame(() => {
                            textareaRef.current?.focus()
                            textareaRef.current?.setSelectionRange(cursor, cursor)
                          })
                        },
                      },
                    ]
                  : []),
              ]}
            >
              <Paperclip className="w-3.5 h-3.5" />
            </ActionMenuButton>

            {/* Kept structurally for template fidelity; the session header owns CLI identity. */}
            {false && (
              <div className="flex items-center gap-1 p-0.5 rounded-control bg-app-bg border border-app/60">
                {availableClis.map((cli) => {
                  const isActive = cli.id === activeCli
                  return cli.name ? (
                    <Tooltip content={cli.name} key={cli.id}>
                      <button
                        type="button"
                        onClick={() => {
                          setActiveCli(cli.id)
                        }}
                        className={`p-1 rounded-control transition-all ${
                          isActive
                            ? 'bg-app-elevated border border-app text-app shadow-2xs'
                            : 'text-app-muted hover:text-app hover:bg-app-elevated/40'
                        }`}
                        aria-label={cli.name}
                      >
                        <ProviderLogo id={cli.id} size={14} className="w-3.5 h-3.5 flex-shrink-0" />
                      </button>
                    </Tooltip>
                  ) : (
                    <button
                      key={cli.id}
                      type="button"
                      onClick={() => {
                        setActiveCli(cli.id)
                      }}
                      className={`p-1 rounded-control transition-all ${
                        isActive
                          ? 'bg-app-elevated border border-app text-app shadow-2xs'
                          : 'text-app-muted hover:text-app hover:bg-app-elevated/40'
                      }`}
                      aria-label={cli.name}
                    >
                      <ProviderLogo id={cli.id} size={14} className="w-3.5 h-3.5 flex-shrink-0" />
                    </button>
                  )
                })}
              </div>
            )}

            <div className="flex shrink-0 flex-col items-start">
              <Tooltip content="Select model">
                <button
                  type="button"
                  onClick={() => {
                    if (modelsReady) {
                      setActiveModelIndex(0)
                      setShowEffortMenu(false)
                      setShowDropdown(!showDropdown)
                    }
                  }}
                  disabled={!modelsReady}
                  className="flex max-w-full items-center gap-1 whitespace-nowrap px-1.5 py-1 rounded-control text-app-muted hover:text-app hover:bg-app-elevated/40 text-[11px] font-mono transition-colors disabled:cursor-not-allowed"
                >
                  <ProviderLogo
                    id={modelLogoId(
                      currentCliConfig.models.find(
                        (model) => model.id === effectiveSelectedModel,
                      ) ?? {
                        id: effectiveSelectedModel ?? '',
                      },
                      currentCliConfig.id,
                    )}
                    brandColor={false}
                    className="w-3 h-3 shrink-0"
                  />
                  <span className="truncate">
                    {isLoadingModels ? 'Loading models…' : shortModelLabel}
                  </span>
                  <ChevronDown className="w-3 h-3 shrink-0 text-app-muted" />
                </button>
              </Tooltip>
              {currentCliConfig.error && (
                <div className="mt-1 max-w-56 text-[10px] text-app-muted">
                  {currentCliConfig.error}
                </div>
              )}
            </div>
            {effortSteps.length > 0 && (
              // biome-ignore lint/a11y/noStaticElementInteractions: Captura Escape de los controles para cerrar el menú; no es una acción por clic.
              // biome-ignore lint/a11y/noNoninteractiveElementInteractions: Captura Escape de los controles para cerrar el menú; no es una acción por clic.
              <div
                ref={effortMenuRef}
                className="relative"
                onKeyDown={(event) => {
                  if (event.key === 'Escape') setShowEffortMenu(false)
                }}
              >
                <button
                  type="button"
                  data-effort-control
                  aria-label="Reasoning effort"
                  aria-haspopup="menu"
                  aria-expanded={showEffortMenu}
                  onClick={() => {
                    setShowEffortMenu(!showEffortMenu)
                    setShowDropdown(false)
                  }}
                  className="flex items-center gap-1 whitespace-nowrap px-1.5 py-1 rounded-control text-app-muted hover:text-app hover:bg-app-elevated/40 text-[11px] font-mono transition-colors"
                >
                  <Brain className="w-3 h-3 shrink-0" aria-hidden="true" />
                  {effortSteps.includes(selectedEffort) ? selectedEffort : 'auto'}
                  <ChevronDown className="w-3 h-3 shrink-0 text-app-muted" />
                </button>
                {showEffortMenu && (
                  <div
                    role="menu"
                    aria-label="Effort levels"
                    className="absolute left-0 bottom-full mb-2 w-40 rounded-card bg-app-surface border border-app shadow-2xl p-1.5 z-50 text-xs text-app"
                  >
                    {effortSteps.map((step) => (
                      <button
                        key={step}
                        type="button"
                        role="menuitemradio"
                        aria-checked={selectedEffort === step}
                        onClick={() => {
                          chooseEffort(step)
                          setShowEffortMenu(false)
                        }}
                        className="w-full flex items-center justify-between px-2 py-1.5 rounded-control text-left text-app-muted hover:text-app hover:bg-app-elevated/40"
                      >
                        <span className={selectedEffort === step ? 'text-app' : ''}>
                          {step[0]?.toUpperCase() + step.slice(1)}
                        </span>
                        {selectedEffort === step && (
                          <Check className="w-3.5 h-3.5 text-app-accent" />
                        )}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
            {hasProject && (
              // biome-ignore lint/a11y/noStaticElementInteractions: Captura Escape de los controles para cerrar el menú; no es una acción por clic.
              // biome-ignore lint/a11y/noNoninteractiveElementInteractions: Captura Escape de los controles para cerrar el menú; no es una acción por clic.
              <div
                ref={approvalMenuRef}
                className="relative min-w-0"
                onKeyDown={(event) => {
                  if (event.key === 'Escape') setShowApprovalMenu(false)
                }}
              >
                <button
                  type="button"
                  aria-label="Task approval mode"
                  aria-haspopup="menu"
                  aria-expanded={showApprovalMenu}
                  onClick={() => {
                    setShowApprovalMenu(!showApprovalMenu)
                    setShowDropdown(false)
                  }}
                  className="flex max-w-full items-center gap-1 whitespace-nowrap px-1.5 py-1 rounded-control text-app-muted hover:text-app hover:bg-app-elevated/40 text-[11px] font-mono transition-colors"
                >
                  {(() => {
                    const mode = APPROVAL_MODES.find((option) => option.value === approvalMode)
                    const Icon = mode?.icon
                    return (
                      <>
                        {Icon && <Icon className="w-3 h-3 shrink-0" aria-hidden="true" />}
                        <span className="truncate">{mode?.label}</span>
                      </>
                    )
                  })()}
                  <ChevronDown className="w-3 h-3 shrink-0 text-app-muted" />
                </button>
                {showApprovalMenu && (
                  <div
                    role="menu"
                    aria-label="Task approval modes"
                    className="absolute left-0 bottom-full mb-2 w-80 rounded-card bg-app-surface border border-app shadow-2xl p-3 z-50 text-xs text-app"
                  >
                    {APPROVAL_MODES.map((option) => (
                      <button
                        key={option.value}
                        type="button"
                        role="menuitemradio"
                        aria-checked={approvalMode === option.value}
                        onClick={() => {
                          setApprovalMode(option.value)
                          persistApprovalMode(option.value)
                          setShowApprovalMenu(false)
                        }}
                        className="w-full flex items-center justify-between px-2 py-1.5 rounded-control text-left text-app-muted hover:text-app hover:bg-app-elevated/40"
                      >
                        <span className="flex items-start gap-2">
                          <option.icon className="mt-0.5 w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                          <span>
                            <span className="block text-app">{option.label}</span>
                            <span className="block">{option.description}</span>
                          </span>
                        </span>
                        {approvalMode === option.value && (
                          <Check className="w-3.5 h-3.5 text-app-accent" />
                        )}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Right: Context Ring + Send Button */}
          <div className="ml-auto flex items-center gap-2">
            {context?.pct != null && !Number.isNaN(context.pct) && (
              <ContextRing
                percent={context.pct}
                usedTokens={context.used ?? undefined}
                maxTokens={context.window ?? undefined}
                modelMax={context.modelMax}
              />
            )}
            {!isShellMode && (!dictating || dictationState.status === 'requesting') && (
              <Tooltip content="Dictate">
                <button
                  type="button"
                  aria-label="Dictate"
                  onClick={() =>
                    dictationState.status === 'requesting'
                      ? dictation.cancel()
                      : void dictation.start()
                  }
                  className="p-1.5 rounded-control text-app-muted hover:text-app hover:bg-app-elevated/60 transition-colors"
                >
                  {dictationState.status === 'requesting' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Mic className="w-3.5 h-3.5" />
                  )}
                </button>
              </Tooltip>
            )}
            {(!dictating || (busy && onStop)) && (
              <ComposerSubmitButton
                busy={busy}
                onStop={onStop}
                stopping={stopping}
                onSend={handleSend}
                hasDraft={hasDraft}
                sendDisabled={!hasDraft || (!isShellMode && !modelsReady) || orchestratorLoading}
              />
            )}
          </div>
        </div>
        <ComposerCommandStatus
          message={
            commandStatus?.sessionId === contextSessionId &&
            commandStatus?.cli === activeCli &&
            commandStatus?.projectId === projectId
              ? commandStatus.message
              : null
          }
        />
      </div>
    </div>
  )
}

export function sendMustWait(
  attachments: { status?: string }[],
  isShellMode: boolean,
  isLoadingModels: boolean,
): boolean {
  return attachments.some((att) => att.status === 'uploading') || (!isShellMode && isLoadingModels)
}

export function pendingUploadFailed(
  waitedIds: string[],
  attachments: { id: string; status?: string }[],
): boolean {
  return attachments.some((att) => waitedIds.includes(att.id) && att.status === 'error')
}

export function ComposerSubmitButton({
  busy,
  onStop,
  stopping,
  onSend,
  hasDraft,
  sendDisabled,
}: {
  busy: boolean
  onStop?: () => Promise<void>
  stopping: boolean
  onSend: () => unknown
  hasDraft: boolean
  sendDisabled: boolean
}) {
  const canStop = busy && !!onStop
  return (
    <Tooltip content={canStop ? (stopping ? 'Stopping…' : 'Stop') : 'Send message (Enter)'}>
      <button
        type="button"
        onClick={canStop ? onStop : onSend}
        disabled={canStop ? stopping : busy || sendDisabled}
        className={`p-1.5 rounded-control flex items-center justify-center transition-all ${
          canStop || hasDraft
            ? 'bg-app-accent text-app-bg hover:opacity-90 shadow-2xs'
            : 'text-app-muted/40 cursor-not-allowed'
        }`}
        aria-label={canStop ? (stopping ? 'Stopping response' : 'Stop response') : 'Send message'}
      >
        <IconSwap
          active={canStop}
          on={<Square className="w-3.5 h-3.5 fill-current" />}
          off={<ArrowUp className="w-3.5 h-3.5 stroke-[2.5]" />}
        />
      </button>
    </Tooltip>
  )
}

/** Cada parte señalada en el Browser ocupa un adjunto. */
export function overAttachmentLimit(
  attachments: ReadonlyArray<{ status?: string }>,
  parts: number,
): boolean {
  return (
    parts > 0 &&
    attachments.filter((item) => item.status !== 'error').length + parts > MAX_CHAT_ATTACHMENTS
  )
}
