import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  Bell,
  Blocks,
  Bot,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  Cpu,
  DollarSign,
  FileCode,
  FileText,
  Globe,
  HardDrive,
  Key,
  Keyboard,
  Lightbulb,
  MessageSquare,
  Palette,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Server,
  Settings as SettingsIcon,
  ShieldAlert,
  Shuffle,
  Terminal,
  Trash2,
} from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { PageHeader } from '@/components/layout/page'
import { Button } from '@/components/ui/button'
import { Select } from '@/components/ui/select'
import { Tooltip } from '@/components/ui/tooltip'
import { usePrefersReducedMotion } from '@/hooks/use-prefers-reduced-motion'
import {
  resetScale,
  UI_SCALES,
  useAppearanceSettings,
  writeAppearanceSettings,
} from '@/lib/appearance-settings'
import { deliverAttention } from '@/lib/attention-delivery'
import { clearRecentSites, useBrowserSettings, writeBrowserSettings } from '@/lib/browser-settings'
import { isMacPlatform, useChatSettings, writeChatSettings } from '@/lib/chat-settings'
import { useDiffSettings, writeDiffSettings } from '@/lib/diff-settings'
import { useEditorSettings, writeEditorSettings } from '@/lib/editor-settings'
import {
  type Chord,
  type CommandId,
  chordFromEvent,
  effectiveChord,
  KEYBINDING_GROUPS,
  KEYBINDINGS,
  resetAllChords,
  resetChord,
  setChord,
  useKeybindings,
  validateChord,
} from '@/lib/keybindings'
import { useNotificationSettings, writeNotificationSettings } from '@/lib/notification-settings'
import { roleColor } from '@/lib/roleColors'
import { spring } from '@/lib/springs'
import {
  DEFAULT_TERMINAL_SETTINGS,
  useTerminalSettings,
  writeTerminalSettings,
} from '@/lib/terminal-settings'
import type { TaskClass } from '../../../../../router/classify'
import { getDefaultChatAgent } from '../../api/chat'
import type {
  CliCatalogEntry,
  ConfigResponse,
  CustomCliEntry,
  ExecutorModesResponse,
  HealthResponse,
  LocalProviderResponse,
  ProviderSnapshot,
  SetupResponse,
  UsageResponse,
} from '../../api/settings'
import {
  cliArgumentLines,
  getClis,
  getConfig,
  getExecutorModes,
  getHealth,
  getLocalProvider,
  getProviders,
  getSettings,
  getSetup,
  getUsage,
  installBrowser,
  mapSettingsKeys,
  resetSystem,
  saveApiKey,
  saveClis,
  saveConfig,
  saveHiddenClis,
  saveSettings,
  updateProvider,
  usesApiExecutor,
} from '../../api/settings'
import { useLocalProviderOnFocus } from '../../hooks/useLocalProviderOnFocus'
import { useUserProfile } from '../../hooks/useUserProfile'
import { LANGUAGES, msg, setLanguage, t, tn, tx, useLanguage } from '../../i18n'
import { serverText } from '../../i18n/server-messages'
import type { InstinctItem, ProjectItem, SkillItem } from '../../types/orchestos'
import { type ProjectAddAction, ProjectAddButton } from '../common/ProjectAddButton'
import { ProjectIcon } from '../common/ProjectIcon'
import { ProviderLogo } from '../common/ProviderLogos'
import { InstructionsView } from '../context/InstructionsView'
import { InstinctsView } from '../instincts/InstinctsView'
import type { AddSkillDialogProps } from '../skills/AddSkillDialog'
import { SkillsView } from '../skills/SkillsView'
import { isWorkView, WORK_VIEWS, type WorkTabView } from '../work/work-views'
import { pendingReviewText } from './health-review'
import { ProjectGeneralSettings } from './ProjectGeneralSettings'
import {
  SettingsGroup,
  SettingsPage,
  SettingsRow,
  SettingsSegmented,
  SettingsStepper,
  SettingsSwitch,
  SettingsTooltipLabel,
} from './primitives'
import { RoleColorPicker } from './RoleColorPicker'
import {
  missingRoleModels,
  type RoutingAgent,
  routingAgentAllowed,
  routingAgentEnabled,
  routingAssignment,
  suggestReplacement,
  suggestUnassignedRoles,
} from './routing-roles'
import { StorageSettings } from './StorageSettings'
import { UsageDashboard } from './UsageDashboard'

const TERMINAL_FONTS = [
  { label: 'Fira Code', value: DEFAULT_TERMINAL_SETTINGS.fontFamily },
  { label: msg('Monospace'), value: 'ui-monospace, monospace' },
  { label: 'Menlo', value: 'Menlo, monospace' },
  { label: 'Monaco', value: 'Monaco, monospace' },
  { label: 'Consolas', value: 'Consolas, monospace' },
  { label: 'Courier New', value: 'Courier New, monospace' },
]

const PROVIDER_INSTALL_URLS: Record<string, string> = {
  claude: 'https://code.claude.com/docs/en/setup',
  codex: 'https://developers.openai.com/codex/cli',
  opencode: 'https://opencode.ai/docs/',
  gemini: 'https://github.com/google-gemini/gemini-cli',
  deepseek: 'https://github.com/deepseek-ai',
  kimi: 'https://github.com/MoonshotAI/kimi-cli',
  glm: 'https://docs.z.ai/',
}

type CliDraft = CustomCliEntry & {
  savedId?: string
  argsText: string
  modelArgsText: string
  modelsText: string
}
const cliDraft = (cli: CustomCliEntry): CliDraft => ({
  ...cli,
  savedId: cli.id || undefined,
  argsText: cli.args.join('\n'),
  modelArgsText: (cli.modelArgs ?? []).join('\n'),
  modelsText: (cli.models ?? []).join(', '),
})
const cliConfig = ({
  argsText,
  savedId: _savedId,
  modelArgsText,
  modelsText,
  installed: _installed,
  ...cli
}: CliDraft) => ({
  ...cli,
  args: cliArgumentLines(argsText),
  ...(modelArgsText ? { modelArgs: cliArgumentLines(modelArgsText) } : { modelArgs: undefined }),
  ...(modelsText
    ? {
        models: modelsText
          .split(',')
          .map((value) => value.trim())
          .filter(Boolean),
      }
    : { models: undefined }),
})

/** Espejo de `MAX_RETRIES` en `src/run/qa.ts`. */

/** Hora del último run: hoy `HH:MM`, otro día `MMM D`. */
export function validRoutingRule(
  rule: { match: { output?: string[]; skill?: string }; agent: string; model?: string },
  executorAgent?: string,
): boolean {
  return Boolean(
    (rule.match.output?.length || rule.match.skill?.trim()) &&
      rule.agent &&
      (rule.model?.trim() ||
        rule.agent === executorAgent ||
        (rule.model === '' && rule.agent !== 'api')),
  )
}

export type SettingsSection =
  | 'general'
  | 'health'
  | 'api_models'
  | 'model_routing'
  | 'executor'
  | 'usage'
  | 'storage'
  | 'danger_zone'
  | string // For individual project IDs like "project_<id>"

type SettingsSearchEntry = {
  id: string
  section: SettingsSection
  label: string
  keywords: string[]
  projectTab?: ProjectSubTab
}

const SETTINGS_SEARCH_INDEX: SettingsSearchEntry[] = [
  {
    id: 'storage',
    section: 'storage',
    label: msg('Storage'),
    keywords: [
      'storage',
      'almacenamiento',
      'disk',
      'disco',
      'cache',
      'caché',
      'clean',
      'limpiar',
      'sessions',
    ],
  },
  ...[
    ['turnFinished', msg('When an agent finishes')],
    ['needsInput', msg('When an agent needs your input')],
    ['sound', msg('Play a sound')],
    ['permission', msg('Browser permission')],
  ].map(([key, label]) => ({
    id: `notifications-${key}`,
    section: 'notifications',
    label: label!,
    keywords: ['notifications', 'sound', 'approval', 'permission'],
  })),
  ...(
    [
      ['browser-recent-sites', msg('Recent sites')],
      ['browser-server', msg('Server')],
      ['browser-on-launch', msg('When the server starts')],
      ['browser-history', msg('History')],
    ] as const
  ).map(([id, en]) => ({
    id,
    section: 'browser',
    label: en,
    keywords: [
      'browser',
      'navegador',
      'server',
      'servidor',
      'recent',
      'recientes',
      'history',
      'historial',
    ],
  })),
  {
    id: 'chat-send-key',
    section: 'chat',
    label: msg('Send with'),
    keywords: ['enter', 'chat', 'send'],
  },
  {
    id: 'chat-while-running',
    section: 'chat',
    label: msg('While the agent is working'),
    keywords: ['queue', 'stop', 'chat'],
  },
  {
    id: 'chat-confirm-delete',
    section: 'chat',
    label: msg('Confirm before deleting a chat'),
    keywords: ['delete', 'confirm', 'chat'],
  },
  {
    id: 'chat-confirm-archive',
    section: 'chat',
    label: msg('Confirm before archiving an agent'),
    keywords: ['archive', 'confirm', 'chat'],
  },
  {
    id: 'diff-view',
    section: 'editor',
    label: msg('Diff view'),
    keywords: [
      'diff',
      'side by side',
      'split',
      'unified',
      'whitespace',
      'espacios',
      'tree',
      'árbol',
      'carpetas',
    ],
  },
  {
    id: 'diff-ignore-whitespace',
    section: 'editor',
    label: msg('Ignore whitespace'),
    keywords: [
      'diff',
      'side by side',
      'split',
      'unified',
      'whitespace',
      'espacios',
      'tree',
      'árbol',
      'carpetas',
    ],
  },
  {
    id: 'changes-layout',
    section: 'editor',
    label: msg('Changes layout'),
    keywords: [
      'diff',
      'side by side',
      'split',
      'unified',
      'whitespace',
      'espacios',
      'tree',
      'árbol',
      'carpetas',
    ],
  },
  {
    id: 'diff-expand-folders',
    section: 'editor',
    label: msg('Expand folders'),
    keywords: [
      'diff',
      'side by side',
      'split',
      'unified',
      'whitespace',
      'espacios',
      'tree',
      'árbol',
      'carpetas',
    ],
  },
  {
    id: 'terminal-font-family',
    section: 'terminal',
    label: msg('Font family'),
    keywords: [
      'terminal',
      'fuente',
      'font',
      'tamaño',
      'cursor',
      'scrollback',
      'historial',
      'líneas',
    ],
  },
  {
    id: 'terminal-font-size',
    section: 'terminal',
    label: msg('Font size'),
    keywords: [
      'terminal',
      'fuente',
      'font',
      'tamaño',
      'cursor',
      'scrollback',
      'historial',
      'líneas',
    ],
  },
  {
    id: 'terminal-line-height',
    section: 'terminal',
    label: msg('Line height'),
    keywords: [
      'terminal',
      'fuente',
      'font',
      'tamaño',
      'cursor',
      'scrollback',
      'historial',
      'líneas',
    ],
  },
  {
    id: 'terminal-cursor-style',
    section: 'terminal',
    label: msg('Cursor style'),
    keywords: [
      'terminal',
      'fuente',
      'font',
      'tamaño',
      'cursor',
      'scrollback',
      'historial',
      'líneas',
    ],
  },
  {
    id: 'terminal-cursor-blink',
    section: 'terminal',
    label: msg('Cursor blink'),
    keywords: [
      'terminal',
      'fuente',
      'font',
      'tamaño',
      'cursor',
      'scrollback',
      'historial',
      'líneas',
    ],
  },
  {
    id: 'terminal-scrollback',
    section: 'terminal',
    label: msg('Scrollback'),
    keywords: [
      'terminal',
      'fuente',
      'font',
      'tamaño',
      'cursor',
      'scrollback',
      'historial',
      'líneas',
    ],
  },
  {
    id: 'editor-auto-save',
    section: 'editor',
    label: msg('Auto save'),
    keywords: ['save', 'autosave', 'guardar', 'editor'],
  },
  {
    id: 'editor-auto-save-delay',
    section: 'editor',
    label: msg('Auto save delay'),
    keywords: ['save', 'autosave', 'guardar', 'delay', 'editor'],
  },
  {
    id: 'editor-word-wrap',
    section: 'editor',
    label: msg('Word wrap'),
    keywords: ['wrap', 'ajuste', 'editor'],
  },
  {
    id: 'editor-font-size',
    section: 'editor',
    label: msg('Font size'),
    keywords: ['font', 'fuente', 'editor'],
  },
  {
    id: 'executor-clis',
    section: 'providers',
    label: msg('Custom CLIs'),
    keywords: ['cli', 'custom', 'terminal', 'gemini', 'aider'],
  },
  {
    id: 'interface-scale',
    section: 'appearance',
    label: msg('Interface scale'),
    keywords: ['zoom', 'escala', 'tamaño', 'scale'],
  },
  {
    id: 'show-git-ignored',
    section: 'appearance',
    label: msg('Show git-ignored files'),
    keywords: ['gitignore', 'ignored', 'ocultos', 'explorer'],
  },
  {
    id: 'diff-colors',
    section: 'appearance',
    label: msg('Diff colors'),
    keywords: ['daltónico', 'colorblind', 'accessibility'],
  },
  {
    id: 'theme-orchestos',
    section: 'appearance',
    label: 'OrchestOS',
    keywords: [
      'orchestos theme',
      'tema orchestos',
      'general',
      'appearance',
      'theme',
      'tema',
      'apariencia',
    ],
  },
  {
    id: 'theme-graphite',
    section: 'appearance',
    label: 'Graphite',
    keywords: [
      'graphite theme',
      'tema graphite',
      'general',
      'appearance',
      'theme',
      'tema',
      'apariencia',
    ],
  },
  {
    id: 'theme-carbon',
    section: 'appearance',
    label: 'Carbon',
    keywords: [
      'carbon theme',
      'tema carbon',
      'general',
      'appearance',
      'theme',
      'tema',
      'apariencia',
    ],
  },
  {
    id: 'theme-light',
    section: 'appearance',
    label: msg('Light'),
    keywords: ['light theme', 'tema light', 'general', 'appearance', 'theme', 'tema', 'apariencia'],
  },
  {
    id: 'health',
    section: 'health',
    label: msg('Project health'),
    keywords: [
      'health',
      'project health',
      'salud del proyecto',
      'system',
      'readiness',
      'diagnostics',
    ],
  },
  {
    id: 'api-openrouter',
    section: 'api_models',
    label: 'OpenRouter API',
    keywords: ['api', 'models', 'keys', 'claves', 'proveedor'],
  },
  {
    id: 'api-anthropic',
    section: 'api_models',
    label: 'Anthropic API',
    keywords: ['api', 'models', 'keys', 'claves', 'proveedor'],
  },
  {
    id: 'api-openai',
    section: 'api_models',
    label: 'OpenAI API',
    keywords: ['api', 'models', 'keys', 'claves', 'proveedor'],
  },
  {
    id: 'api-ollama',
    section: 'api_models',
    label: msg('Ollama Local'),
    keywords: ['api', 'models', 'keys', 'claves', 'proveedor'],
  },
  {
    id: 'api-ollama-url',
    section: 'api_models',
    label: msg('Ollama URL'),
    keywords: ['api', 'models', 'keys', 'claves', 'proveedor'],
  },
  {
    id: 'routing-orchestrator',
    section: 'model_routing',
    label: msg('Orchestrator'),
    keywords: ['orchestrator', 'orquestador', 'model', 'routing', 'roles', 'modelos'],
  },
  {
    id: 'routing-executor',
    section: 'model_routing',
    label: msg('Executor'),
    keywords: ['executor', 'executor', 'model', 'routing', 'roles', 'modelos'],
  },
  {
    id: 'routing-reviewer',
    section: 'model_routing',
    label: msg('Reviewer'),
    keywords: ['reviewer', 'revisor', 'model', 'routing', 'roles', 'modelos'],
  },
  {
    id: 'routing-auxiliary',
    section: 'model_routing',
    label: msg('Auxiliary'),
    keywords: ['auxiliary', 'auxiliar', 'model', 'routing', 'roles', 'modelos'],
  },
  {
    id: 'routing-rules',
    section: 'model_routing',
    label: msg('Task rules'),
    keywords: ['task routing rules', 'reglas por tarea', 'model', 'routing', 'output', 'skill'],
  },
  {
    id: 'permissions',
    section: 'model_routing',
    label: msg('Tasks created in chat'),
    keywords: ['agent permissions', 'permisos de agentes', 'manual', 'yolo', 'approval'],
  },
  {
    id: 'executor-mode',
    section: 'executor',
    label: msg('Mode'),
    keywords: ['executor', 'execution', 'ejecutor'],
  },
  {
    id: 'executor-iterations',
    section: 'executor',
    label: msg('Max iterations'),
    keywords: ['max iterations', 'máximo de iteraciones', 'executor', 'execution', 'ejecutor'],
  },
  {
    id: 'usage-spend',
    section: 'usage',
    label: msg('Total Spend'),
    keywords: ['total spend', 'gasto total', 'usage', 'spend', 'telemetry', 'consumo', 'costo'],
  },
  {
    id: 'usage-runs',
    section: 'usage',
    label: msg('Total Runs'),
    keywords: [
      'total runs',
      'ejecuciones totales',
      'usage',
      'spend',
      'telemetry',
      'consumo',
      'costo',
    ],
  },
  {
    id: 'usage-average',
    section: 'usage',
    label: msg('Avg. Cost / Run'),
    keywords: [
      'avg. cost / run',
      'avg. cost / run',
      'usage',
      'spend',
      'telemetry',
      'consumo',
      'costo',
    ],
  },
  {
    id: 'usage-activity',
    section: 'usage',
    label: msg('Daily activity'),
    keywords: [
      'daily activity',
      'actividad diaria',
      'usage',
      'spend',
      'telemetry',
      'consumo',
      'costo',
    ],
  },
  {
    id: 'usage-models',
    section: 'usage',
    label: msg('Spend by model'),
    keywords: [
      'spend by model',
      'gasto por modelo',
      'usage',
      'spend',
      'telemetry',
      'consumo',
      'costo',
    ],
  },
  {
    id: 'reset',
    section: 'danger_zone',
    label: msg('Reset OrchestOS'),
    keywords: [
      'reset orchestos',
      'restablecer orchestos',
      'danger',
      'zone',
      'delete',
      'peligro',
      'borrar',
    ],
  },
  {
    id: 'language',
    section: 'general',
    label: msg('Language'),
    keywords: ['language', 'idioma', 'English', 'Español'],
  },
]

const normalizeSettingsSearch = (text: string) =>
  text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()

export type ProjectSubTab = 'general' | WorkTabView | 'context' | 'skills' | 'instincts' | 'danger'

interface OrchestSettingsViewProps {
  onBackToApp: () => void
  projects: ProjectItem[]
  onProjectUpdated?: (project: ProjectItem) => void
  activeProjectId: string
  onSelectProject: (id: string) => void
  currentTheme: string
  onSelectTheme: (theme: string) => void
  settingsSearchSignal?: number
  initialSection?: SettingsSection
  initialProjectTab?: ProjectSubTab
  renderWork?: (view: WorkTabView, projectId: string) => React.ReactNode
  onShowWork?: (view: WorkTabView | '') => void
  onSelectProjectTab?: () => void
  skills: SkillItem[]
  instincts: InstinctItem[]
  onToggleSkill?: (id: string) => void
  onFindLibrarySkills?: AddSkillDialogProps['onFind']
  onAddLibrarySkill?: AddSkillDialogProps['onAdd']
  onRemoveLibrarySkill?: (id: string) => Promise<void>
  onEnableSkill?: (id: string, enabled: boolean) => Promise<void>
  onSetLibrarySkillPhases?: (id: string, phases: TaskClass[]) => Promise<void>
  onTeachInstinct?: (when: string, then: string) => void
  onApproveInstinct?: (id: string) => void
  onRejectInstinct?: (id: string) => void
  onSetInstinctStatus?: (id: string, status: 'active' | 'retired') => Promise<void>
  onPreviewGraduation?: (id: string) => Promise<import('../../api/projectTabs').GraduationPreview>
  onGraduateInstinct?: (id: string) => Promise<import('../../api/projectTabs').GraduationPreview>
  onUpdateInstinct?: (
    id: string,
    fields: { trigger: string; action: string; why: string },
  ) => Promise<void>
  onAddInstinct?: (trigger: string, action: string) => void
  onOpenChat?: () => void
  onViewTasks: (projectId: string) => void
  onPurgeProjectData?: (projectId: string) => void | Promise<void>
  onResetOrchestos?: () => void
  onAddProject?: (action: ProjectAddAction) => void
  projectTabsLoading?: boolean
  projectTabsError?: string | null
  onViewRun?: (projectId: string, runId: string) => void
}

export const OrchestSettingsView: React.FC<OrchestSettingsViewProps> = ({
  onBackToApp,
  projects,
  onProjectUpdated,
  activeProjectId,
  onSelectProject,
  currentTheme,
  onSelectTheme,
  settingsSearchSignal = 0,
  initialSection = 'general',
  initialProjectTab = 'general',
  renderWork,
  onShowWork,
  onSelectProjectTab,
  skills,
  instincts,
  onToggleSkill,
  onFindLibrarySkills,
  onAddLibrarySkill,
  onRemoveLibrarySkill,
  onEnableSkill,
  onSetLibrarySkillPhases,
  onTeachInstinct,
  onApproveInstinct,
  onRejectInstinct,
  onSetInstinctStatus,
  onPreviewGraduation,
  onGraduateInstinct,
  onAddInstinct,
  onUpdateInstinct,
  onOpenChat,
  onViewTasks,
  onPurgeProjectData,
  onResetOrchestos,
  onAddProject,
  projectTabsLoading = false,
  projectTabsError = null,
  onViewRun,
}) => {
  const language = useLanguage()
  const [activeSection, setActiveSection] = useState<SettingsSection>(initialSection)
  const appearanceSettings = useAppearanceSettings()
  const terminalSettings = useTerminalSettings()
  const terminalFont = terminalSettings.fontFamily
  const editorSettings = useEditorSettings()
  const diffSettings = useDiffSettings()
  const notificationSettings = useNotificationSettings()
  const [notificationPermission, setNotificationPermission] = useState(() =>
    typeof Notification === 'undefined' ? 'unsupported' : Notification.permission,
  )
  const chatSettings = useChatSettings()
  const browserSettings = useBrowserSettings()
  const browserProject = projects.find((project) => project.id === activeProjectId)
  const projectBrowser = useBrowserSettings(browserProject?.id ?? '')
  const [browserCommand, setBrowserCommand] = useState<string | null>(null)
  const [confirmClearHistory, setConfirmClearHistory] = useState(false)
  useEffect(() => {
    if (activeSection !== 'browser' || !browserProject) return
    const controller = new AbortController()
    fetch(`/api/dev-processes/command?project=${encodeURIComponent(browserProject.id)}`, {
      signal: controller.signal,
    })
      .then((response) => (response.ok ? response.json() : { command: null }))
      .then((result: { command: string | null }) => setBrowserCommand(result.command ?? null))
      .catch(() => {})
    return () => controller.abort()
  }, [activeSection, browserProject])
  const profile = useUserProfile()
  const [activeProjectTab, setActiveProjectTab] = useState<ProjectSubTab>(initialProjectTab)
  const [selectedProjectId, setSelectedProjectId] = useState<string>(
    activeProjectId || projects[0]?.id || 'orchestos',
  )
  const [searchQuery, setSearchQuery] = useState('')
  const [keybindingQuery, setKeybindingQuery] = useState('')
  const chordOverrides = useKeybindings()
  const [recording, setRecording] = useState<CommandId | null>(null)
  const [recordError, setRecordError] = useState('')
  const [chordConflict, setChordConflict] = useState<{ id: CommandId; chord: Chord } | null>(null)
  const replaceChordRef = useRef<HTMLButtonElement>(null)
  const stopRecording = useCallback(() => {
    setRecording(null)
    setRecordError('')
    setChordConflict(null)
  }, [])

  useEffect(() => {
    if (activeSection !== 'keybindings') stopRecording()
  }, [activeSection, stopRecording])

  useEffect(() => {
    if (chordConflict) replaceChordRef.current?.focus()
  }, [chordConflict])

  useLayoutEffect(() => {
    if (!recording) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (chordConflict) {
        if (event.code === 'Escape') {
          event.preventDefault()
          event.stopPropagation()
          stopRecording()
        }
        return
      }
      event.preventDefault()
      event.stopPropagation()
      if (event.code === 'Escape' && recording !== 'stop-turn') {
        stopRecording()
        return
      }
      if (event.code === 'Delete' || event.code === 'Backspace') {
        setChord(recording, null)
        stopRecording()
        return
      }
      const value = chordFromEvent(event)
      if (!value) return
      const validation = validateChord(recording, value)
      setRecordError(validation.error ?? '')
      setChordConflict(
        validation.conflictWith ? { id: validation.conflictWith, chord: value } : null,
      )
      if (validation.error || validation.conflictWith) return
      setChord(recording, value)
      stopRecording()
    }
    const onPointerDown = (event: PointerEvent) => {
      if (
        !(event.target instanceof Element) ||
        !event.target.closest(`[data-keybinding="${recording}"]`)
      )
        stopRecording()
    }
    window.addEventListener('keydown', onKeyDown, { capture: true })
    window.addEventListener('pointerdown', onPointerDown, { capture: true })
    return () => {
      window.removeEventListener('keydown', onKeyDown, { capture: true })
      window.removeEventListener('pointerdown', onPointerDown, { capture: true })
    }
  }, [recording, chordConflict, stopRecording])

  const [paletteOpen, setPaletteOpen] = useState(false)
  const [searchIndex, setSearchIndex] = useState(0)
  const [searchDestination, setSearchDestination] = useState<SettingsSearchEntry | null>(null)
  const [highlightTarget, setHighlightTarget] = useState<HTMLElement | null>(null)
  const [highlightFading, setHighlightFading] = useState(false)
  const sidebarSearchRef = useRef<HTMLInputElement>(null)
  const paletteInputRef = useRef<HTMLInputElement>(null)
  const paletteRef = useRef<HTMLDivElement>(null)
  const restoringSearchFocus = useRef(false)
  const settingsRootRef = useRef<HTMLDivElement>(null)

  // Confirmation Modals
  const [showPurgeConfirm, setShowPurgeConfirm] = useState(false)
  const [showResetConfirm, setShowResetConfirm] = useState(false)
  const [editingKeyProvider, setEditingKeyProvider] = useState<
    'openrouter' | 'anthropic' | 'openai' | null
  >(null)

  const focusKeyInput = useCallback((input: HTMLInputElement | null) => input?.focus(), [])

  // Feedback notifications
  const [toastMessage, setToastMessage] = useState<{
    message: string
    tone: 'success' | 'error'
  } | null>(null)
  const toastTimeoutRef = React.useRef<ReturnType<typeof setTimeout> | null>(null)

  const showToast = (message: string, tone: 'success' | 'error' = 'success') => {
    setToastMessage({ message, tone })
    if (toastTimeoutRef.current) {
      clearTimeout(toastTimeoutRef.current)
    }
    toastTimeoutRef.current = setTimeout(() => {
      setToastMessage(null)
    }, 2400)
  }

  const showSaveSuccess = (sectionName: string) => {
    showToast(t('Saved {sectionName}', { sectionName }))
  }

  // API Keys state
  type KeyState = { set: boolean; masked: string; newKey: string; env?: boolean }
  const [apiKeys, setApiKeys] = useState<
    Record<'openrouter' | 'anthropic' | 'openai', KeyState> & {
      ollama: { set: boolean; masked: string }
    }
  >({
    openrouter: { set: false, masked: '', newKey: '' },
    anthropic: { set: false, masked: '', newKey: '' },
    openai: { set: false, masked: '', newKey: '' },
    ollama: { set: false, masked: '' },
  })
  const [setup, setSetup] = useState<SetupResponse | null>(null)
  const [health, setHealth] = useState<HealthResponse | null>(null)
  const installBrowserFromHealth = async () => {
    try {
      await installBrowser()
      let next = await getHealth(configProjectId)
      setHealth(next)
      while (next.browser.install.state === 'running') {
        await new Promise((resolve) => setTimeout(resolve, 2000))
        next = await getHealth(configProjectId)
        setHealth(next)
      }
    } catch (error) {
      showToast(error instanceof Error ? error.message : String(error), 'error')
    }
  }
  const [localProvider, setLocalProvider] = useState<LocalProviderResponse | null>(null)
  useLocalProviderOnFocus(setLocalProvider)
  const [executorModes, setExecutorModes] = useState<ExecutorModesResponse | null>(null)
  const [usage, setUsage] = useState<UsageResponse | null>(null)
  const [usageLoading, setUsageLoading] = useState(true)
  const [usageError, setUsageError] = useState<string | null>(null)
  const ruleSequence = useRef(0)
  type RoutingRule = {
    localId?: number
    match: { output?: string[]; skill?: string }
    agent: string
    model?: string
    cli_effort?: string
  }
  const [suggestedCli, setSuggestedCli] = useState<string | null>(null)
  const [routingCatalog, setRoutingCatalog] = useState<RoutingAgent[]>([])
  const [routingRoles, setRoutingRoles] = useState<
    Record<string, { agent: string; model: string; effort?: string; color?: string } | null>
  >({})
  const [routingCustomize, setRoutingCustomize] = useState(false)
  const routingCollapsed = !routingCustomize && Object.values(routingRoles).every((role) => !role)
  const [taskAgentRules, setTaskAgentRules] = useState<RoutingRule[]>([])
  const [config, setConfig] = useState<ConfigResponse | null>(null)
  const [settingsLoading, setSettingsLoading] = useState(true)
  const [settingsError, setSettingsError] = useState<string | null>(null)
  const [settingsReload, setSettingsReload] = useState(0)
  const [ollamaHost, setOllamaHost] = useState('')

  // Model Routing state
  const [isTaskModelTableOpen, setIsTaskModelTableOpen] = useState(false)

  // Searchable combobox open state
  const [activeComboboxRole, setActiveComboboxRole] = useState<string | null>(null)
  const [comboboxSearch, setComboboxSearch] = useState('')
  const [activeModelIndex, setActiveModelIndex] = useState(0)
  const comboboxSearchRef = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (
      activeComboboxRole &&
      !activeComboboxRole.endsWith('-agent') &&
      !activeComboboxRole.endsWith('-effort')
    ) {
      comboboxSearchRef.current?.focus()
    }
  }, [activeComboboxRole])

  // Default agent & executor state (Orca Agents pattern)
  const [apiMode, setApiMode] = useState<'single-shot' | 'agentic'>('single-shot')
  const [maxIterations, setMaxIterations] = useState<number>(15)

  const [providers, setProviders] = useState<ProviderSnapshot[]>([])
  const [cliCatalog, setCliCatalog] = useState<CliCatalogEntry[]>([])
  const [providersLoading, setProvidersLoading] = useState(true)
  const [hiddenClis, setHiddenClis] = useState<string[]>([])
  const [providerUpdatedAt, setProviderUpdatedAt] = useState<number | null>(null)
  const [providerNow, setProviderNow] = useState(Date.now())
  const [providerRefreshing, setProviderRefreshing] = useState(false)
  const [providerError, setProviderError] = useState<string | null>(null)
  const [updatingProvider, setUpdatingProvider] = useState<string | null>(null)
  const [providerUpdateErrors, setProviderUpdateErrors] = useState<Record<string, string>>({})
  const updateProviderCli = async (id: string) => {
    setUpdatingProvider(id)
    setProviderUpdateErrors((current) => ({ ...current, [id]: '' }))
    try {
      const result = await updateProvider(id)
      if (!result.ok) {
        setProviderUpdateErrors((current) => ({
          ...current,
          [id]: result.output || t('Exit {code}', { code: String(result.exitCode) }),
        }))
        return
      }
      await refreshProviders()
      const response = await fetch('/api/models/catalog')
      if (response.ok) setRoutingCatalog((await response.json()).agents ?? [])
    } catch (error) {
      setProviderUpdateErrors((current) => ({ ...current, [id]: String(error) }))
    } finally {
      setUpdatingProvider(null)
    }
  }
  const [visibilitySaving, setVisibilitySaving] = useState(false)
  useEffect(() => {
    const timer = window.setInterval(() => setProviderNow(Date.now()), 60_000)
    return () => window.clearInterval(timer)
  }, [])
  const refreshProviders = async () => {
    setProviderRefreshing(true)
    try {
      const [result, local] = await Promise.all([
        getProviders(true, configProjectId),
        getLocalProvider(),
      ])
      setLocalProvider(local)
      setProviders(result.providers)
      setCliCatalog(result.catalog ?? [])
      setProviderUpdatedAt(Date.now())
      setProviderNow(Date.now())
      setProviderError(null)
    } catch (error) {
      setProviderError(error instanceof Error ? error.message : t('Could not refresh providers'))
    } finally {
      setProviderRefreshing(false)
    }
  }
  const toggleProvider = async (id: string) => {
    const previous = hiddenClis
    const next = previous.includes(id) ? previous.filter((item) => item !== id) : [...previous, id]
    setHiddenClis(next)
    setVisibilitySaving(true)
    try {
      await saveHiddenClis(next, configProjectId)
    } catch (error) {
      setHiddenClis(previous)
      showToast(error instanceof Error ? error.message : t('Could not save visibility'), 'error')
    } finally {
      setVisibilitySaving(false)
    }
  }
  const [customClis, setCustomClis] = useState<CliDraft[]>([])
  const [editingCli, setEditingCli] = useState<number | null>(null)
  const [cliError, setCliError] = useState<string | null>(null)
  const updateCli = (index: number, patch: Partial<CliDraft>) => {
    setCustomClis((items) => items.map((item, i) => (i === index ? { ...item, ...patch } : item)))
    setCliError(null)
  }

  type SettingsBaseline = {
    customClis: CliDraft[]
    routingRoles: typeof routingRoles
    taskAgentRules: RoutingRule[]
    apiMode: typeof apiMode
    maxIterations: number
  }
  const [baseline, setBaseline] = useState<SettingsBaseline | null>(null)
  const [savingChanges, setSavingChanges] = useState(false)
  const textEditing = useRef(false)
  const [, commitText] = useState(0)
  const reduceActivityMotion = usePrefersReducedMotion()
  const validRule = (rule: RoutingRule) => validRoutingRule(rule, routingRoles.executor?.agent)
  /** Why a custom CLI draft is not saved, by field. */
  const cliProblems = (cli: CliDraft, index: number) => {
    const problems: Partial<Record<'label' | 'id' | 'command', string>> = {}
    if (!cli.label.trim()) problems.label = t('Name required')
    if (!/^[a-z0-9][a-z0-9-]*$/.test(cli.id)) problems.id = t('Use a-z, 0-9 and -')
    else if (
      executorModes?.modes.some(
        (mode) =>
          mode.id === cli.id &&
          mode.id !== 'local' &&
          mode.id !== 'api' &&
          !('generic' in mode && mode.generic),
      ) ||
      customClis.some((other, i) => i !== index && other.id === cli.id)
    )
      problems.id = t('ID already used')
    if (!cli.command.trim()) problems.command = t('Command required')
    return problems
  }
  const validCli = (cli: CliDraft, index: number) =>
    Object.keys(cliProblems(cli, index)).length === 0

  const showApiExecutor = usesApiExecutor(config)
  const healthLabel = health
    ? health.system.ready
      ? msg('All prerequisites met')
      : msg('Setup needs attention')
    : msg('Checking prerequisites…')
  const searchResults = [
    ...SETTINGS_SEARCH_INDEX,
    ...[
      ['chat-dictation', msg('Dictation'), 'dictado voice voz microphone'],
      ['chat-close-running', msg("Closing a working agent's tab"), 'cerrar pestaña close tab'],
    ].map(
      ([id, label, keywords]): SettingsSearchEntry => ({
        id,
        section: 'chat',
        label,
        keywords: [keywords],
      }),
    ),
    ...KEYBINDINGS.map(
      (binding): SettingsSearchEntry => ({
        id: `keybinding-${binding.id}`,
        section: 'keybindings',
        label: binding.title,
        keywords: ['keybinding', 'shortcut', 'atajo'],
      }),
    ),
    ...projects.flatMap((project): SettingsSearchEntry[] => [
      {
        id: `project_${project.id}`,
        section: `project_${project.id}`,
        label: project.name,
        keywords: ['project', 'proyecto'],
        projectTab: 'general',
      },
      ...WORK_VIEWS.map(({ id, label }) => ({
        id: `project_${project.id}_${id}`,
        section: `project_${project.id}`,
        label: `${project.name} · ${t(label)}`,
        keywords: ['project', 'proyecto', 'work'],
        projectTab: id,
      })),
      {
        id: `project_${project.id}_context`,
        section: `project_${project.id}`,
        label: `${project.name} · ${t('Instructions')}`,
        keywords: ['project', 'proyecto', 'AGENTS.md', 'CLAUDE.md', 'context', 'contexto'],
        projectTab: 'context' as const,
      },
      ...[
        ['name', msg('Name'), 'nombre'],
        ['icon', msg('Icon'), 'icono'],
        ['branch', msg('Base branch'), 'rama'],
        ['script', msg('Setup script'), 'script'],
      ].map(([field, label, keyword]) => ({
        id: `project_${project.id}_${field}`,
        section: `project_${project.id}`,
        label: `${project.name} · ${t(label)}`,
        keywords: ['project', 'proyecto', keyword],
        projectTab: 'general' as const,
      })),
    ]),
  ]
    .map((entry) =>
      entry.id === 'health'
        ? {
            ...entry,
            label: healthLabel,
          }
        : entry,
    )
    .filter((entry) => entry.id !== 'executor-iterations' || apiMode === 'agentic')
    .filter((entry) => entry.section !== 'executor' || showApiExecutor)
    .filter((entry) =>
      normalizeSettingsSearch(
        `${entry.label} ${t(entry.label)} ${entry.keywords.join(' ')}`,
      ).includes(normalizeSettingsSearch(searchQuery)),
    )
    .sort(
      (a, b) =>
        Number(b.section === normalizeSettingsSearch(searchQuery)) -
        Number(a.section === normalizeSettingsSearch(searchQuery)),
    )

  const openSettingsSearch = useCallback(() => {
    setSearchQuery('')
    setSearchIndex(0)
    setPaletteOpen(true)
  }, [])
  const closeSettingsSearch = useCallback(() => {
    setPaletteOpen(false)
    restoringSearchFocus.current = true
  }, [])

  useEffect(() => {
    if (settingsSearchSignal > 0) openSettingsSearch()
  }, [settingsSearchSignal, openSettingsSearch])

  useLayoutEffect(() => {
    if (!paletteOpen) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      closeSettingsSearch()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [paletteOpen, closeSettingsSearch])

  useEffect(() => {
    if (paletteOpen) paletteInputRef.current?.focus()
    else if (restoringSearchFocus.current) {
      sidebarSearchRef.current?.focus()
      restoringSearchFocus.current = false
    }
  }, [paletteOpen])

  useEffect(() => {
    paletteRef.current
      ?.querySelector(`[data-settings-result-index="${searchIndex}"]`)
      ?.scrollIntoView({ block: 'nearest' })
  }, [searchIndex])

  useEffect(() => {
    if (!searchDestination) return
    const target = settingsRootRef.current?.querySelector<HTMLElement>(
      `[data-settings-anchor="${searchDestination.id}"]`,
    )
    if (!target) return
    target.scrollIntoView({
      behavior: reduceActivityMotion ? 'instant' : 'smooth',
      block: 'center',
    })
    const previousPosition = target.style.position
    if (getComputedStyle(target).position === 'static') target.style.position = 'relative'
    setHighlightTarget(target)
    setHighlightFading(false)
    const fadeTimer = window.setTimeout(() => setHighlightFading(true), spring.slow.duration * 2000)
    const timer = window.setTimeout(() => {
      setHighlightTarget(null)
      setSearchDestination(null)
    }, spring.slow.duration * 4000)
    return () => {
      window.clearTimeout(timer)
      window.clearTimeout(fadeTimer)
      target.style.position = previousPosition
    }
  }, [searchDestination, reduceActivityMotion])

  const chooseSettingsResult = (entry: SettingsSearchEntry) => {
    setHighlightTarget(null)
    if (entry.section.startsWith('project_')) {
      const id = entry.section.slice('project_'.length)
      setSelectedProjectId(id)
      onSelectProject(id)
      setActiveProjectTab(entry.projectTab ?? 'general')
    }
    if (entry.section === 'keybindings') setKeybindingQuery('')
    if (entry.section === 'model_routing' && entry.id !== 'routing-rules') setRoutingCustomize(true)
    setActiveSection(entry.section)
    setSearchDestination({ ...entry })
    closeSettingsSearch()
  }

  // A config request for a project being purged must never reach the server after the
  // purge: the effect's in-flight request is aborted on confirm and the id is excluded.
  const purgingProjectId = React.useRef<string | null>(null)
  const [purgingGeneralId, setPurgingGeneralId] = useState<string | null>(null)
  const configRequest = React.useRef<AbortController | null>(null)
  const configProjectId =
    activeProjectId !== purgingProjectId.current &&
    projects.some((project) => project.id === activeProjectId)
      ? activeProjectId
      : undefined

  // biome-ignore lint/correctness/useExhaustiveDependencies: settingsReload is the Retry button.
  React.useEffect(() => {
    let disposed = false
    const controller = new AbortController()
    configRequest.current = controller
    setSettingsLoading(true)
    setUsageLoading(true)
    setUsageError(null)
    getUsage(controller.signal)
      .then((nextUsage) => {
        if (!disposed) setUsage(nextUsage)
      })
      .catch((error: unknown) => {
        if (!disposed && !controller.signal.aborted)
          setUsageError(error instanceof Error ? error.message : t('Usage could not be loaded'))
      })
      .finally(() => {
        if (!disposed) setUsageLoading(false)
      })
    setProvidersLoading(true)
    setProviderError(null)
    getProviders(false, configProjectId, controller.signal)
      .then((nextProviders) => {
        if (disposed) return
        setProviders(nextProviders.providers)
        setCliCatalog(nextProviders.catalog ?? [])
        setProviderUpdatedAt(Date.now())
        setProviderNow(Date.now())
      })
      .catch((error: unknown) => {
        if (!disposed && !controller.signal.aborted)
          setProviderError(
            error instanceof Error ? error.message : t('Providers could not be loaded'),
          )
      })
      .finally(() => {
        if (!disposed) setProvidersLoading(false)
      })
    Promise.all([
      getSettings(),
      getSetup(configProjectId),
      getHealth(configProjectId),
      getLocalProvider(),
      getExecutorModes(),
      getConfig(configProjectId, controller.signal),
      fetch('/api/models/catalog').then((response) => {
        if (!response.ok) throw new Error(t('Model catalog could not be loaded'))
        return response.json()
      }),
      getClis(),
      getDefaultChatAgent().catch(() => ({ agent: null })),
    ])
      .then(
        ([
          settings,
          nextSetup,
          nextHealth,
          nextLocal,
          nextModes,
          nextConfig,
          nextCatalog,
          nextClis,
          defaultAgent,
        ]) => {
          if (disposed) return
          const keys = mapSettingsKeys(settings)
          setApiKeys((current) => ({
            openrouter: { ...keys.openrouter, newKey: current.openrouter.newKey },
            anthropic: { ...keys.anthropic, newKey: current.anthropic.newKey },
            openai: { ...keys.openai, newKey: current.openai.newKey },
            ollama: keys.ollama,
          }))
          setOllamaHost(keys.ollama.masked)
          setSetup(nextSetup)
          setHealth(nextHealth)
          setLocalProvider(nextLocal)
          setExecutorModes(nextModes)
          setConfig(nextConfig)
          setRoutingCatalog(nextCatalog.agents ?? [])
          setSuggestedCli(defaultAgent.agent)
          const routed = nextConfig as ConfigResponse & {
            roleAssignments?: Record<
              string,
              { agent: string; model: string; effort?: string; color?: string } | null
            >
            taskAgentRules?: RoutingRule[]
          }
          const nextRules = (routed.taskAgentRules ?? []).map((rule) => ({
            ...rule,
            localId: ruleSequence.current++,
          }))
          setHiddenClis(nextClis.hiddenClis ?? [])
          setCustomClis(nextClis.clis.map(cliDraft))
          setEditingCli(null)
          setCliError(null)
          setBaseline({
            customClis: nextClis.clis.map(cliDraft),
            routingRoles: routed.roleAssignments ?? {},
            taskAgentRules: nextRules,
            apiMode: nextConfig.apiMode,
            maxIterations: nextConfig.agenticMaxIterations,
          })
          setRoutingRoles(routed.roleAssignments ?? {})
          setTaskAgentRules(nextRules)
          setApiMode(nextConfig.apiMode)
          setMaxIterations(nextConfig.agenticMaxIterations)
          setSettingsError(null)
        },
      )
      .catch((error: unknown) => {
        if (!disposed && !controller.signal.aborted)
          setSettingsError(
            error instanceof Error ? error.message : t('Settings could not be loaded'),
          )
      })
      .finally(() => {
        if (!disposed) setSettingsLoading(false)
      })
    return () => {
      disposed = true
      controller.abort()
    }
  }, [configProjectId, settingsReload])

  const refreshSettings = async () => {
    const [settings, nextConfig] = await Promise.all([getSettings(), getConfig(configProjectId)])
    const keys = mapSettingsKeys(settings)
    setApiKeys((current) => ({
      openrouter: { ...keys.openrouter, newKey: current.openrouter.newKey },
      anthropic: { ...keys.anthropic, newKey: current.anthropic.newKey },
      openai: { ...keys.openai, newKey: current.openai.newKey },
      ollama: keys.ollama,
    }))
    setOllamaHost(keys.ollama.masked)
    setConfig(nextConfig)
  }

  const handleSaveKey = async (provider: 'openrouter' | 'anthropic' | 'openai') => {
    const key = apiKeys[provider].newKey.trim()
    if (!key) return
    try {
      await saveApiKey(provider, key)
      await refreshSettings()
      setApiKeys((current) => ({ ...current, [provider]: { ...current[provider], newKey: '' } }))
      setEditingKeyProvider((current) => (current === provider ? null : current))
      showSaveSuccess(t('API keys'))
    } catch (error) {
      cancelKeyEdit(provider)
      showToast(error instanceof Error ? error.message : t('Could not save API key'), 'error')
    }
  }

  const cancelKeyEdit = (provider: 'openrouter' | 'anthropic' | 'openai') => {
    setApiKeys((current) => ({ ...current, [provider]: { ...current[provider], newKey: '' } }))
    setEditingKeyProvider(null)
  }

  const handleSaveOllama = async () => {
    try {
      await saveSettings({ OLLAMA_HOST: ollamaHost.trim() })
      await refreshSettings()
      setLocalProvider(await getLocalProvider())
      showSaveSuccess(t('Ollama settings'))
    } catch (error) {
      setOllamaHost(apiKeys.ollama.masked)
      showToast(
        error instanceof Error ? error.message : t('Could not save Ollama settings'),
        'error',
      )
    }
  }

  const handleSaveRouting = async (rules: RoutingRule[]) => {
    try {
      await saveConfig(
        {
          roleAssignments: routingRoles,
          taskAgentRules: rules.map(({ localId: _localId, ...rule }) => rule),
        },
        activeProjectId,
      )
      const updated = (await getConfig(configProjectId)) as ConfigResponse & {
        roleWarnings?: string[]
        roleAssignments?: Record<
          string,
          { agent: string; model: string; effort?: string; color?: string } | null
        >
        taskAgentRules?: RoutingRule[]
      }
      setConfig(updated)
      setBaseline(
        (current) =>
          current && {
            ...current,
            routingRoles: updated.roleAssignments ?? {},
            taskAgentRules: rules,
          },
      )
      return true
    } catch (error) {
      setRoutingRoles(baseline?.routingRoles ?? {})
      setTaskAgentRules(baseline?.taskAgentRules ?? [])
      showToast(error instanceof Error ? error.message : t('Could not save model routing'), 'error')
      return false
    }
  }

  const handleSavePermissionMode = async (permissionMode: 'yolo' | 'manual') => {
    try {
      await saveConfig({ permissionMode }, activeProjectId)
      setConfig((await getConfig(configProjectId)) as ConfigResponse)
      showToast(
        permissionMode === 'manual'
          ? t('Tasks created in chat: Ask first')
          : t('Tasks created in chat: Run automatically'),
      )
    } catch (error) {
      showToast(error instanceof Error ? error.message : t('Could not save permissions'), 'error')
    }
  }

  const handleSaveExecutor = async () => {
    try {
      await saveConfig(
        {
          apiMode,
          agenticMaxIterations: maxIterations,
        },
        activeProjectId,
      )
      setBaseline((current) => current && { ...current, apiMode, maxIterations })
      return true
    } catch (error) {
      if (baseline) {
        setApiMode(baseline.apiMode)
        setMaxIterations(baseline.maxIterations)
      }
      showToast(
        error instanceof Error ? error.message : t('Could not save executor settings'),
        'error',
      )
      return false
    }
  }

  const handleSaveClis = async (clis: CliDraft[]) => {
    try {
      await saveClis(clis.map(cliConfig), activeProjectId)
      const updated = (await getClis()).clis.map(cliDraft)
      setCustomClis((items) =>
        items.map((item) => ({
          ...item,
          savedId: updated.some((saved) => saved.id === item.id) ? item.id : item.savedId,
          installed: updated.find((saved) => saved.id === item.id)?.installed ?? false,
        })),
      )
      setBaseline((current) => current && { ...current, customClis: updated })
      setCliError(null)
      const response = await fetch('/api/models/catalog')
      if (response.ok) setRoutingCatalog((await response.json()).agents ?? [])
      return true
    } catch (error) {
      setCustomClis(baseline?.customClis ?? [])
      const message = error instanceof Error ? error.message : t('Could not save CLIs')
      setCliError(message)
      showToast(message, 'error')
      return false
    }
  }

  // Serialize saves. Text remains local until blur/Enter; invalid drafts never reach the API.
  useEffect(() => {
    if (!baseline || settingsLoading || savingChanges || textEditing.current) return
    const timer = window.setTimeout(() => {
      const rules = taskAgentRules.flatMap((rule) => {
        const saved = baseline.taskAgentRules.find((item) => item.localId === rule.localId)
        return validRule(rule) ? [rule] : saved ? [saved] : []
      })
      const clis = customClis.flatMap((cli, index) => {
        const saved = baseline.customClis.find((item) => item.id === cli.savedId)
        return validCli(cli, index) ? [cli] : saved ? [saved] : []
      })
      const routingChanged =
        JSON.stringify([routingRoles, rules]) !==
        JSON.stringify([baseline.routingRoles, baseline.taskAgentRules])
      const executorChanged =
        apiMode !== baseline.apiMode || maxIterations !== baseline.maxIterations
      const clisChanged =
        JSON.stringify(clis.map(cliConfig)) !== JSON.stringify(baseline.customClis.map(cliConfig))
      if (!routingChanged && !executorChanged && !clisChanged) return
      setSavingChanges(true)
      void (async () => {
        try {
          if (routingChanged) await handleSaveRouting(rules)
          else if (executorChanged) await handleSaveExecutor()
          else if (clisChanged) await handleSaveClis(clis)
        } finally {
          setSavingChanges(false)
        }
      })()
    }, 0)
    return () => window.clearTimeout(timer)
  })

  // biome-ignore lint/correctness/useExhaustiveDependencies: descartar borradores solo al navegar; baseline y validadores cambian durante la edición y el guardado, cuando no deben descartarse.
  useEffect(() => {
    // Navigating away discards incomplete local entries without a prompt.
    if (activeSection !== 'model_routing') {
      setTaskAgentRules((items) =>
        items.flatMap((rule) => {
          if (validRule(rule)) return [rule]
          const saved = baseline?.taskAgentRules.find((item) => item.localId === rule.localId)
          return saved ? [saved] : []
        }),
      )
    }
    if (activeSection !== 'providers') {
      setCustomClis((items) =>
        items.flatMap((cli, index) => {
          if (validCli(cli, index)) return [cli]
          const saved = baseline?.customClis.find((item) => item.id === cli.savedId)
          return saved ? [saved] : []
        }),
      )
      setEditingCli(null)
    }
  }, [activeSection])

  const AGENTS_LIST = [
    {
      id: 'Auto',
      name: t('Auto'),
      isCli: false,
      installed: true,
      icon: <Shuffle className="w-5 h-5 text-sky-400" />,
    },
    {
      id: 'Claude',
      name: 'Claude',
      isCli: true,
      installed: true,
      icon: <ProviderLogo id="claude" className="w-5 h-5 text-amber-400" />,
    },
    {
      id: 'Codex',
      name: 'Codex',
      isCli: true,
      installed: true,
      icon: <ProviderLogo id="codex" className="w-5 h-5 text-emerald-400" />,
    },
    {
      id: 'OpenCode',
      name: 'OpenCode',
      isCli: true,
      installed: false,
      icon: <Terminal className="w-5 h-5 text-zinc-400" />,
    },
    {
      id: 'Local',
      name: t('Local'),
      isCli: false,
      installed: true,
      icon: <Server className="w-5 h-5 text-purple-400" />,
    },
    {
      id: 'API',
      name: 'API',
      isCli: false,
      installed: true,
      icon: <Globe className="w-5 h-5 text-blue-400" />,
    },
  ]

  const routingAgentName = (id: string) =>
    routingCatalog.find((entry) => entry.id === id)?.label ??
    AGENTS_LIST.find((entry) => entry.id.toLowerCase() === id)?.name ??
    id

  const selectedProject = projects.find((p) => p.id === selectedProjectId) || projects[0]

  const themeOptions = [
    { id: 'orchestos', name: 'OrchestOS' },
    { id: 'graphite', name: 'Graphite' },
    { id: 'carbon', name: 'Carbon' },
    { id: 'light', name: t('Light') },
  ]

  const isProjectSection = activeSection.startsWith('project_')
  // These pages show server values: after a failed load their controls would be made up.
  const loadedSection =
    settingsError &&
    ['providers', 'api_models', 'model_routing', 'executor', 'health'].includes(activeSection)
      ? ''
      : activeSection
  const workView = isProjectSection && isWorkView(activeProjectTab) ? activeProjectTab : ''
  useEffect(() => onShowWork?.(workView), [workView, onShowWork])
  // Handle clicking a specific project navigation item
  const handleNavToProject = (projId: string) => {
    setSelectedProjectId(projId)
    onSelectProject(projId)
    setActiveSection(`project_${projId}`)
  }

  const navHighlight = (
    <motion.span
      data-settings-nav-active
      aria-hidden
      layoutId="settings-nav-active"
      transition={reduceActivityMotion ? { duration: 0 } : spring.moderate}
      className="pointer-events-none absolute inset-0 -z-10 rounded-control bg-app-surface"
    />
  )

  return (
    <div
      ref={settingsRootRef}
      data-settings-saving={savingChanges || undefined}
      onFocusCapture={(event) => {
        // A radio or checkbox commits on click; only typed text waits for blur to autosave.
        const choice =
          event.target instanceof HTMLInputElement &&
          (event.target.type === 'radio' || event.target.type === 'checkbox')
        if (
          !choice &&
          (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement)
        )
          textEditing.current = true
      }}
      onBlurCapture={() => {
        textEditing.current = false
        commitText((version) => version + 1)
      }}
      onKeyDownCapture={(event) => {
        if (
          event.key === 'Enter' &&
          (event.target instanceof HTMLInputElement ||
            (event.target instanceof HTMLTextAreaElement &&
              !event.target.closest('[data-project-general]'))) &&
          !event.target.closest('[role=dialog]') &&
          !event.shiftKey
        ) {
          event.preventDefault()
          event.target.blur()
        }
      }}
      className="flex-1 flex h-full text-app overflow-hidden"
    >
      <AnimatePresence>
        {paletteOpen && (
          <motion.div
            data-settings-search-backdrop
            className="fixed inset-0 z-50 flex items-center justify-center bg-app-bg/60 p-6"
            initial={reduceActivityMotion ? false : { opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={reduceActivityMotion ? { duration: 0 } : spring.slow}
            onClick={(event) => {
              if (event.target === event.currentTarget) closeSettingsSearch()
            }}
          >
            {/* biome-ignore lint/a11y/noNoninteractiveElementInteractions: Captura navegación y foco del buscador; dialog nativo cambiaría el comportamiento modal. */}
            <div
              ref={paletteRef}
              role="dialog"
              aria-modal="true"
              aria-label={t('Search settings')}
              className="relative isolate w-full max-w-xl"
              onKeyDown={(event) => {
                if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                  event.preventDefault()
                  setSearchIndex((current) =>
                    searchResults.length
                      ? (current + (event.key === 'ArrowDown' ? 1 : -1) + searchResults.length) %
                        searchResults.length
                      : 0,
                  )
                }
                if (event.key === 'Enter' && searchResults[searchIndex]) {
                  event.preventDefault()
                  chooseSettingsResult(searchResults[searchIndex])
                }
                if (event.key === 'Tab') {
                  event.preventDefault()
                  paletteInputRef.current?.focus()
                }
              }}
            >
              <motion.div
                aria-hidden
                data-settings-search-surface
                layoutId={reduceActivityMotion ? undefined : 'settings-search-surface'}
                transition={reduceActivityMotion ? { duration: 0 } : spring.slow}
                style={{ borderRadius: 16 }}
                className="pointer-events-none absolute inset-0 -z-10 border border-app bg-app-surface shadow-2xl"
              />
              <motion.div
                initial={reduceActivityMotion ? false : { opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0, transition: spring.fast.exit }}
                transition={
                  reduceActivityMotion
                    ? { duration: 0 }
                    : { ...spring.fast, delay: spring.slow.duration }
                }
              >
                <div className="flex items-center gap-3 px-4 py-3">
                  <Search aria-hidden className="h-4 w-4 text-app-muted" />
                  <input
                    ref={paletteInputRef}
                    // biome-ignore lint/a11y/noAutofocus: El buscador o diálogo recién abierto debe enfocar su campo inicial.
                    autoFocus
                    type="text"
                    role="combobox"
                    aria-label={t('Search settings')}
                    aria-expanded="true"
                    aria-controls="settings-search-results"
                    aria-autocomplete="list"
                    aria-activedescendant={
                      searchResults[searchIndex] ? `settings-result-${searchIndex}` : undefined
                    }
                    placeholder={t('Search settings...')}
                    value={searchQuery}
                    onChange={(event) => {
                      setSearchQuery(event.target.value)
                      setSearchIndex(0)
                    }}
                    className="min-w-0 flex-1 bg-transparent text-sm text-app outline-none placeholder:text-app-muted"
                  />
                </div>
                <div
                  id="settings-search-results"
                  role="listbox"
                  aria-label={t('Results')}
                  className="max-h-[50vh] overflow-y-auto p-2"
                >
                  {searchResults.map((entry, index) => (
                    <div
                      key={entry.id}
                      id={`settings-result-${index}`}
                      role="option"
                      tabIndex={0}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter' || event.key === ' ') {
                          event.preventDefault()
                          event.stopPropagation()
                          chooseSettingsResult(entry)
                        }
                      }}
                      aria-selected={searchIndex === index}
                      data-settings-result={entry.id}
                      data-settings-result-index={index}
                      className="relative isolate cursor-pointer rounded-control px-3 py-2 text-sm text-app"
                      onMouseEnter={() => setSearchIndex(index)}
                      onClick={() => chooseSettingsResult(entry)}
                    >
                      {searchIndex === index && (
                        <motion.span
                          aria-hidden
                          layoutId="settings-search-selected"
                          transition={reduceActivityMotion ? { duration: 0 } : spring.moderate}
                          className="pointer-events-none absolute inset-0 -z-10 rounded-control bg-app-elevated"
                        />
                      )}
                      {t(entry.label)}
                    </div>
                  ))}
                  {searchResults.length === 0 && (
                    <p className="px-3 py-2 text-sm text-app-muted">{t('No results')}</p>
                  )}
                </div>
              </motion.div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
      {highlightTarget &&
        createPortal(
          <motion.span
            key={searchDestination?.id}
            aria-hidden
            data-settings-highlight
            initial={reduceActivityMotion ? false : { opacity: 0 }}
            animate={{ opacity: reduceActivityMotion || !highlightFading ? 1 : 0 }}
            transition={reduceActivityMotion ? { duration: 0 } : spring.slow}
            className="pointer-events-none absolute inset-0 z-10 rounded-control bg-app-accent/10"
          />,
          highlightTarget,
        )}

      {/* Settings Navigation Sidebar */}
      <aside
        data-ff
        className="w-64 flex-shrink-0 bg-app-bg flex flex-col justify-between overflow-y-auto"
      >
        <div className="p-3.5 space-y-4">
          {/* Back to App button */}
          <button
            type="button"
            onClick={onBackToApp}
            className="flex h-7 items-center gap-2 rounded-control px-2 text-[12.5px] font-medium text-app-muted transition-colors hover:bg-app-surface hover:text-app"
          >
            <ArrowLeft className="w-4 h-4 text-app-muted" />
            <span>{t('Back to app')}</span>
          </button>

          {/* Shared surface grows from this input into the command palette. */}
          <div className="h-7">
            {!paletteOpen && (
              <div className="relative isolate">
                <motion.div
                  aria-hidden
                  layoutId={reduceActivityMotion ? undefined : 'settings-search-surface'}
                  transition={reduceActivityMotion ? { duration: 0 } : spring.slow}
                  style={{ borderRadius: 6 }}
                  className="pointer-events-none absolute inset-0 -z-10 bg-app-surface"
                />
                <motion.div
                  initial={reduceActivityMotion ? false : { opacity: 0 }}
                  animate={{ opacity: 1 }}
                  transition={
                    reduceActivityMotion
                      ? { duration: 0 }
                      : { ...spring.fast, delay: spring.slow.duration }
                  }
                >
                  <Search className="pointer-events-none w-4 h-4 text-app-muted absolute left-2 top-1.5" />
                  <input
                    ref={sidebarSearchRef}
                    type="text"
                    readOnly
                    value=""
                    onFocus={() => {
                      if (!restoringSearchFocus.current) openSettingsSearch()
                    }}
                    onClick={openSettingsSearch}
                    placeholder={t('Search settings...')}
                    aria-label={t('Search settings')}
                    className="h-7 w-full rounded-control bg-transparent pl-8 pr-2.5 text-[12.5px] text-app outline-none placeholder:text-app-muted"
                  />
                </motion.div>
              </div>
            )}
          </div>

          {/* Settings Groups matching the real application structure */}
          <div className="space-y-4 pt-1 text-[12.5px]">
            {[
              {
                label: t('App'),
                entries: [
                  { id: 'general', label: t('General'), icon: SettingsIcon },
                  { id: 'appearance', label: t('Appearance'), icon: Palette },
                  { id: 'keybindings', label: t('Keybindings'), icon: Keyboard },
                  { id: 'terminal', label: t('Terminal'), icon: Terminal },
                  { id: 'editor', label: t('Editor'), icon: FileCode },
                  { id: 'chat', label: t('Chat'), icon: MessageSquare },
                  { id: 'browser', label: t('Browser'), icon: Globe },
                  { id: 'notifications', label: t('Notifications'), icon: Bell },
                ],
              },
              {
                label: t('Agents'),
                entries: [
                  { id: 'providers', label: t('Providers'), icon: Bot },
                  { id: 'model_routing', label: t('Model routing'), icon: Cpu },
                  ...(showApiExecutor
                    ? [{ id: 'executor' as const, label: t('Executor'), icon: Server }]
                    : []),
                  { id: 'api_models', label: t('API keys'), icon: Key },
                ],
              },
              {
                label: t('Observe'),
                entries: [
                  { id: 'health', label: t('Health'), icon: Activity },
                  { id: 'usage', label: t('Usage'), icon: DollarSign },
                  { id: 'storage', label: t('Storage'), icon: HardDrive },
                ],
              },
              {
                label: t('Protect'),
                entries: [{ id: 'danger_zone', label: t('Danger zone'), icon: ShieldAlert }],
              },
            ].map((group) => (
              <div key={group.label} className="space-y-0.5">
                <div className="text-[11px] font-semibold text-app-muted px-2 mb-1">
                  {group.label}
                </div>
                {group.entries.map(({ id, label, icon: Icon }) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setActiveSection(id)}
                    aria-current={activeSection === id ? 'page' : undefined}
                    className={`relative isolate w-full flex h-7 items-center gap-2 px-2 rounded-control text-left text-[12.5px] font-medium transition-colors ${
                      activeSection === id
                        ? 'text-app [&_svg]:text-app'
                        : 'text-app-muted hover:text-app hover:bg-app-surface'
                    }`}
                  >
                    {activeSection === id && navHighlight}
                    <Icon className="w-4 h-4 text-app-muted" />
                    <span>{label}</span>
                    {id === 'providers' && providers.some((cli) => cli.updateAvailable) && (
                      <span
                        data-provider-update-dot
                        aria-hidden="true"
                        className="ml-auto size-1.5 rounded-full bg-app-warning"
                      />
                    )}
                    {id === 'health' && health && (
                      <span
                        data-health-dot
                        data-health-state={health.system.ready ? 'ready' : 'attention'}
                        aria-hidden="true"
                        className={`ml-auto size-1.5 rounded-full ${health.system.ready ? 'bg-app-success' : 'bg-app-warning'}`}
                      />
                    )}
                  </button>
                ))}
              </div>
            ))}

            {/* GROUP 5: PROJECTS (Individual item per project) */}
            <div className="space-y-0.5 pt-1">
              <div className="text-[11px] font-semibold text-app-muted px-2 mb-1 flex items-center justify-between">
                <span>{t('Projects')}</span>
                {onAddProject && <ProjectAddButton onSelect={onAddProject} />}
              </div>

              {projects.length === 0 ? (
                <div className="px-2 py-2 text-[12.5px] text-app-muted">
                  {t('No projects registered')}
                </div>
              ) : (
                projects.map((p) => {
                  const isCurrent = activeSection === `project_${p.id}`
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => handleNavToProject(p.id)}
                      aria-current={isCurrent ? 'page' : undefined}
                      className={`relative isolate w-full flex h-7 items-center gap-2 px-2 rounded-control text-left text-[12.5px] font-medium transition-colors truncate ${
                        isCurrent
                          ? 'text-app [&_svg]:text-app'
                          : 'text-app-muted hover:text-app hover:bg-app-surface'
                      }`}
                    >
                      {isCurrent && navHighlight}
                      <ProjectIcon name={p.icon} className="w-4 h-4 text-app-muted flex-shrink-0" />
                      <span className="truncate">{p.name}</span>
                    </button>
                  )
                })
              )}
            </div>
          </div>
        </div>
      </aside>

      {/* Main Settings Content Area */}
      <main className="relative flex-1 flex flex-col overflow-hidden rounded-tl-[10px] bg-app-surface text-app">
        {settingsLoading && !settingsError && (
          <div className="pointer-events-none absolute right-4 top-3 z-10 text-xs text-app-muted">
            {t('Loading live settings…')}
          </div>
        )}
        {settingsError && (
          <div
            data-settings-error
            className="flex items-center gap-3 border-b border-app bg-app-surface px-4 py-2 text-xs"
          >
            <span role="alert" className="text-app-error">
              {settingsError}
            </span>
            <Button
              variant="secondary"
              size="compact"
              disabled={settingsLoading}
              onClick={() => setSettingsReload((value) => value + 1)}
            >
              {t('Retry')}
            </Button>
          </div>
        )}

        {/* SECTION: GENERAL */}
        {activeSection === 'general' && (
          <SettingsPage title={t('General')}>
            <SettingsGroup>
              <SettingsRow data-settings-anchor="language" label={t('Language')}>
                <Select
                  ariaLabel={t('Language')}
                  value={language}
                  onChange={(value) => {
                    void setLanguage(value as 'en' | 'es').catch(() =>
                      showToast(t('Could not load the language'), 'error'),
                    )
                  }}
                  options={LANGUAGES.map(({ value, label }) => ({ value, label: t(label) }))}
                />
              </SettingsRow>
              <SettingsRow
                label={
                  <SettingsTooltipLabel
                    content={t(
                      '"No" hides code tools, makes the chat explain in plain words and turns on interview and security skills',
                    )}
                    label={t('Do you write code?')}
                  />
                }
              >
                <SettingsSegmented
                  value={profile.codes === true ? 'yes' : profile.codes === false ? 'no' : ''}
                  onChange={(value) => void profile.save(value === 'yes')}
                  ariaLabel={t('Do you write code?')}
                  options={[
                    { value: 'yes', label: t('Yes') },
                    { value: 'no', label: t('No') },
                  ]}
                />
              </SettingsRow>
              {profile.error && (
                <p role="alert" className="text-sm text-rose-400">
                  {profile.error}
                </p>
              )}
            </SettingsGroup>
          </SettingsPage>
        )}

        {activeSection === 'appearance' && (
          <SettingsPage title={t('Appearance')}>
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              {themeOptions.map((th) => {
                const isSelected = currentTheme === th.id
                return (
                  <button
                    key={th.id}
                    type="button"
                    data-settings-anchor={`theme-${th.id}`}
                    aria-label={th.name}
                    aria-pressed={isSelected}
                    onClick={() => onSelectTheme(th.id)}
                    className={`flex flex-col gap-2 rounded-card border bg-app-card p-2 text-left ${isSelected ? 'border-[var(--app-accent)]' : 'border-app'}`}
                  >
                    {/* span: los tokens del tema salen de data-theme, sin ser la raíz de la app */}
                    <span
                      data-theme={th.id}
                      aria-hidden
                      className="flex h-20 w-full overflow-hidden rounded-control border border-app bg-app-bg"
                    >
                      <span className="flex w-1/4 flex-col gap-1 p-1">
                        <span className="h-1 rounded-full bg-app-muted" />
                        <span className="h-1 rounded-full bg-app-muted opacity-50" />
                      </span>
                      <span className="mt-2 flex flex-1 flex-col rounded-tl-control bg-app-surface p-2">
                        <span className="flex flex-col gap-2 rounded-control border border-app bg-app-card p-2">
                          <span className="h-1 w-3/4 rounded-full bg-app-muted opacity-50" />
                          <span className="h-2 w-1/2 rounded-full bg-app-accent" />
                        </span>
                      </span>
                    </span>
                    <span className="flex h-4 items-center justify-between px-1 text-[13px] font-medium text-app">
                      {th.name}
                      {isSelected ? (
                        <Check className="h-4 w-4 text-app-accent" aria-label={t('Active')} />
                      ) : null}
                    </span>
                  </button>
                )
              })}
            </div>
            <SettingsGroup>
              <SettingsRow label={t('Interface scale')} data-settings-anchor="interface-scale">
                <div className="flex items-center gap-2">
                  <Select
                    ariaLabel={t('Interface scale')}
                    value={String(appearanceSettings.uiScale)}
                    onChange={(value) => writeAppearanceSettings({ uiScale: Number(value) })}
                    options={UI_SCALES.map((scale) => ({
                      value: String(scale),
                      label: `${Math.round(scale * 100)}%`,
                    }))}
                  />
                  {appearanceSettings.uiScale !== resetScale() && (
                    <Button
                      variant="secondary"
                      size="compact"
                      onClick={() => writeAppearanceSettings({ uiScale: resetScale() })}
                    >
                      {t('Reset')}
                    </Button>
                  )}
                </div>
              </SettingsRow>
              <SettingsRow
                label={t('Show git-ignored files')}
                data-settings-anchor="show-git-ignored"
              >
                <SettingsSwitch
                  aria-label={t('Show git-ignored files')}
                  checked={appearanceSettings.showGitIgnored}
                  onChange={(event) =>
                    writeAppearanceSettings({ showGitIgnored: event.target.checked })
                  }
                />
              </SettingsRow>
              <SettingsRow label={t('Diff colors')} data-settings-anchor="diff-colors">
                <SettingsSegmented
                  value={appearanceSettings.diffPalette}
                  onChange={(value) =>
                    writeAppearanceSettings({ diffPalette: value as 'default' | 'colorblind' })
                  }
                  ariaLabel={t('Diff colors')}
                  options={[
                    { value: 'default', label: t('Default') },
                    { value: 'colorblind', label: t('Color-blind friendly') },
                  ]}
                />
              </SettingsRow>
            </SettingsGroup>
          </SettingsPage>
        )}

        {activeSection === 'keybindings' && (
          <SettingsPage title={t('Keybindings')}>
            <div className="flex items-center gap-3">
              <div className="relative flex-1">
                <Search
                  aria-hidden
                  className="pointer-events-none absolute left-2.5 top-2 size-4 text-app-muted"
                />
                <input
                  type="search"
                  aria-label={t('Search keybindings')}
                  placeholder={t('Search keybindings...')}
                  value={keybindingQuery}
                  onChange={(event) => setKeybindingQuery(event.target.value)}
                  className="h-8 w-full rounded-control border border-app bg-app-card pl-8 pr-3 text-[13px] outline-none focus-visible:ring-1 focus-visible:ring-app-accent"
                />
              </div>
              {Object.keys(chordOverrides).length > 0 && (
                <Button
                  variant="secondary"
                  size="compact"
                  onClick={() => {
                    resetAllChords()
                    stopRecording()
                  }}
                >
                  {t('Reset all')}
                </Button>
              )}
            </div>
            <div data-keybindings className="flex flex-col gap-6">
              {KEYBINDING_GROUPS.map((when) => {
                const bindings = KEYBINDINGS.filter(
                  (binding) =>
                    binding.when === when &&
                    normalizeSettingsSearch(
                      `${t(binding.title)} ${binding.keys.join('+')}`,
                    ).includes(normalizeSettingsSearch(keybindingQuery.trim())),
                )
                if (!bindings.length) return null
                return (
                  <SettingsGroup key={when} title={t(when)}>
                    {bindings.map((binding) => (
                      <div
                        key={binding.id}
                        data-keybinding={binding.id}
                        data-settings-anchor={`keybinding-${binding.id}`}
                      >
                        <SettingsRow label={t(binding.title)}>
                          <div className="flex flex-col items-end gap-2 text-[13px]">
                            <div className="flex items-center gap-3">
                              <button
                                type="button"
                                data-keybinding-record
                                aria-label={t(binding.title)}
                                aria-live="polite"
                                className="inline-flex items-center gap-1 rounded-control focus-visible:ring-1 focus-visible:ring-app-accent"
                                onClick={() => {
                                  setRecordError('')
                                  setChordConflict(null)
                                  setRecording(binding.id)
                                }}
                              >
                                {recording === binding.id
                                  ? t('Press keys…')
                                  : effectiveChord(binding.id) === null
                                    ? t('Disabled')
                                    : binding.keys.map((key) => (
                                        <kbd
                                          key={key}
                                          className="rounded border border-app bg-app-elevated px-1.5 py-0.5 font-mono text-xs"
                                        >
                                          {key}
                                        </kbd>
                                      ))}
                              </button>
                              {Object.hasOwn(chordOverrides, binding.id) && (
                                <button
                                  type="button"
                                  className="text-app-muted hover:text-app"
                                  onClick={() => {
                                    resetChord(binding.id)
                                    stopRecording()
                                  }}
                                >
                                  {t('Reset')}
                                </button>
                              )}
                            </div>
                            {recording === binding.id && recordError && (
                              <div className="text-app-error" role="alert">
                                {t(recordError)}
                              </div>
                            )}
                            {recording === binding.id && chordConflict && (
                              <div className="flex items-center gap-3">
                                <span>
                                  {t('Used by {command}', {
                                    command: t(
                                      KEYBINDINGS.find((entry) => entry.id === chordConflict.id)!
                                        .title,
                                    ),
                                  })}
                                </span>
                                <button
                                  ref={replaceChordRef}
                                  type="button"
                                  onClick={() => {
                                    setChord(chordConflict.id, null)
                                    setChord(binding.id, chordConflict.chord)
                                    stopRecording()
                                  }}
                                >
                                  {t('Replace')}
                                </button>
                                <button type="button" onClick={stopRecording}>
                                  {t('Cancel')}
                                </button>
                              </div>
                            )}
                          </div>
                        </SettingsRow>
                      </div>
                    ))}
                  </SettingsGroup>
                )
              })}
            </div>
          </SettingsPage>
        )}

        {activeSection === 'notifications' && (
          <SettingsPage title={t('Notifications')}>
            <SettingsGroup>
              {(
                [
                  ['turnFinished', msg('When an agent finishes')],
                  ['needsInput', msg('When an agent needs your input')],
                  ['sound', msg('Play a sound')],
                ] as const
              ).map(([key, label]) => (
                <SettingsRow
                  key={key}
                  data-settings-anchor={`notifications-${key}`}
                  label={t(label)}
                >
                  <SettingsSwitch
                    aria-label={t(label)}
                    checked={notificationSettings[key]}
                    onChange={(event) => writeNotificationSettings({ [key]: event.target.checked })}
                  />
                </SettingsRow>
              ))}
              <SettingsRow
                data-settings-anchor="notifications-permission"
                label={t('Browser permission')}
              >
                <div className="flex items-center gap-3">
                  <span className="text-xs text-app-muted">
                    {notificationPermission === 'granted'
                      ? t('Allowed')
                      : notificationPermission === 'default'
                        ? t('Not requested')
                        : notificationPermission === 'denied'
                          ? t("Blocked. Allow it in the browser's site settings")
                          : t('Not supported')}
                  </span>
                  {notificationPermission === 'default' && (
                    <Button
                      size="compact"
                      onClick={() =>
                        void Notification.requestPermission().then(setNotificationPermission)
                      }
                    >
                      {t('Allow notifications')}
                    </Button>
                  )}
                  <Button
                    variant="secondary"
                    size="compact"
                    disabled={notificationPermission !== 'granted' && !notificationSettings.sound}
                    onClick={() =>
                      deliverAttention(
                        {
                          key: 'test',
                          threadId: 'test',
                          title: t('Notifications'),
                          type: 'turnFinished',
                          body: msg('Finished') as 'Finished',
                        },
                        notificationSettings.sound,
                        () => undefined,
                      )
                    }
                  >
                    {t('Send test')}
                  </Button>
                </div>
              </SettingsRow>
            </SettingsGroup>
          </SettingsPage>
        )}

        {activeSection === 'browser' && (
          <SettingsPage title={t('Browser')}>
            <SettingsGroup>
              <SettingsRow data-settings-anchor="browser-recent-sites" label={t('Recent sites')}>
                <SettingsSwitch
                  aria-label={t('Recent sites')}
                  checked={browserSettings.recentSites}
                  onChange={(event) =>
                    writeBrowserSettings('', { recentSites: event.target.checked })
                  }
                />
              </SettingsRow>
            </SettingsGroup>
            {browserProject && (
              <SettingsGroup title={browserProject.name}>
                {browserCommand && (
                  <SettingsRow data-settings-anchor="browser-server" label={t('Server')}>
                    <code className="max-w-80 truncate font-mono text-xs text-app-muted">
                      {browserCommand}
                    </code>
                  </SettingsRow>
                )}
                <SettingsRow
                  data-settings-anchor="browser-on-launch"
                  label={t('When the server starts')}
                >
                  <SettingsSegmented
                    value={projectBrowser.onLaunch}
                    onChange={(onLaunch) => writeBrowserSettings(browserProject.id, { onLaunch })}
                    ariaLabel={t('When the server starts')}
                    options={[
                      { value: 'follow', label: t('Open its page') },
                      { value: 'keep', label: t('Keep current page') },
                    ]}
                  />
                </SettingsRow>
                <SettingsRow
                  data-settings-anchor="browser-history"
                  label={t('History')}
                  description={
                    confirmClearHistory
                      ? t('Clear recent sites for {name}?', { name: browserProject.name })
                      : undefined
                  }
                >
                  {confirmClearHistory ? (
                    <div className="flex gap-2">
                      <Button
                        type="button"
                        variant="ghost"
                        autoFocus
                        onClick={() => setConfirmClearHistory(false)}
                      >
                        {t('Cancel')}
                      </Button>
                      <Button
                        type="button"
                        variant="primary"
                        size="compact"
                        onClick={() => {
                          clearRecentSites(browserProject.id)
                          setConfirmClearHistory(false)
                        }}
                      >
                        {t('Clear')}
                      </Button>
                    </div>
                  ) : (
                    <Button
                      type="button"
                      variant="secondary"
                      size="compact"
                      disabled={projectBrowser.sites.length === 0}
                      onClick={() => setConfirmClearHistory(true)}
                    >
                      {t('Clear history…')}
                    </Button>
                  )}
                </SettingsRow>
              </SettingsGroup>
            )}
          </SettingsPage>
        )}

        {activeSection === 'chat' && (
          <SettingsPage title={t('Chat')}>
            <SettingsGroup>
              <SettingsRow
                data-settings-anchor="chat-send-key"
                label={t('Send with')}
                description={
                  chatSettings.sendKey === 'enter'
                    ? t('Shift+Enter inserts a new line.')
                    : t('Enter inserts a new line.')
                }
              >
                <SettingsSegmented
                  value={chatSettings.sendKey}
                  onChange={(sendKey) => writeChatSettings({ sendKey })}
                  ariaLabel={t('Send with')}
                  options={[
                    { value: 'enter', label: 'Enter' },
                    { value: 'mod-enter', label: isMacPlatform() ? '⌘ Enter' : 'Ctrl Enter' },
                  ]}
                />
              </SettingsRow>
              <SettingsRow
                data-settings-anchor="chat-while-running"
                label={t('While the agent is working')}
              >
                <SettingsSegmented
                  value={chatSettings.whileRunning}
                  onChange={(whileRunning) => writeChatSettings({ whileRunning })}
                  ariaLabel={t('While the agent is working')}
                  options={[
                    { value: 'queue', label: t('Queue message') },
                    { value: 'stop-and-send', label: t('Stop and send') },
                  ]}
                />
              </SettingsRow>
              <SettingsRow data-settings-anchor="chat-dictation" label={t('Dictation')}>
                <SettingsSegmented
                  value={chatSettings.dictationLanguage}
                  onChange={(dictationLanguage) => writeChatSettings({ dictationLanguage })}
                  ariaLabel={t('Dictation')}
                  options={[
                    { value: 'es', label: 'Español' },
                    { value: 'en', label: 'English' },
                    { value: 'auto', label: t('Auto') },
                  ]}
                />
              </SettingsRow>
              <SettingsRow
                data-settings-anchor="chat-close-running"
                label={t("Closing a working agent's tab")}
              >
                <SettingsSegmented
                  value={chatSettings.closeRunningTab}
                  onChange={(closeRunningTab) => writeChatSettings({ closeRunningTab })}
                  ariaLabel={t("Closing a working agent's tab")}
                  options={[
                    { value: 'ask', label: t('Ask') },
                    { value: 'stop', label: t('Stop it') },
                    { value: 'keep', label: t('Keep running') },
                  ]}
                />
              </SettingsRow>
              {(
                [
                  {
                    key: 'confirmDelete',
                    anchor: 'chat-confirm-delete',
                    label: t('Confirm before deleting a chat'),
                  },
                  {
                    key: 'confirmArchive',
                    anchor: 'chat-confirm-archive',
                    label: t('Confirm before archiving an agent'),
                  },
                ] as const
              ).map(({ key, anchor, label }) => (
                <SettingsRow key={key} data-settings-anchor={anchor} label={label}>
                  <SettingsSwitch
                    aria-label={label}
                    checked={chatSettings[key]}
                    onChange={(event) => writeChatSettings({ [key]: event.target.checked })}
                  />
                </SettingsRow>
              ))}
            </SettingsGroup>
          </SettingsPage>
        )}

        {activeSection === 'terminal' && (
          <SettingsPage title={t('Terminal')}>
            <SettingsGroup>
              <SettingsRow data-settings-anchor="terminal-font-family" label={t('Font family')}>
                <Select
                  ariaLabel={t('Font family')}
                  className="w-40"
                  value={terminalFont}
                  onChange={(fontFamily) => writeTerminalSettings({ fontFamily })}
                  options={[
                    ...(TERMINAL_FONTS.some(({ value }) => value === terminalFont)
                      ? []
                      : [
                          {
                            value: terminalFont,
                            label: terminalFont.split(',')[0].replace(/['"]/g, '').slice(0, 28),
                          },
                        ]),
                    ...TERMINAL_FONTS,
                  ]}
                />
              </SettingsRow>
              {(
                [
                  {
                    key: 'fontSize',
                    anchor: 'font-size',
                    label: t('Font size'),
                    min: 10,
                    max: 24,
                    step: 1,
                  },
                  {
                    key: 'lineHeight',
                    anchor: 'line-height',
                    label: t('Line height'),
                    min: 1,
                    max: 2,
                    step: 0.1,
                  },
                  {
                    key: 'scrollback',
                    anchor: 'scrollback',
                    label: t('Scrollback'),
                    min: 100,
                    max: 100000,
                    step: 1,
                  },
                ] as const
              ).map(({ key, anchor, label, min, max, step }) => (
                <SettingsRow key={key} data-settings-anchor={`terminal-${anchor}`} label={label}>
                  <SettingsStepper
                    editable
                    ariaLabel={label}
                    value={terminalSettings[key]}
                    min={min}
                    max={max}
                    step={key === 'scrollback' ? 1000 : step}
                    inputStep={step}
                    onChange={(value) => writeTerminalSettings({ [key]: value })}
                  />
                </SettingsRow>
              ))}
              <SettingsRow data-settings-anchor="terminal-cursor-style" label={t('Cursor style')}>
                <SettingsSegmented
                  value={terminalSettings.cursorStyle}
                  onChange={(cursorStyle) => writeTerminalSettings({ cursorStyle })}
                  ariaLabel={t('Cursor style')}
                  options={[
                    { value: 'block', label: t('Block') },
                    { value: 'bar', label: t('Bar') },
                    { value: 'underline', label: t('Underline') },
                  ]}
                />
              </SettingsRow>
              <SettingsRow data-settings-anchor="terminal-cursor-blink" label={t('Cursor blink')}>
                <SettingsSwitch
                  aria-label={t('Cursor blink')}
                  checked={terminalSettings.cursorBlink}
                  onChange={(event) => writeTerminalSettings({ cursorBlink: event.target.checked })}
                />
              </SettingsRow>
            </SettingsGroup>
          </SettingsPage>
        )}

        {activeSection === 'editor' && (
          <SettingsPage title={t('Editor')}>
            <SettingsGroup>
              <SettingsRow data-settings-anchor="editor-auto-save" label={t('Auto save')}>
                <SettingsSwitch
                  aria-label={t('Auto save')}
                  checked={editorSettings.autoSave === 'afterDelay'}
                  onChange={(event) =>
                    writeEditorSettings({ autoSave: event.target.checked ? 'afterDelay' : 'off' })
                  }
                />
              </SettingsRow>
              {editorSettings.autoSave === 'afterDelay' && (
                <SettingsRow
                  data-settings-anchor="editor-auto-save-delay"
                  label={t('Auto save delay')}
                >
                  <SettingsStepper
                    value={editorSettings.autoSaveDelayMs}
                    onChange={(autoSaveDelayMs) => writeEditorSettings({ autoSaveDelayMs })}
                    min={500}
                    max={10000}
                    step={500}
                    unit="ms"
                    ariaLabel={t('Auto save delay')}
                  />
                </SettingsRow>
              )}
              <SettingsRow data-settings-anchor="editor-word-wrap" label={t('Word wrap')}>
                <SettingsSwitch
                  aria-label={t('Word wrap')}
                  checked={editorSettings.wordWrap}
                  onChange={(event) => writeEditorSettings({ wordWrap: event.target.checked })}
                />
              </SettingsRow>
              <SettingsRow data-settings-anchor="editor-font-size" label={t('Font size')}>
                <SettingsStepper
                  editable
                  value={editorSettings.fontSize}
                  onChange={(fontSize) => writeEditorSettings({ fontSize })}
                  min={10}
                  max={24}
                  unit="px"
                  ariaLabel={t('Font size')}
                />
              </SettingsRow>
            </SettingsGroup>
            <SettingsGroup>
              <SettingsRow data-settings-anchor="diff-view" label={t('Diff view')}>
                <SettingsSegmented
                  value={diffSettings.view}
                  onChange={(view) => writeDiffSettings({ view })}
                  ariaLabel={t('Diff view')}
                  options={[
                    { value: 'unified', label: t('Unified') },
                    { value: 'split', label: t('Split') },
                  ]}
                />
              </SettingsRow>
              <SettingsRow
                data-settings-anchor="diff-ignore-whitespace"
                label={t('Ignore whitespace')}
              >
                <SettingsSwitch
                  aria-label={t('Ignore whitespace')}
                  checked={diffSettings.ignoreWhitespace}
                  onChange={(event) =>
                    writeDiffSettings({ ignoreWhitespace: event.target.checked })
                  }
                />
              </SettingsRow>
              <SettingsRow data-settings-anchor="changes-layout" label={t('Changes layout')}>
                <SettingsSegmented
                  value={diffSettings.changesLayout}
                  onChange={(changesLayout) => writeDiffSettings({ changesLayout })}
                  ariaLabel={t('Changes layout')}
                  options={[
                    { value: 'list', label: t('List') },
                    { value: 'tree', label: t('Tree') },
                  ]}
                />
              </SettingsRow>
              <SettingsRow data-settings-anchor="diff-expand-folders" label={t('Expand folders')}>
                <SettingsSwitch
                  aria-label={t('Expand folders')}
                  checked={diffSettings.foldersExpanded && diffSettings.changesLayout !== 'list'}
                  disabled={diffSettings.changesLayout === 'list'}
                  onChange={(event) => writeDiffSettings({ foldersExpanded: event.target.checked })}
                />
              </SettingsRow>
            </SettingsGroup>
          </SettingsPage>
        )}

        {loadedSection === 'providers' && (
          <SettingsPage
            wide
            title={t('Providers')}
            status={
              <div className="flex items-center gap-2 text-xs text-app-muted">
                {providersLoading ? (
                  <span role="status">{t('Loading…')}</span>
                ) : (
                  providerUpdatedAt !== null && (
                    <span>
                      {t('{minutes} min ago', {
                        minutes: Math.max(0, Math.floor((providerNow - providerUpdatedAt) / 60000)),
                      })}
                    </span>
                  )
                )}
                <Button
                  variant="ghost"
                  size="icon-compact"
                  aria-label={t('Refresh providers')}
                  disabled={settingsLoading || providersLoading || providerRefreshing}
                  onClick={() => void refreshProviders()}
                >
                  <RefreshCw className={providerRefreshing ? 'animate-spin' : ''} />
                </Button>
              </div>
            }
          >
            {providerError && (
              <p role="alert" className="text-xs text-app-muted">
                {providerError}
              </p>
            )}
            {!providersLoading &&
              !providerError &&
              (() => {
                const catalog = cliCatalog.filter(
                  (cli) =>
                    !providers.some((provider) => provider.id === cli.id) &&
                    !customClis.some((custom) => custom.id === cli.id),
                )
                const installedCatalog = catalog.filter((cli) => cli.installed)
                const available = [
                  ...(localProvider && !localProvider.available
                    ? [
                        {
                          id: 'local',
                          logo: 'ollama',
                          label: 'Ollama',
                          catalog: false,
                          url: 'https://ollama.com/download',
                        },
                      ]
                    : []),
                  ...providers
                    .filter(
                      (cli) => !cli.installed && !customClis.some((custom) => custom.id === cli.id),
                    )
                    .map((cli) => ({
                      id: cli.id,
                      logo: cli.id,
                      label: cli.label,
                      catalog: false,
                      url: PROVIDER_INSTALL_URLS[cli.id],
                    })),
                  ...catalog
                    .filter((cli) => !cli.installed)
                    .map((cli) => ({
                      id: cli.id,
                      logo: cli.id,
                      label: cli.label,
                      catalog: true,
                      url: cli.installUrl,
                    })),
                ]
                return (
                  <>
                    <SettingsGroup
                      title={
                        <span className="flex justify-between gap-4 pr-3">
                          <span>{`${t('Installed')} (${providers.filter((cli) => cli.installed).length + installedCatalog.length + (localProvider?.available ? 1 : 0)})`}</span>
                          <span>{t('In model picker')}</span>
                        </span>
                      }
                    >
                      {providers
                        .filter((cli) => cli.installed)
                        .map((cli) => (
                          <div
                            key={cli.id}
                            data-provider-id={cli.id}
                            data-provider-installed="true"
                          >
                            <SettingsRow
                              label={
                                <span className="flex items-center gap-2">
                                  <ProviderLogo id={cli.id} className="size-5" />
                                  {cli.label}
                                  <span className="font-mono text-xs font-normal text-app-muted">
                                    {cli.version}
                                  </span>
                                  {(cli.updateAvailable || cli.broken) && (
                                    <>
                                      {!cli.broken && (
                                        <span className="font-mono text-xs font-normal text-app-muted">
                                          → {cli.latestVersion}
                                        </span>
                                      )}
                                      <Button
                                        variant="secondary"
                                        size="sm"
                                        leadingIcon={
                                          updatingProvider === cli.id ? RefreshCw : undefined
                                        }
                                        className={
                                          updatingProvider === cli.id
                                            ? '[&_svg]:animate-spin'
                                            : undefined
                                        }
                                        disabled={updatingProvider !== null}
                                        onClick={() => void updateProviderCli(cli.id)}
                                      >
                                        {cli.broken ? t('Reinstall') : t('Update')}
                                      </Button>
                                    </>
                                  )}
                                </span>
                              }
                              description={
                                cli.broken ? (
                                  <span
                                    className="inline-flex items-center gap-1.5"
                                    data-provider-broken
                                  >
                                    <span
                                      aria-hidden
                                      className="size-1.5 rounded-full bg-app-error"
                                    />
                                    {t('Not installed correctly')}
                                  </span>
                                ) : (
                                  <span className="inline-flex items-center gap-1.5">
                                    <span
                                      aria-hidden
                                      className={`size-1.5 rounded-full ${cli.auth.status === 'ok' ? 'bg-emerald-500' : 'bg-app-muted'}`}
                                    />
                                    {cli.auth.status === 'missing'
                                      ? t('Signed out')
                                      : cli.auth.account
                                        ? cli.auth.account.replace(/^(.).*(@.*)$/, '$1•••$2')
                                        : cli.auth.status === 'ok'
                                          ? t('Signed in')
                                          : t('Session unknown')}
                                    {cli.auth.plan && ` · ${cli.auth.plan}`} ·{' '}
                                    {tn(cli.models.length, '{count} model', '{count} models')}
                                  </span>
                                )
                              }
                            >
                              <div className="flex items-center gap-4">
                                {/* biome-ignore lint/a11y/noLabelWithoutControl: el control es el input de SettingsSwitch */}
                                <label className="flex items-center">
                                  <SettingsSwitch
                                    aria-label={`${t('Show in picker')} ${cli.label}`}
                                    checked={!hiddenClis.includes(cli.id)}
                                    disabled={settingsLoading || visibilitySaving}
                                    onChange={() => void toggleProvider(cli.id)}
                                  />
                                </label>
                              </div>
                            </SettingsRow>
                            {providerUpdateErrors[cli.id] && (
                              <details role="alert" className="px-4 pb-3 text-xs text-app-muted">
                                <summary>{t('Update failed')}</summary>
                                <pre className="mt-2 whitespace-pre-wrap break-all">
                                  {providerUpdateErrors[cli.id]}
                                </pre>
                              </details>
                            )}
                            {cli.auth.status === 'missing' &&
                              (cli.id === 'claude' || cli.id === 'codex') && (
                                <div className="flex items-center gap-2 px-4 pb-3 text-xs text-app-muted">
                                  <code>
                                    {cli.id === 'claude' ? 'claude auth login' : 'codex login'}
                                  </code>
                                  <Button
                                    variant="ghost"
                                    size="icon-compact"
                                    aria-label={t('Copy command')}
                                    onClick={() =>
                                      void navigator.clipboard
                                        .writeText(
                                          cli.id === 'claude' ? 'claude auth login' : 'codex login',
                                        )
                                        .catch((error: unknown) =>
                                          showToast(
                                            error instanceof Error
                                              ? error.message
                                              : t('Could not copy command'),
                                            'error',
                                          ),
                                        )
                                    }
                                  >
                                    <Copy />
                                  </Button>
                                </div>
                              )}
                          </div>
                        ))}
                      {localProvider?.available && (
                        <div data-provider-id="local" data-provider-installed="true">
                          <SettingsRow
                            label={
                              <span className="flex items-center gap-2">
                                <ProviderLogo id="ollama" className="size-5" />
                                {'Ollama'}
                              </span>
                            }
                            description={
                              <span className="inline-flex items-center gap-1.5">
                                <span
                                  aria-hidden
                                  className="size-1.5 rounded-full bg-emerald-500"
                                />
                                {tn(
                                  localProvider.models.length,
                                  'Local · {count} model',
                                  'Local · {count} models',
                                )}
                              </span>
                            }
                          />
                        </div>
                      )}
                      {installedCatalog.map((cli) => (
                        <div key={cli.id} data-cli-catalog-id={cli.id} data-cli-catalog-installed>
                          <SettingsRow
                            label={
                              <span className="flex items-center gap-2">
                                <ProviderLogo id={cli.id} className="size-5" />
                                {cli.label}
                              </span>
                            }
                            description={<span className="font-mono">{cli.command}</span>}
                          />
                        </div>
                      ))}
                    </SettingsGroup>
                    <details
                      data-providers-available
                      className="flex flex-col [&[open]>summary>svg]:rotate-90"
                    >
                      <summary className="flex cursor-pointer list-none items-center gap-1 px-1 text-xs font-medium text-app-muted [&::-webkit-details-marker]:hidden">
                        <ChevronRight className="size-3.5 transition-transform details-open:rotate-90" />
                        {`${t('Available')} (${available.length})`}
                      </summary>
                      <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                        {available.map((cli) => (
                          <div
                            key={cli.id}
                            {...(cli.catalog
                              ? {
                                  'data-cli-catalog-id': cli.id,
                                  'data-cli-catalog-installed': false,
                                }
                              : { 'data-provider-id': cli.id, 'data-provider-installed': false })}
                            className="flex h-11 items-center gap-2 rounded-card border border-app bg-app-card px-3"
                          >
                            <ProviderLogo id={cli.logo} className="size-5 shrink-0" />
                            <span className="min-w-0 flex-1 truncate text-[13px] text-app">
                              {cli.label}
                            </span>
                            <a
                              className="shrink-0 text-xs text-app-muted underline hover:text-app"
                              href={cli.url}
                              target="_blank"
                              rel="noreferrer"
                            >
                              {t('How to install')}
                            </a>
                          </div>
                        ))}
                      </div>
                    </details>
                  </>
                )
              })()}
            <SettingsGroup title={t('Custom CLIs')}>
              <div data-settings-anchor="executor-clis">
                {customClis.map((cli, index) => (
                  <React.Fragment key={index}>
                    <SettingsRow
                      label={cli.label || t('New CLI')}
                      description={<span className="font-mono">{cli.command}</span>}
                    >
                      <span className="text-xs text-app-muted">
                        {cli.installed ? t('● Installed') : t('○ Not installed')}
                      </span>
                      <Button
                        variant="ghost"
                        size="icon-compact"
                        aria-label={`${t('Edit')} ${cli.label}`}
                        disabled={settingsLoading || !baseline}
                        onClick={() => setEditingCli(editingCli === index ? null : index)}
                      >
                        <Pencil />
                      </Button>
                      <button
                        type="button"
                        aria-label={`${t('Remove')} ${cli.label}`}
                        disabled={settingsLoading || !baseline}
                        className="p-1.5 text-app-muted hover:text-app"
                        onClick={() => {
                          setCustomClis((items) => items.filter((_, i) => i !== index))
                          setEditingCli(null)
                          setCliError(null)
                        }}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </SettingsRow>
                    {editingCli === index && (
                      <div className="flex flex-col gap-3 p-4" data-cli-form>
                        {(
                          [
                            ['label', t('Name')],
                            ['id', 'ID'],
                            ['command', t('Command')],
                            ['argsText', t('Arguments')],
                            ['modelArgsText', t('Model args')],
                            ['modelsText', t('Models')],
                          ] as const
                        ).map(([field, label]) => (
                          <label
                            key={field}
                            htmlFor={`custom-cli-${index}-${field}`}
                            className="flex flex-col gap-2 text-xs text-app-muted"
                          >
                            {label}
                            {field === 'argsText' || field === 'modelArgsText' ? (
                              <textarea
                                id={`custom-cli-${index}-${field}`}
                                aria-label={label}
                                value={cli[field]}
                                rows={4}
                                className="w-full px-2.5 py-1.5 rounded-control bg-app-bg border border-app text-xs text-app"
                                onChange={(event) =>
                                  updateCli(index, { [field]: event.target.value })
                                }
                              />
                            ) : (
                              <input
                                id={`custom-cli-${index}-${field}`}
                                aria-label={label}
                                value={cli[field]}
                                disabled={
                                  field === 'id' &&
                                  baseline?.customClis.some((saved) => saved.id === cli.id)
                                }
                                className="w-full px-2.5 py-1.5 rounded-control bg-app-bg border border-app text-xs text-app"
                                onChange={(event) => {
                                  const value = event.target.value
                                  updateCli(index, {
                                    [field]: value,
                                    ...(field === 'label' &&
                                    !baseline?.customClis.some((saved) => saved.id === cli.id)
                                      ? {
                                          id: value
                                            .normalize('NFD')
                                            .replace(/[\u0300-\u036f]/g, '')
                                            .toLowerCase()
                                            .replace(/[^a-z0-9]+/g, '-')
                                            .replace(/^-|-$/g, ''),
                                        }
                                      : {}),
                                  })
                                }}
                              />
                            )}
                            {(field === 'label' || field === 'id' || field === 'command') &&
                              // An untouched draft has nothing to lose yet.
                              (cli.label || cli.id || cli.command) &&
                              cliProblems(cli, index)[field] && (
                                <span role="alert" className="text-app-warning">
                                  {cliProblems(cli, index)[field]}
                                </span>
                              )}
                            {field === 'argsText' && (
                              <span>
                                {t(
                                  'Use {prompt} where the task goes; without {prompt} it is sent via stdin.',
                                  { prompt: '{prompt}' },
                                )}
                              </span>
                            )}
                            {field === 'modelArgsText' && (
                              <span>{t('Optional, one per line.')}</span>
                            )}
                            {field === 'modelsText' && (
                              <span>{t('Optional, comma-separated.')}</span>
                            )}
                          </label>
                        ))}
                      </div>
                    )}
                  </React.Fragment>
                ))}
                {cliError && (
                  <p role="alert" className="px-4 py-2 text-xs text-app-muted">
                    {cliError}
                  </p>
                )}
                <div className="flex h-[52px] items-center px-4">
                  <Button
                    variant="ghost"
                    leadingIcon={Plus}
                    disabled={settingsLoading || !baseline}
                    onClick={() => {
                      setEditingCli(customClis.length)
                      setCustomClis((items) => [
                        ...items,
                        cliDraft({ id: '', label: '', command: '', args: [], installed: false }),
                      ])
                      setCliError(null)
                    }}
                  >
                    {t('Add CLI')}
                  </Button>
                </div>
              </div>
            </SettingsGroup>
          </SettingsPage>
        )}

        {/* SECTION: HEALTH */}
        {loadedSection === 'health' &&
          (() => {
            const checks = health?.system.items ?? []
            const failed = checks.filter((item) => !item.ok)
            const blocked = health?.blockedTasks.length ?? 0
            const pending = health?.pendingApproval ?? { draftSpecs: 0, unverifiedInstincts: 0 }
            const pendingText = pendingReviewText(pending)
            const cost = health?.costLast7d ?? 0
            const learnings = health?.recentLearnings.length ?? 0
            const openTab = (tab: ProjectSubTab) => {
              if (configProjectId) handleNavToProject(configProjectId)
              setActiveProjectTab(tab)
            }
            const value = (text: string, attention = false) => (
              <span
                className={`text-xs tabular-nums ${attention ? 'text-app-warning' : 'text-app-muted'}`}
              >
                {text}
              </span>
            )
            const view = (label: string, onClick: () => void) => (
              <Button variant="secondary" size="compact" onClick={onClick}>
                {label}
              </Button>
            )
            const rows = [
              {
                attention: Boolean(health && !health.system.ready),
                node: (
                  <SettingsRow
                    key="system"
                    data-settings-anchor="health"
                    label={
                      <span className="flex items-center gap-2">
                        {health ? (
                          <CheckCircle2
                            className={`h-4 w-4 ${health.system.ready ? 'text-app-success' : 'text-app-warning'}`}
                          />
                        ) : (
                          <span
                            className="h-4 w-4 animate-spin rounded-full border border-app-muted border-t-app-accent"
                            aria-hidden="true"
                          />
                        )}
                        {health ? (
                          <SettingsTooltipLabel
                            content={setup?.cwd || health.system.cwd}
                            label={t('{passed} of {count} checks passed', {
                              passed: checks.length - failed.length,
                              count: checks.length,
                            })}
                          />
                        ) : (
                          <span>{settingsError || t('Checking prerequisites…')}</span>
                        )}
                      </span>
                    }
                    description={
                      failed.length
                        ? failed
                            .map((item) => `${serverText(item.label)}: ${serverText(item.hint)}`)
                            .join(' ')
                        : undefined
                    }
                  />
                ),
              },
              {
                attention: Boolean(health && !health.browser.available),
                node: (
                  <SettingsRow key="browser" label={t('Browser')}>
                    <div className="flex items-center gap-3">
                      {value(
                        !health
                          ? t('Checking…')
                          : health.browser.available
                            ? ({ chrome: 'Chrome', msedge: 'Edge', chromium: 'Chromium' } as const)[
                                health.browser.channel ?? 'chromium'
                              ]
                            : health.browser.install.state === 'running'
                              ? t('Installing…')
                              : health.browser.install.state === 'failed'
                                ? (health.browser.install.message ?? t('Missing'))
                                : t('Missing'),
                        Boolean(health && !health.browser.available),
                      )}
                      {health && !health.browser.available && (
                        <Button
                          variant="secondary"
                          size="compact"
                          disabled={health.browser.install.state === 'running'}
                          onClick={() => void installBrowserFromHealth()}
                        >
                          {t('Install')}
                        </Button>
                      )}
                    </div>
                  </SettingsRow>
                ),
              },
              {
                attention: blocked > 0,
                node: (
                  <SettingsRow key="blocked" label={t('Blocked tasks')}>
                    <div className="flex items-center gap-3">
                      {value(
                        health
                          ? [
                              health.blockedTasks.filter((task) => task.status === 'paused').length
                                ? t('{count} paused', {
                                    count: health.blockedTasks.filter(
                                      (task) => task.status === 'paused',
                                    ).length,
                                  })
                                : '',
                              health.blockedTasks.filter((task) => task.status.startsWith('failed'))
                                .length
                                ? t('{count} failed', {
                                    count: health.blockedTasks.filter((task) =>
                                      task.status.startsWith('failed'),
                                    ).length,
                                  })
                                : '',
                            ]
                              .filter(Boolean)
                              .join(', ') || '0'
                          : '…',
                        blocked > 0,
                      )}
                      {blocked > 0 &&
                        view(t('View tasks'), () =>
                          onViewTasks(configProjectId || activeProjectId),
                        )}
                    </div>
                  </SettingsRow>
                ),
              },
              {
                attention: Boolean(pendingText),
                node: (
                  <SettingsRow key="pending" label={t('Pending review')}>
                    <div className="flex items-center gap-3">
                      {value(health ? pendingText || t('None') : '…', Boolean(pendingText))}
                      {pendingText && view(t('Review'), () => openTab('instincts'))}
                    </div>
                  </SettingsRow>
                ),
              },
              {
                attention: false,
                node: (
                  <SettingsRow key="cost" label={t('Last 7 days cost')}>
                    <div className="flex items-center gap-3">
                      {health?.costLast7dPartial ? (
                        <Tooltip content={t('Some runs have no known price')}>
                          <button type="button" className="cursor-help">
                            {value(
                              cost > 0
                                ? t('At least {cost}', { cost: `$${cost.toFixed(2)}` })
                                : '—',
                            )}
                          </button>
                        </Tooltip>
                      ) : (
                        value(
                          !health ? '…' : health.costLast7d === null ? '—' : `$${cost.toFixed(2)}`,
                        )
                      )}
                      {(cost > 0 || health?.costLast7dPartial) &&
                        view(t('All usage'), () => setActiveSection('usage'))}
                    </div>
                  </SettingsRow>
                ),
              },
              {
                attention: false,
                node: (
                  <SettingsRow key="learnings" label={t('Recent learnings')}>
                    <div className="flex items-center gap-3">
                      {value(health ? String(learnings) : '…')}
                      {learnings > 0 && view(t('View lessons'), () => openTab('instincts'))}
                    </div>
                  </SettingsRow>
                ),
              },
            ].sort((a, b) => Number(b.attention) - Number(a.attention))
            return (
              <SettingsPage title={t('Health')}>
                <SettingsGroup>{rows.map((row) => row.node)}</SettingsGroup>
              </SettingsPage>
            )
          })()}

        {/* SECTION: API & MODELS */}
        {loadedSection === 'api_models' && (
          <SettingsPage title={t('API keys')}>
            <SettingsGroup>
              {(['openrouter', 'anthropic', 'openai'] as const).map((provider) => {
                const key = apiKeys[provider]
                const editing = editingKeyProvider === provider
                const label = {
                  openrouter: 'OpenRouter API',
                  anthropic: 'Anthropic API',
                  openai: 'OpenAI API',
                }[provider]
                return (
                  <div
                    key={provider}
                    data-api-key-row={provider}
                    data-settings-anchor={`api-${provider}`}
                    className="space-y-2 px-4 py-3"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <ProviderLogo id={provider} className="h-4 w-4" />
                        <span className="text-[13px] font-medium text-app">{label}</span>
                        <span
                          className={`min-w-10 text-[10px] ${key.set ? 'text-app-success' : 'text-app-muted'}`}
                        >
                          {key.set ? t('Set') : t('Not set')}
                        </span>
                      </div>
                      <AnimatePresence initial={false} mode="wait">
                        <motion.div
                          key={editing ? 'form' : 'button'}
                          initial={reduceActivityMotion ? false : { height: 0, opacity: 0 }}
                          animate={{ height: 'auto', opacity: 1 }}
                          exit={reduceActivityMotion ? undefined : { height: 0, opacity: 0 }}
                          transition={reduceActivityMotion ? { duration: 0 } : spring.moderate}
                          className="overflow-hidden"
                        >
                          {editing ? (
                            // biome-ignore lint/a11y/noNoninteractiveElementInteractions: Captura Escape de los controles para cancelar la edición; el formulario no es una acción por clic.
                            <form
                              data-api-key-form
                              className="flex flex-wrap items-center gap-2"
                              onSubmit={(event) => {
                                event.preventDefault()
                                void handleSaveKey(provider)
                              }}
                              onKeyDown={(event) => {
                                if (event.key === 'Escape') {
                                  event.preventDefault()
                                  cancelKeyEdit(provider)
                                }
                              }}
                            >
                              <input
                                ref={focusKeyInput}
                                onBlur={(event) => {
                                  if (
                                    !(event.relatedTarget instanceof HTMLElement) ||
                                    !event.relatedTarget.closest('[data-cancel-key]')
                                  )
                                    void handleSaveKey(provider)
                                }}
                                type="password"
                                aria-label={t('{label} key', { label })}
                                autoComplete="off"
                                placeholder={t('Paste secret key...')}
                                value={key.newKey}
                                onChange={(event) =>
                                  setApiKeys((current) => ({
                                    ...current,
                                    [provider]: {
                                      ...current[provider],
                                      newKey: event.target.value,
                                    },
                                  }))
                                }
                                className="min-w-0 flex-1 rounded-control border border-[color:color-mix(in_srgb,var(--app-border)_50%,transparent)] bg-app-bg px-2.5 py-1 font-mono text-xs text-app"
                              />
                              <Button
                                type="button"
                                variant="ghost"
                                size="compact"
                                data-cancel-key
                                onClick={() => cancelKeyEdit(provider)}
                              >
                                {t('Cancel')}
                              </Button>
                            </form>
                          ) : key.env ? (
                            <span className="text-xs text-app-muted">{t('From environment')}</span>
                          ) : (
                            <Button
                              type="button"
                              variant="secondary"
                              size="compact"
                              onClick={() => {
                                if (editingKeyProvider) cancelKeyEdit(editingKeyProvider)
                                setEditingKeyProvider(provider)
                              }}
                            >
                              {key.set ? t('Replace key') : t('Add key')}
                            </Button>
                          )}
                        </motion.div>
                      </AnimatePresence>
                    </div>
                    {key.masked && (
                      <motion.span
                        key={key.masked}
                        data-api-key-masked
                        initial={reduceActivityMotion ? false : { opacity: 0, x: -8 }}
                        animate={{ opacity: 1, x: 0 }}
                        transition={reduceActivityMotion ? { duration: 0 } : spring.moderate}
                        className="block font-mono text-xs text-app-muted"
                      >
                        {key.masked}
                      </motion.span>
                    )}
                  </div>
                )
              })}
              <SettingsRow
                data-settings-anchor="api-ollama"
                label={
                  <span className="flex items-center gap-2">
                    <ProviderLogo id="ollama" className="h-4 w-4" />
                    <span>{t('Ollama Local')}</span>
                    <span
                      className={`text-[10px] ${localProvider?.available ? 'text-app-success' : 'text-app-muted'}`}
                    >
                      {localProvider?.available ? t('Available') : t('Not responding')}
                    </span>
                  </span>
                }
                description={
                  localProvider?.models.length
                    ? tn(
                        localProvider.models.length,
                        '{count} local model detected.',
                        '{count} local models detected.',
                      )
                    : undefined
                }
              >
                <div data-settings-anchor="api-ollama-url">
                  <label htmlFor="ollama-url" className="sr-only">
                    {t('Ollama URL')}
                  </label>
                  <input
                    id="ollama-url"
                    type="url"
                    onBlur={() => {
                      if (ollamaHost !== apiKeys.ollama.masked) void handleSaveOllama()
                    }}
                    value={ollamaHost}
                    placeholder={'http://localhost:11434'}
                    onChange={(e) => setOllamaHost(e.target.value)}
                    className="h-7 w-64 rounded-control border border-app bg-app-elevated px-2.5 font-mono text-xs text-app"
                  />
                </div>
              </SettingsRow>
            </SettingsGroup>
          </SettingsPage>
        )}

        {/* SECTION: MODEL ROUTING */}
        {loadedSection === 'model_routing' && (
          <SettingsPage
            wide
            status={<span className="text-xs text-app-muted">{browserProject?.name}</span>}
            title={
              <Tooltip content={config?.source ? 'orchestos.config.yaml' : t('Defaults')}>
                <button type="button" className="cursor-help">
                  {t('Model routing')}
                </button>
              </Tooltip>
            }
          >
            {routingCollapsed && (
              <div
                data-settings-anchor="routing-default"
                className="flex items-center justify-between gap-3 rounded-card border border-app bg-app-card p-3.5 text-xs"
              >
                <span className="text-[13px] font-medium text-app">
                  {t('All roles: chat agent')}
                </span>
                <Button variant="secondary" size="sm" onClick={() => setRoutingCustomize(true)}>
                  {t('Customize')}
                </Button>
              </div>
            )}
            {!routingCollapsed && (
              <>
                {(() => {
                  const suggested = suggestUnassignedRoles(
                    routingRoles,
                    routingCatalog,
                    suggestedCli,
                    hiddenClis,
                  )
                  if (suggested === routingRoles) return null
                  const empty = Object.keys(suggested).filter(
                    (key) => suggested[key] && !routingRoles[key],
                  ).length
                  return (
                    <Button
                      variant="secondary"
                      size="compact"
                      className="self-start"
                      onClick={() =>
                        setRoutingRoles((current) =>
                          suggestUnassignedRoles(current, routingCatalog, suggestedCli, hiddenClis),
                        )
                      }
                    >
                      {tn(
                        empty,
                        'Assign {agent} to {count} empty role',
                        'Assign {agent} to {count} empty roles',
                        { agent: routingAgentName(suggestedCli ?? '') },
                      )}
                    </Button>
                  )
                })()}
                <div className="rounded-card border border-app bg-app-card text-xs [&>*+*]:border-t [&>*+*]:[border-top-color:color-mix(in_srgb,var(--app-border)_50%,transparent)]">
                  <div
                    aria-hidden
                    className="grid grid-cols-[minmax(140px,1.2fr)_minmax(0,1fr)_minmax(0,1.5fr)_minmax(0,1fr)_40px] items-center gap-2 px-3 py-2 text-app-muted"
                  >
                    <span>{t('Role')}</span>
                    <span className="px-2">{t('Agent')}</span>
                    <span className="px-2">{t('Model')}</span>
                    <span className="px-2">{t('Effort')}</span>
                    <span>{t('Color')}</span>
                  </div>
                  {(
                    [
                      ['orchestrator', t('Orchestrator'), t('Chat, drafts and task splitting')],
                      ['executor', t('Executor · Mechanical'), t('Specified tasks')],
                      ['executor_judgment', t('Executor · Judgment'), t('Design and debugging')],
                      ['reviewer', t('Reviewer'), t('QA (read-only)')],
                      ['auxiliary', t('Auxiliary'), t('Diagnose, patterns and skills (read-only)')],
                    ] as const
                  ).map(([key, label, desc]) => {
                    const assignment = routingRoles[key] ?? null
                    const agent = routingCatalog.find((entry) => entry.id === assignment?.agent)
                    const missingModel = missingRoleModels(routingRoles, routingCatalog).includes(
                      key,
                    )
                    const replacement = assignment
                      ? suggestReplacement(assignment.model, agent?.models ?? [])
                      : null
                    const provider = providers.find((entry) => entry.id === assignment?.agent)
                    const selectedModels = agent?.models ?? []
                    const matchingModels = selectedModels.filter((model) =>
                      `${model.name} ${model.vendor ?? ''} ${model.id}`
                        .toLowerCase()
                        .includes(comboboxSearch.toLowerCase()),
                    )
                    const selectedModel = selectedModels.find(
                      (model) => model.id === assignment?.model,
                    )
                    const modelEfforts = selectedModel?.efforts?.length
                      ? selectedModel.efforts
                      : agent?.id === 'api'
                        ? agent.efforts
                        : []
                    const selectedName = assignment?.model
                      ? (selectedModels.find((model) => model.id === assignment.model)?.name ??
                        assignment.model)
                      : assignment?.agent && assignment.agent !== 'api'
                        ? t('{agent} default', { agent: routingAgentName(assignment.agent) })
                        : undefined
                    return (
                      <div
                        key={key}
                        data-role-card
                        data-settings-anchor={`routing-${key}`}
                        className="relative grid min-h-11 grid-cols-[minmax(140px,1.2fr)_minmax(0,1fr)_minmax(0,1.5fr)_minmax(0,1fr)_40px] items-center gap-2 px-3 py-1.5"
                      >
                        <span className="justify-self-start text-left text-[13px] font-medium text-app">
                          <SettingsTooltipLabel content={desc} label={label} />
                        </span>
                        <div className="relative">
                          <button
                            type="button"
                            aria-label={t('{label} agent', { label })}
                            aria-expanded={activeComboboxRole === `${key}-agent`}
                            onClick={() =>
                              setActiveComboboxRole(
                                activeComboboxRole === `${key}-agent` ? null : `${key}-agent`,
                              )
                            }
                            className="w-full flex items-center justify-between gap-1 px-2 py-1 rounded-control border border-transparent hover:border-app focus-visible:border-app aria-expanded:border-app text-xs text-app text-left disabled:opacity-50"
                          >
                            <span>
                              {assignment?.agent
                                ? routingAgentName(assignment.agent)
                                : t('Unassigned')}
                            </span>
                            <ChevronDown className="w-3.5 h-3.5 text-app-muted" />
                          </button>
                          {activeComboboxRole === `${key}-agent` && (
                            <div className="absolute left-0 top-full mt-1 w-full rounded-card bg-app-surface border border-app shadow-2xl z-40 max-h-56 overflow-y-auto">
                              <button
                                type="button"
                                onClick={() => {
                                  setRoutingRoles((current) => ({ ...current, [key]: null }))
                                  setActiveComboboxRole(null)
                                }}
                                className="block w-full text-left px-2.5 py-1.5 text-app"
                              >
                                {t('Unassigned')}
                              </button>
                              {routingCatalog
                                .filter((entry) =>
                                  routingAgentAllowed(key, entry, hiddenClis, assignment?.agent),
                                )
                                .map((entry) => (
                                  <button
                                    key={entry.id}
                                    type="button"
                                    disabled={!routingAgentEnabled(entry)}
                                    onClick={() => {
                                      setRoutingRoles((current) => ({
                                        ...current,
                                        [key]: {
                                          ...routingAssignment(entry),
                                          ...(current[key]?.color
                                            ? { color: current[key]?.color }
                                            : {}),
                                        },
                                      }))
                                      setActiveComboboxRole(null)
                                    }}
                                    className="block w-full text-left px-2.5 py-1.5 text-app hover:bg-app-elevated disabled:opacity-50"
                                  >
                                    {entry.label ?? entry.id}
                                  </button>
                                ))}
                            </div>
                          )}
                        </div>
                        <div className="relative">
                          <button
                            type="button"
                            aria-label={t('{label} model', { label })}
                            disabled={!agent}
                            onClick={() => {
                              setActiveComboboxRole(activeComboboxRole === key ? null : key)
                              setComboboxSearch('')
                            }}
                            className="w-full flex items-center justify-between gap-1 px-2 py-1 rounded-control border border-transparent hover:border-app focus-visible:border-app aria-expanded:border-app text-xs text-app text-left disabled:opacity-50"
                          >
                            <span className="truncate">{selectedName || t('Select model')}</span>
                            <ChevronDown className="w-3.5 h-3.5 text-app-muted" />
                          </button>
                          {activeComboboxRole === key && (
                            // biome-ignore lint/a11y/noNoninteractiveElementInteractions: Captura navegación y Escape de los controles del selector; dialog nativo cambiaría su comportamiento.
                            <div
                              role="dialog"
                              aria-label={t('{label} model selector', { label })}
                              className="absolute left-0 top-full mt-1 w-full min-w-64 rounded-card bg-app-surface border border-app shadow-2xl p-2 z-40 max-h-[55vh] overflow-y-auto"
                              onKeyDown={(event) => {
                                if (event.key === 'Escape') setActiveComboboxRole(null)
                                if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                                  event.preventDefault()
                                  setActiveModelIndex((index) =>
                                    matchingModels.length
                                      ? (index +
                                          (event.key === 'ArrowDown' ? 1 : -1) +
                                          matchingModels.length) %
                                        matchingModels.length
                                      : 0,
                                  )
                                }
                                if (event.key === 'Enter' && matchingModels[activeModelIndex]) {
                                  const model = matchingModels[activeModelIndex]
                                  setRoutingRoles((current) => ({
                                    ...current,
                                    [key]: assignment
                                      ? { ...assignment, model: model.id, effort: undefined }
                                      : null,
                                  }))
                                  setActiveComboboxRole(null)
                                }
                              }}
                            >
                              <input
                                ref={comboboxSearchRef}
                                value={comboboxSearch}
                                onChange={(event) => setComboboxSearch(event.target.value)}
                                placeholder={t('Filter models...')}
                                className="w-full px-2 py-1 bg-app-bg border border-app rounded-control text-xs text-app"
                              />
                              {assignment?.model &&
                                !selectedModels.some((model) => model.id === assignment.model) && (
                                  <button
                                    type="button"
                                    className="block w-full text-left p-1.5 text-app"
                                    onClick={() => setActiveComboboxRole(null)}
                                  >
                                    {assignment.model}
                                  </button>
                                )}
                              {matchingModels.length === 0 && (
                                <div className="px-2 py-2 text-app-muted">
                                  {t('No models match')}
                                </div>
                              )}
                              {matchingModels.map((model) =>
                                model.id ? (
                                  <Tooltip content={model.id} key={model.id}>
                                    <button
                                      type="button"
                                      className="block w-full text-left p-1.5 hover:bg-app-elevated text-app"
                                      onClick={() => {
                                        setRoutingRoles((current) => ({
                                          ...current,
                                          [key]: assignment
                                            ? { ...assignment, model: model.id, effort: undefined }
                                            : null,
                                        }))
                                        setActiveComboboxRole(null)
                                      }}
                                    >
                                      <span className="flex items-center justify-between gap-2">
                                        <span className="truncate">{model.name}</span>
                                        {model.vendor && (
                                          <span className="text-app-muted text-[10px]">
                                            {model.vendor}
                                          </span>
                                        )}
                                      </span>
                                    </button>
                                  </Tooltip>
                                ) : (
                                  <button
                                    key={model.id}
                                    type="button"
                                    className="block w-full text-left p-1.5 hover:bg-app-elevated text-app"
                                    onClick={() => {
                                      setRoutingRoles((current) => ({
                                        ...current,
                                        [key]: assignment
                                          ? { ...assignment, model: model.id, effort: undefined }
                                          : null,
                                      }))
                                      setActiveComboboxRole(null)
                                    }}
                                  >
                                    <span className="flex items-center justify-between gap-2">
                                      <span className="truncate">{model.name}</span>
                                      {model.vendor && (
                                        <span className="text-app-muted text-[10px]">
                                          {model.vendor}
                                        </span>
                                      )}
                                    </span>
                                  </button>
                                ),
                              )}
                            </div>
                          )}
                        </div>
                        {modelEfforts.length ? (
                          <div className="relative">
                            <button
                              type="button"
                              aria-label={t('{label} effort', { label })}
                              aria-expanded={activeComboboxRole === `${key}-effort`}
                              onClick={() =>
                                setActiveComboboxRole(
                                  activeComboboxRole === `${key}-effort` ? null : `${key}-effort`,
                                )
                              }
                              className="w-full flex items-center justify-between gap-1 px-2 py-1 rounded-control border border-transparent hover:border-app focus-visible:border-app aria-expanded:border-app text-xs text-app text-left disabled:opacity-50"
                            >
                              <span>{assignment?.effort ?? t('Default effort')}</span>
                              <ChevronDown className="w-3.5 h-3.5 text-app-muted" />
                            </button>
                            {activeComboboxRole === `${key}-effort` && (
                              <div className="absolute left-0 top-full mt-1 w-full rounded-card bg-app-surface border border-app shadow-2xl z-40">
                                {['', ...modelEfforts].map((effort) => (
                                  <button
                                    key={effort || 'default'}
                                    type="button"
                                    onClick={() => {
                                      setRoutingRoles((current) => ({
                                        ...current,
                                        [key]: assignment
                                          ? { ...assignment, effort: effort || undefined }
                                          : null,
                                      }))
                                      setActiveComboboxRole(null)
                                    }}
                                    className="block w-full text-left px-2.5 py-1.5 text-app hover:bg-app-elevated"
                                  >
                                    {effort || t('Default effort')}
                                  </button>
                                ))}
                              </div>
                            )}
                          </div>
                        ) : (
                          <span className="px-2 text-app-muted">—</span>
                        )}
                        <RoleColorPicker
                          label={label}
                          value={roleColor(key, routingRoles)}
                          disabled={!assignment}
                          onChange={(color) =>
                            setRoutingRoles((current) => ({
                              ...current,
                              [key]: assignment ? { ...assignment, color } : null,
                            }))
                          }
                        />
                        {missingModel && assignment && (
                          <div className="col-span-full flex items-center gap-2 text-app-muted">
                            <span>
                              {t('Not in the catalog of')} {routingAgentName(assignment.agent)}
                              {provider?.version ? ` ${provider.version}` : ''}
                            </span>
                            {replacement && (
                              <Button
                                variant="secondary"
                                size="sm"
                                onClick={() =>
                                  setRoutingRoles((current) => ({
                                    ...current,
                                    [key]: { ...assignment, model: replacement },
                                  }))
                                }
                              >
                                {t('Use {name}', { name: replacement })}
                              </Button>
                            )}
                          </div>
                        )}
                        {agent?.error && (
                          <div className="col-span-full text-app-muted">{agent.error}</div>
                        )}
                        {key === 'reviewer' &&
                          (
                            config as (ConfigResponse & { roleWarnings?: string[] }) | null
                          )?.roleWarnings?.includes('reviewer-same-as-executor') && (
                            <div className="col-span-full text-app-muted">
                              {t('Same agent and model as Executor: errors may correlate.')}
                            </div>
                          )}
                      </div>
                    )
                  })}
                </div>
              </>
            )}
            <div
              data-settings-anchor="routing-rules"
              className="overflow-hidden rounded-card border border-app bg-app-card text-xs"
            >
              <button
                type="button"
                onClick={() => setIsTaskModelTableOpen(!isTaskModelTableOpen)}
                className="flex h-[52px] w-full items-center justify-between px-4 py-2 text-left text-[13px] font-medium text-app hover:bg-app-elevated/40"
              >
                <span>{t('Task rules ({count})', { count: taskAgentRules.length })}</span>
                <ChevronDown
                  className={`w-4 h-4 text-app-muted transition-transform ${isTaskModelTableOpen ? 'rotate-180' : ''}`}
                />
              </button>
              {isTaskModelTableOpen && (
                <div className="space-y-2 border-t border-[color:color-mix(in_srgb,var(--app-border)_50%,transparent)] p-3">
                  <p className="text-app-muted">
                    {t(
                      'File matches beat skill matches, then the first rule wins. Applies to new tasks.',
                    )}
                  </p>
                  {taskAgentRules.map((rule, index) => (
                    <div
                      key={rule.localId}
                      data-routing-rule
                      data-draft={!validRule(rule) || undefined}
                      className={`grid grid-cols-1 sm:grid-cols-5 gap-2 items-center ${!validRule(rule) ? 'rounded-control border border-dashed border-app p-2' : ''}`}
                    >
                      {!validRule(rule) && (
                        <span className="text-xs text-app-muted sm:col-span-5">{t('Draft')}</span>
                      )}
                      <input
                        aria-label={t('output globs')}
                        placeholder={t('output globs')}
                        value={rule.match.output?.join(', ') ?? ''}
                        onChange={(event) =>
                          setTaskAgentRules((items) =>
                            items.map((item, i) =>
                              i === index
                                ? {
                                    ...item,
                                    match: {
                                      ...item.match,
                                      output: event.target.value
                                        .split(',')
                                        .map((v) => v.trim())
                                        .filter(Boolean),
                                    },
                                  }
                                : item,
                            ),
                          )
                        }
                        className="px-2 py-1.5 rounded-control bg-app-bg border border-app text-app"
                      />
                      <input
                        aria-label={t('skill')}
                        placeholder={t('skill')}
                        value={rule.match.skill ?? ''}
                        onChange={(event) =>
                          setTaskAgentRules((items) =>
                            items.map((item, i) =>
                              i === index
                                ? {
                                    ...item,
                                    match: {
                                      ...item.match,
                                      skill: event.target.value || undefined,
                                    },
                                  }
                                : item,
                            ),
                          )
                        }
                        className="px-2 py-1.5 rounded-control bg-app-bg border border-app text-app"
                      />
                      <div className="relative">
                        <button
                          type="button"
                          aria-label={t('rule agent')}
                          aria-expanded={activeComboboxRole === `rule-agent-${index}`}
                          onClick={() =>
                            setActiveComboboxRole(
                              activeComboboxRole === `rule-agent-${index}`
                                ? null
                                : `rule-agent-${index}`,
                            )
                          }
                          className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-control bg-app-bg border border-app text-xs text-app text-left"
                        >
                          <span>
                            {AGENTS_LIST.find((entry) => entry.id.toLowerCase() === rule.agent)
                              ?.name ?? rule.agent}
                          </span>
                          <ChevronDown className="w-3.5 h-3.5 text-app-muted" />
                        </button>
                        {activeComboboxRole === `rule-agent-${index}` && (
                          <div className="absolute left-0 top-full mt-1 w-full rounded-card bg-app-surface border border-app shadow-2xl z-40 max-h-56 overflow-y-auto">
                            {[
                              'local',
                              ...routingCatalog
                                .filter(
                                  (entry) =>
                                    entry.installed &&
                                    (entry.id === rule.agent || !hiddenClis.includes(entry.id)),
                                )
                                .map((entry) => entry.id),
                            ].map((agentId) => {
                              const catalogAgent = routingCatalog.find(
                                (entry) => entry.id === agentId,
                              )
                              return (
                                <button
                                  key={agentId}
                                  type="button"
                                  disabled={!!catalogAgent && !catalogAgent.installed}
                                  onClick={() => {
                                    setTaskAgentRules((items) =>
                                      items.map((item, i) =>
                                        i === index
                                          ? {
                                              ...item,
                                              agent: agentId,
                                              model: undefined,
                                              cli_effort: undefined,
                                            }
                                          : item,
                                      ),
                                    )
                                    setActiveComboboxRole(null)
                                  }}
                                  className="block w-full text-left px-2.5 py-1.5 text-app hover:bg-app-elevated disabled:opacity-50"
                                >
                                  {AGENTS_LIST.find((entry) => entry.id.toLowerCase() === agentId)
                                    ?.name ?? agentId}
                                </button>
                              )
                            })}
                          </div>
                        )}
                      </div>
                      <div className="relative min-w-0">
                        <button
                          type="button"
                          aria-label={t('rule model')}
                          aria-expanded={activeComboboxRole === `rule-model-${index}`}
                          onClick={() =>
                            setActiveComboboxRole(
                              activeComboboxRole === `rule-model-${index}`
                                ? null
                                : `rule-model-${index}`,
                            )
                          }
                          className="w-full min-w-0 flex items-center justify-between px-2.5 py-1.5 rounded-control bg-app-bg border border-app text-xs text-app text-left"
                        >
                          <span className="truncate">
                            {rule.model
                              ? (routingCatalog
                                  .find((entry) => entry.id === rule.agent)
                                  ?.models.find((model) => model.id === rule.model)?.name ??
                                rule.model)
                              : rule.model === '' && rule.agent !== 'api'
                                ? t('CLI default')
                                : rule.agent === routingRoles.executor?.agent
                                  ? t('Executor model')
                                  : t('Model required')}
                          </span>
                          <ChevronDown className="w-3.5 h-3.5 text-app-muted" />
                        </button>
                        {activeComboboxRole === `rule-model-${index}` && (
                          <div className="absolute left-0 top-full mt-1 w-full rounded-card bg-app-surface border border-app shadow-2xl z-40 max-h-56 overflow-y-auto">
                            {[
                              {
                                id: '',
                                name:
                                  rule.agent === routingRoles.executor?.agent
                                    ? t('Executor model')
                                    : t('Model required'),
                              },
                              ...(routingCatalog.find((entry) => entry.id === rule.agent)?.models ??
                                []),
                            ].map((model) => (
                              <button
                                key={model.id || 'executor-default'}
                                type="button"
                                onClick={() => {
                                  setTaskAgentRules((items) =>
                                    items.map((item, i) =>
                                      i === index
                                        ? { ...item, model: model.id || undefined }
                                        : item,
                                    ),
                                  )
                                  setActiveComboboxRole(null)
                                }}
                                className="block w-full text-left px-2.5 py-1.5 text-app hover:bg-app-elevated"
                              >
                                {model.name}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                      <div className="flex gap-1">
                        <div className="relative min-w-0 flex-1">
                          <button
                            type="button"
                            aria-label={t('rule effort')}
                            aria-expanded={activeComboboxRole === `rule-effort-${index}`}
                            onClick={() =>
                              setActiveComboboxRole(
                                activeComboboxRole === `rule-effort-${index}`
                                  ? null
                                  : `rule-effort-${index}`,
                              )
                            }
                            className="w-full min-w-0 flex items-center justify-between px-2.5 py-1.5 rounded-control bg-app-bg border border-app text-xs text-app text-left"
                          >
                            <span className="truncate">
                              {rule.cli_effort ?? t('Default effort')}
                            </span>
                            <ChevronDown className="w-3.5 h-3.5 text-app-muted" />
                          </button>
                          {activeComboboxRole === `rule-effort-${index}` && (
                            <div className="absolute left-0 top-full mt-1 w-full rounded-card bg-app-surface border border-app shadow-2xl z-40">
                              {[
                                '',
                                ...(routingCatalog.find((entry) => entry.id === rule.agent)
                                  ?.efforts ?? []),
                              ].map((effort) => (
                                <button
                                  key={effort || 'default'}
                                  type="button"
                                  onClick={() => {
                                    setTaskAgentRules((items) =>
                                      items.map((item, i) =>
                                        i === index
                                          ? { ...item, cli_effort: effort || undefined }
                                          : item,
                                      ),
                                    )
                                    setActiveComboboxRole(null)
                                  }}
                                  className="block w-full text-left px-2.5 py-1.5 text-app hover:bg-app-elevated"
                                >
                                  {effort || t('Default effort')}
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                        <button
                          type="button"
                          aria-label={t('Delete rule')}
                          onClick={() =>
                            setTaskAgentRules((items) => items.filter((_, i) => i !== index))
                          }
                          className="p-1.5 text-app-muted hover:text-app"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  ))}
                  <button
                    type="button"
                    onClick={() =>
                      setTaskAgentRules((items) => [
                        ...items,
                        {
                          localId: ruleSequence.current++,
                          match: {},
                          agent:
                            routingCatalog.find(
                              (entry) => entry.installed && !hiddenClis.includes(entry.id),
                            )?.id ?? 'codex',
                        },
                      ])
                    }
                    className="px-2 py-1.5 rounded-control border border-app text-app"
                  >
                    {t('Add rule')}
                  </button>
                </div>
              )}
            </div>
            <SettingsGroup>
              <SettingsRow data-settings-anchor="permissions" label={t('Tasks created in chat')}>
                <div data-permission-mode-control>
                  <SettingsSegmented
                    ariaLabel={t('Tasks created in chat')}
                    value={config?.permissionMode ?? 'yolo'}
                    options={[
                      {
                        value: 'yolo',
                        label: t('Run automatically'),
                      },
                      {
                        value: 'manual',
                        label: t('Ask first'),
                      },
                    ]}
                    onChange={(permissionMode) => void handleSavePermissionMode(permissionMode)}
                  />
                </div>
              </SettingsRow>
            </SettingsGroup>
          </SettingsPage>
        )}

        {/* SECTION: EXECUTOR */}
        {loadedSection === 'executor' && (
          <SettingsPage
            title={t('Executor')}
            status={<span className="text-xs text-app-muted">{browserProject?.name}</span>}
          >
            <SettingsGroup>
              <SettingsRow
                data-settings-anchor="executor-mode"
                label={t('Mode')}
                description={t('Choose single-shot execution or agentic loop')}
              >
                <SettingsSegmented
                  ariaLabel={t('Mode')}
                  value={apiMode}
                  options={[
                    { value: 'single-shot', label: t('Single-shot') },
                    { value: 'agentic', label: t('Agentic') },
                  ]}
                  onChange={(mode) => {
                    setApiMode(mode)
                  }}
                />
              </SettingsRow>
              {apiMode === 'agentic' && (
                <SettingsRow
                  data-settings-anchor="executor-iterations"
                  label={t('Max iterations')}
                  description={t('Stop recursive tool calls after this threshold')}
                >
                  <SettingsStepper
                    ariaLabel={t('iterations')}
                    value={maxIterations}
                    min={1}
                    max={100}
                    onChange={(nextVal) => {
                      setMaxIterations(nextVal)
                    }}
                  />
                </SettingsRow>
              )}
            </SettingsGroup>
          </SettingsPage>
        )}

        {/* SECTION: USAGE */}
        {activeSection === 'usage' && (
          <SettingsPage wide title={t('Usage')}>
            <UsageDashboard usage={usage} loading={usageLoading} error={usageError} />
          </SettingsPage>
        )}

        {activeSection === 'storage' && <StorageSettings />}

        {/* SECTION: DANGER ZONE (GLOBAL RESET) */}
        {activeSection === 'danger_zone' && (
          <SettingsPage title={t('Danger zone')}>
            <SettingsGroup>
              <SettingsRow
                data-settings-anchor="reset"
                label={t('Reset {name}', { name: browserProject?.name ?? t('project') })}
                description={t(
                  'Deletes its runs and unverified lessons, and resets its tasks to pending. Config, skills, CONTEXT.md and memory stay.',
                )}
              >
                <Button
                  variant="destructive"
                  size="compact"
                  className="border border-app"
                  onClick={() => setShowResetConfirm(true)}
                >
                  {t('Reset')}
                </Button>
              </SettingsRow>
            </SettingsGroup>
          </SettingsPage>
        )}

        {/* SECTION: SPECIFIC PROJECT PAGE */}
        {isProjectSection && selectedProject && (
          <div className="flex-1 flex flex-col overflow-hidden">
            {/* Top Project Header (Removed project switcher on the right as requested) */}
            <div
              className="px-6 pt-7 pb-3 flex-shrink-0 space-y-3"
              data-project-header
              data-settings-anchor={`project_${selectedProject.id}`}
            >
              <PageHeader
                title={selectedProject.name}
                meta={
                  selectedProject.branch ? (
                    <span className="font-mono">{selectedProject.branch}</span>
                  ) : undefined
                }
              />

              <div className="flex items-center gap-1 overflow-x-auto">
                {(
                  [
                    { id: 'general', label: t('General'), icon: SettingsIcon },
                    ...WORK_VIEWS,
                    { id: 'context', label: t('Instructions'), icon: FileText },
                    { id: 'skills', label: t('Skills'), icon: Blocks },
                    { id: 'instincts', label: t('Lessons'), icon: Lightbulb },
                    { id: 'danger', label: t('Danger zone'), icon: AlertTriangle },
                  ] as const
                ).map((tab) => {
                  const Icon = tab.icon
                  const isActive = activeProjectTab === tab.id
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      data-project-tab
                      data-work-tab={isWorkView(tab.id) ? tab.id : undefined}
                      aria-pressed={isActive}
                      onClick={() => {
                        onSelectProjectTab?.()
                        setActiveProjectTab(tab.id)
                      }}
                      className={`inline-flex h-7 shrink-0 items-center gap-2 rounded-control px-2 text-[12.5px] font-medium transition-colors ${
                        isActive
                          ? 'bg-app-elevated text-app'
                          : 'text-app-muted hover:bg-app-elevated hover:text-app'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5" />
                      <span className="whitespace-nowrap">{t(tab.label)}</span>
                    </button>
                  )
                })}
              </div>
            </div>

            {/* Sub-tab view contents */}
            {workView && (
              <div
                className="flex min-h-0 flex-1 flex-col"
                data-settings-anchor={`project_${selectedProject.id}_${workView}`}
              >
                {renderWork?.(workView, selectedProject.id)}
              </div>
            )}
            <div className={workView ? 'hidden' : 'flex-1 flex flex-col overflow-y-auto'}>
              <div className="flex min-h-full shrink-0 flex-col">
                {(projectTabsLoading || projectTabsError) && activeProjectTab !== 'instincts' && (
                  <div
                    className={`px-4 py-2 text-xs ${projectTabsError ? 'text-app-error' : 'text-app-muted'}`}
                  >
                    {projectTabsError ?? t('Loading project data…')}
                  </div>
                )}
                {activeProjectTab === 'general' && purgingGeneralId !== selectedProject.id && (
                  <ProjectGeneralSettings
                    key={selectedProject.id}
                    project={selectedProject}
                    onUpdated={(project) => onProjectUpdated?.(project)}
                  />
                )}
                {activeProjectTab === 'context' && (
                  <div data-settings-anchor={`project_${selectedProject.id}_context`}>
                    <InstructionsView key={selectedProject.id} projectId={selectedProject.id} />
                  </div>
                )}

                {activeProjectTab === 'danger' && (
                  <div data-danger-zone className="px-6 py-4">
                    <SettingsGroup>
                      <SettingsRow
                        label={t('Project data')}
                        description={t("Deletes this project's data in SQLite, not its folder.")}
                      >
                        <Button
                          variant="destructive"
                          size="compact"
                          className="border border-app"
                          onClick={() => setShowPurgeConfirm(true)}
                        >
                          {t('Delete project data')}
                        </Button>
                      </SettingsRow>
                    </SettingsGroup>
                  </div>
                )}

                {/* TAB: Skills */}
                {activeProjectTab === 'skills' && (
                  <SkillsView
                    skills={skills}
                    onFindLibrarySkills={onFindLibrarySkills}
                    onAddLibrarySkill={onAddLibrarySkill}
                    onRemoveLibrarySkill={onRemoveLibrarySkill}
                    onEnableSkill={onEnableSkill}
                    onSetLibrarySkillPhases={onSetLibrarySkillPhases}
                  />
                )}

                {/* TAB: Instincts */}
                {activeProjectTab === 'instincts' && (
                  <InstinctsView
                    instincts={instincts}
                    loading={projectTabsLoading}
                    error={projectTabsError}
                    onOpenRun={(runId) => onViewRun?.(selectedProject.id, runId)}
                    onApproveInstinct={onApproveInstinct || (() => {})}
                    onRejectInstinct={onRejectInstinct || (() => {})}
                    onSetInstinctStatus={onSetInstinctStatus}
                    onPreviewGraduation={onPreviewGraduation}
                    onGraduateInstinct={onGraduateInstinct}
                    onAddInstinct={onAddInstinct || (() => {})}
                    onUpdateInstinct={onUpdateInstinct}
                  />
                )}
              </div>
            </div>
          </div>
        )}
      </main>

      {/* Confirmation Dialog for Purging Project Data */}
      {showPurgeConfirm && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-xs"
        >
          <div className="w-full max-w-md rounded-card bg-app-surface border border-app p-5 shadow-2xl space-y-4 text-xs">
            <div className="flex items-center gap-2 text-rose-400 font-semibold text-sm">
              <AlertTriangle className="w-4 h-4" />
              <span>{t('Delete project data')}</span>
            </div>
            <p className="text-app-muted leading-relaxed">
              {tx(
                'Deletes the SQLite data of {project} and removes it from the list. The project folder stays.',
                { project: <strong className="text-app">{selectedProject.name}</strong> },
              )}
            </p>
            <div className="flex justify-end gap-2 pt-2 border-t border-app">
              <button
                type="button"
                onClick={() => setShowPurgeConfirm(false)}
                className="px-3 py-1.5 rounded-control text-app-muted hover:text-app hover:bg-app-elevated"
              >
                {t('Cancel')}
              </button>
              <button
                type="button"
                onClick={() => {
                  const purgedId = selectedProject.id
                  purgingProjectId.current = purgedId
                  configRequest.current?.abort()
                  // Desmontar General cancela su lectura de ramas, que tras la purga sería un 404.
                  setPurgingGeneralId(purgedId)
                  void Promise.resolve(onPurgeProjectData?.(purgedId)).finally(() => {
                    if (purgingProjectId.current === purgedId) purgingProjectId.current = null
                    setPurgingGeneralId((current) => (current === purgedId ? null : current))
                  })
                  setShowPurgeConfirm(false)
                }}
                className="px-3 py-1.5 rounded-control bg-rose-600 hover:bg-rose-500 text-white font-semibold"
              >
                {t('Delete project data')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Confirmation Dialog for Global OrchestOS Reset */}
      {showResetConfirm && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-xs"
        >
          <div className="w-full max-w-md rounded-card bg-app-surface border border-app p-5 shadow-2xl space-y-4 text-xs">
            <div className="flex items-center gap-2 text-rose-400 font-bold text-sm">
              <ShieldAlert className="w-4 h-4" />
              <span>{t('Reset {name}', { name: browserProject?.name ?? t('project') })}</span>
            </div>
            <p className="text-app-muted leading-relaxed">
              {tx(
                'Deletes the runs and unverified lessons of {project}, and resets its tasks to pending. Config, skills, CONTEXT.md and memory stay.',
                { project: <strong className="text-app">{browserProject?.name}</strong> },
              )}
            </p>
            <div className="flex justify-end gap-2 pt-2 border-t border-app">
              <button
                type="button"
                onClick={() => setShowResetConfirm(false)}
                className="px-3 py-1.5 rounded-control text-app-muted hover:text-app hover:bg-app-elevated"
              >
                {t('Cancel')}
              </button>
              <button
                type="button"
                disabled={!configProjectId}
                onClick={() => {
                  if (!configProjectId) return
                  void resetSystem(configProjectId)
                    .then(() => {
                      onResetOrchestos?.()
                      setShowResetConfirm(false)
                      showToast(t('{name} reset', { name: browserProject?.name ?? t('Project') }))
                    })
                    .catch((error: unknown) =>
                      showToast(
                        error instanceof Error ? error.message : t('Reset failed'),
                        'error',
                      ),
                    )
                }}
                className="px-3 py-1.5 rounded-control bg-rose-600 hover:bg-rose-500 text-white font-bold"
              >
                {t('Confirm Reset')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Dynamic Toast Feedback (e.g. "Default agent: Codex") */}
      {toastMessage && (
        <div className="fixed bottom-5 right-5 z-50 animate-in fade-in slide-in-from-bottom-2 duration-200 pointer-events-none">
          <div className="flex items-center gap-2.5 px-3.5 py-2 rounded-control bg-zinc-900/95 border border-zinc-700/80 text-zinc-100 shadow-2xl font-mono text-xs">
            <div
              className={`w-2 h-2 rounded-full ${toastMessage.tone === 'error' ? 'bg-app-error' : 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.8)]'}`}
            />
            <span className="font-semibold">{toastMessage.message}</span>
          </div>
        </div>
      )}
    </div>
  )
}
