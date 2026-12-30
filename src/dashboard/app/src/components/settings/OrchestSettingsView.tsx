import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  Bell,
  Blocks,
  Bot,
  Brain,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  Cpu,
  DollarSign,
  FileCheck,
  FileCode,
  Globe,
  HardDrive,
  Kanban,
  Key,
  Keyboard,
  Layers,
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
  Zap,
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
import { isTaskRunnable } from '../../api/tasks'
import { useLocalProviderOnFocus } from '../../hooks/useLocalProviderOnFocus'
import { useUserProfile } from '../../hooks/useUserProfile'
import { relativeTime } from '../../lib/relativeTime'
import { taskReason } from '../../lib/taskReason'
import type {
  InstinctItem,
  MemoryItem,
  ProjectContext,
  ProjectItem,
  RunItem,
  SkillItem,
  SpecItem,
  TaskItem,
} from '../../types/orchestos'
import { type ProjectAddAction, ProjectAddButton } from '../common/ProjectAddButton'
import { ProjectIcon } from '../common/ProjectIcon'
import { ProviderLogo } from '../common/ProviderLogos'
import { EmptyState } from '../common/ViewStateFeedback'
import { ContextView } from '../context/ContextView'
import { InstinctsView } from '../instincts/InstinctsView'
import { ListRow } from '../layout/page'
import { MemoryView } from '../memory/MemoryView'
import { PlanBoardView } from '../plan/PlanBoardView'
import { RunsEvidenceView } from '../runs/RunsEvidenceView'
import { SkillsView } from '../skills/SkillsView'
import { SpecsView } from '../specs/SpecsView'
import { TASK_STATUS_DOT, TaskDetailPanel, taskTitle } from '../tasks/TaskDetailPanel'
import { DONE_PREVIEW, groupTasks, taskStatusLabel } from '../tasks/task-list'
import { pendingReviewTab, pendingReviewText } from './health-review'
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
  { label: 'Monospace', value: 'ui-monospace, monospace' },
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
const TASK_MAX_ATTEMPTS = 3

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
  label: { en: string; es: string }
  keywords: string[]
  projectTab?: ProjectSubTab
}

const SETTINGS_SEARCH_INDEX: SettingsSearchEntry[] = [
  {
    id: 'storage',
    section: 'storage',
    label: { en: 'Storage', es: 'Storage' },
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
    ['turnFinished', 'When an agent finishes'],
    ['needsInput', 'When an agent needs your input'],
    ['sound', 'Play a sound'],
    ['permission', 'Browser permission'],
  ].map(([key, label]) => ({
    id: `notifications-${key}`,
    section: 'notifications',
    label: { en: label!, es: label! },
    keywords: ['notifications', 'sound', 'approval', 'permission'],
  })),
  ...(
    [
      ['browser-recent-sites', 'Recent sites', 'Sitios recientes'],
      ['browser-server', 'Server', 'Servidor'],
      ['browser-on-launch', 'When the server starts', 'Al iniciar el servidor'],
      ['browser-history', 'History', 'Historial'],
    ] as const
  ).map(([id, en, es]) => ({
    id,
    section: 'browser',
    label: { en, es },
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
    label: { en: 'Send with', es: 'Send with' },
    keywords: ['enter', 'chat', 'send'],
  },
  {
    id: 'chat-while-running',
    section: 'chat',
    label: { en: 'While the agent is working', es: 'While the agent is working' },
    keywords: ['queue', 'stop', 'chat'],
  },
  {
    id: 'chat-confirm-delete',
    section: 'chat',
    label: { en: 'Confirm before deleting a chat', es: 'Confirm before deleting a chat' },
    keywords: ['delete', 'confirm', 'chat'],
  },
  {
    id: 'chat-confirm-archive',
    section: 'chat',
    label: { en: 'Confirm before archiving an agent', es: 'Confirm before archiving an agent' },
    keywords: ['archive', 'confirm', 'chat'],
  },
  {
    id: 'diff-view',
    section: 'editor',
    label: { en: 'Diff view', es: 'Diff view' },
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
    label: { en: 'Ignore whitespace', es: 'Ignore whitespace' },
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
    label: { en: 'Changes layout', es: 'Changes layout' },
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
    label: { en: 'Expand folders', es: 'Expand folders' },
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
    label: { en: 'Font family', es: 'Font family' },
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
    label: { en: 'Font size', es: 'Font size' },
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
    label: { en: 'Line height', es: 'Line height' },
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
    label: { en: 'Cursor style', es: 'Cursor style' },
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
    label: { en: 'Cursor blink', es: 'Cursor blink' },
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
    label: { en: 'Scrollback', es: 'Scrollback' },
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
    label: { en: 'Auto save', es: 'Guardado automático' },
    keywords: ['save', 'autosave', 'guardar', 'editor'],
  },
  {
    id: 'editor-auto-save-delay',
    section: 'editor',
    label: { en: 'Auto save delay', es: 'Demora del guardado automático' },
    keywords: ['save', 'autosave', 'guardar', 'delay', 'editor'],
  },
  {
    id: 'editor-word-wrap',
    section: 'editor',
    label: { en: 'Word wrap', es: 'Ajuste de línea' },
    keywords: ['wrap', 'ajuste', 'editor'],
  },
  {
    id: 'editor-font-size',
    section: 'editor',
    label: { en: 'Font size', es: 'Tamaño de fuente' },
    keywords: ['font', 'fuente', 'editor'],
  },
  {
    id: 'executor-clis',
    section: 'providers',
    label: { en: 'Custom CLIs', es: 'CLIs propios' },
    keywords: ['cli', 'custom', 'terminal', 'gemini', 'aider'],
  },
  {
    id: 'interface-scale',
    section: 'appearance',
    label: { en: 'Interface scale', es: 'Interface scale' },
    keywords: ['zoom', 'escala', 'tamaño', 'scale'],
  },
  {
    id: 'show-git-ignored',
    section: 'appearance',
    label: { en: 'Show git-ignored files', es: 'Show git-ignored files' },
    keywords: ['gitignore', 'ignored', 'ocultos', 'explorer'],
  },
  {
    id: 'diff-colors',
    section: 'appearance',
    label: { en: 'Diff colors', es: 'Diff colors' },
    keywords: ['daltónico', 'colorblind', 'accessibility'],
  },
  {
    id: 'theme-orchestos',
    section: 'appearance',
    label: { en: 'OrchestOS', es: 'OrchestOS' },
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
    label: { en: 'Graphite', es: 'Graphite' },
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
    label: { en: 'Carbon', es: 'Carbon' },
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
    label: { en: 'Light', es: 'Light' },
    keywords: ['light theme', 'tema light', 'general', 'appearance', 'theme', 'tema', 'apariencia'],
  },
  {
    id: 'health',
    section: 'health',
    label: { en: 'Project health', es: 'Salud del proyecto' },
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
    label: { en: 'OpenRouter API', es: 'OpenRouter API' },
    keywords: ['api', 'models', 'keys', 'claves', 'proveedor'],
  },
  {
    id: 'api-anthropic',
    section: 'api_models',
    label: { en: 'Anthropic API', es: 'Anthropic API' },
    keywords: ['api', 'models', 'keys', 'claves', 'proveedor'],
  },
  {
    id: 'api-openai',
    section: 'api_models',
    label: { en: 'OpenAI API', es: 'OpenAI API' },
    keywords: ['api', 'models', 'keys', 'claves', 'proveedor'],
  },
  {
    id: 'api-ollama',
    section: 'api_models',
    label: { en: 'Ollama Local', es: 'Ollama Local' },
    keywords: ['api', 'models', 'keys', 'claves', 'proveedor'],
  },
  {
    id: 'api-ollama-url',
    section: 'api_models',
    label: { en: 'Ollama URL', es: 'Ollama URL' },
    keywords: ['api', 'models', 'keys', 'claves', 'proveedor'],
  },
  {
    id: 'routing-orchestrator',
    section: 'model_routing',
    label: { en: 'Orchestrator', es: 'Orchestrator' },
    keywords: ['orchestrator', 'orquestador', 'model', 'routing', 'roles', 'modelos'],
  },
  {
    id: 'routing-executor',
    section: 'model_routing',
    label: { en: 'Executor', es: 'Executor' },
    keywords: ['executor', 'executor', 'model', 'routing', 'roles', 'modelos'],
  },
  {
    id: 'routing-reviewer',
    section: 'model_routing',
    label: { en: 'Reviewer', es: 'Reviewer' },
    keywords: ['reviewer', 'revisor', 'model', 'routing', 'roles', 'modelos'],
  },
  {
    id: 'routing-auxiliary',
    section: 'model_routing',
    label: { en: 'Auxiliary', es: 'Auxiliary' },
    keywords: ['auxiliary', 'auxiliar', 'model', 'routing', 'roles', 'modelos'],
  },
  {
    id: 'routing-rules',
    section: 'model_routing',
    label: { en: 'Task rules', es: 'Task rules' },
    keywords: ['task routing rules', 'reglas por tarea', 'model', 'routing', 'output', 'skill'],
  },
  {
    id: 'permissions',
    section: 'model_routing',
    label: { en: 'Tasks created in chat', es: 'Tareas creadas en el chat' },
    keywords: ['agent permissions', 'permisos de agentes', 'manual', 'yolo', 'approval'],
  },
  {
    id: 'executor-mode',
    section: 'executor',
    label: { en: 'Mode', es: 'Mode' },
    keywords: ['executor', 'execution', 'ejecutor'],
  },
  {
    id: 'executor-iterations',
    section: 'executor',
    label: { en: 'Max iterations', es: 'Max iterations' },
    keywords: ['max iterations', 'máximo de iteraciones', 'executor', 'execution', 'ejecutor'],
  },
  {
    id: 'usage-spend',
    section: 'usage',
    label: { en: 'Total Spend', es: 'Total Spend' },
    keywords: ['total spend', 'gasto total', 'usage', 'spend', 'telemetry', 'consumo', 'costo'],
  },
  {
    id: 'usage-runs',
    section: 'usage',
    label: { en: 'Total Runs', es: 'Total Runs' },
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
    label: { en: 'Avg. Cost / Run', es: 'Avg. Cost / Run' },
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
    label: { en: 'Daily activity', es: 'Daily activity' },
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
    label: { en: 'Spend by model', es: 'Spend by model' },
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
    label: { en: 'Reset OrchestOS', es: 'Reset OrchestOS' },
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
    label: { en: 'Language', es: 'Language' },
    keywords: ['language', 'idioma', 'English', 'Español'],
  },
]

const normalizeSettingsSearch = (text: string) =>
  text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()

export type ProjectSubTab =
  | 'general'
  | 'tasks'
  | 'runs'
  | 'graph'
  | 'memory'
  | 'specs'
  | 'skills'
  | 'instincts'
  | 'plan'

interface OrchestSettingsViewProps {
  onBackToApp: () => void
  projects: ProjectItem[]
  onProjectUpdated?: (project: ProjectItem) => void
  activeProjectId: string
  onSelectProject: (id: string) => void
  currentTheme: string
  onSelectTheme: (theme: string) => void
  language: 'en' | 'es'
  onSelectLanguage: (lang: 'en' | 'es') => void
  settingsSearchSignal?: number
  initialSection?: SettingsSection
  initialRunId?: string
  initialProjectTab?: ProjectSubTab
  tasks: TaskItem[]
  taskError?: string | null
  onOpenTaskRouting?: () => void
  runs: RunItem[]
  runsError?: string | null
  specs: SpecItem[]
  memories: MemoryItem[]
  skills: SkillItem[]
  instincts: InstinctItem[]
  projectContext?: ProjectContext
  onApproveSpec?: (id: string) => void
  onDraftSpec?: (id: string) => void
  onLintSpec?: (id: string) => void
  onForgetMemory?: (id: string) => void
  onRecordMemory?: (content: string, type: 'semantic' | 'procedural' | 'episodic') => void
  onResolveConflict?: (id: string, resolvedContent: string) => void
  onToggleSkill?: (id: string) => void
  onAddLibrarySkill?: (url: string) => Promise<{ warnings: string[] }>
  onEnableLibrarySkill?: (id: string, enabled: boolean) => Promise<void>
  onSetLibrarySkillPhases?: (id: string, phases: TaskClass[]) => Promise<void>
  onCompileSkill?: (skillId: string) => Promise<{ paths: string[] }>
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
  onRunTask?: (taskId: string) => void
  onExplainTask?: (taskId: string) => void | Promise<Record<string, unknown> | void>
  onRunNextTask?: () => void
  canRunNextTask?: boolean
  taskRunBusy?: boolean
  onOpenChat?: () => void
  onPurgeProjectData?: (projectId: string) => void | Promise<void>
  onResetOrchestos?: () => void
  onAddProject?: (action: ProjectAddAction) => void
  projectTabsLoading?: boolean
  projectTabsError?: string | null
}

export const OrchestSettingsView: React.FC<OrchestSettingsViewProps> = ({
  onBackToApp,
  projects,
  onProjectUpdated,
  activeProjectId,
  onSelectProject,
  currentTheme,
  onSelectTheme,
  language,
  onSelectLanguage,
  settingsSearchSignal = 0,
  initialSection = 'general',
  initialProjectTab = 'general',
  initialRunId,
  tasks,
  taskError,
  runsError,
  onOpenTaskRouting,
  runs,
  specs,
  memories,
  skills,
  instincts,
  projectContext,
  onApproveSpec,
  onDraftSpec,
  onLintSpec,
  onForgetMemory,
  onRecordMemory,
  onResolveConflict,
  onToggleSkill,
  onCompileSkill,
  onAddLibrarySkill,
  onEnableLibrarySkill,
  onSetLibrarySkillPhases,
  onTeachInstinct,
  onApproveInstinct,
  onRejectInstinct,
  onSetInstinctStatus,
  onPreviewGraduation,
  onGraduateInstinct,
  onAddInstinct,
  onUpdateInstinct,
  onRunTask,
  onExplainTask,
  onRunNextTask,
  canRunNextTask = false,
  taskRunBusy = false,
  onOpenChat,
  onPurgeProjectData,
  onResetOrchestos,
  onAddProject,
  projectTabsLoading = false,
  projectTabsError = null,
}) => {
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
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null)
  const [showAllDone, setShowAllDone] = useState(false)
  const [evidenceRun, setEvidenceRun] = useState<RunItem>()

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
    showToast(language === 'es' ? `Guardado: ${sectionName}` : `Saved ${sectionName}`)
  }

  // API Keys state
  const [apiKeys, setApiKeys] = useState({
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
      setSettingsError(error instanceof Error ? error.message : String(error))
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
          [id]: result.output || `Exit ${result.exitCode}`,
        }))
        return
      }
      await refreshProviders()
      const catalog = await fetch('/api/models/catalog').then((response) => response.json())
      setRoutingCatalog(catalog.agents ?? [])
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
      setProviderError(error instanceof Error ? error.message : 'Could not refresh providers')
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
      showToast(error instanceof Error ? error.message : 'Could not save visibility', 'error')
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
  const validCli = (cli: CliDraft, index: number) =>
    /^[a-z0-9][a-z0-9-]*$/.test(cli.id) &&
    Boolean(cli.label.trim() && cli.command.trim()) &&
    !executorModes?.modes.some(
      (mode) =>
        mode.id === cli.id &&
        mode.id !== 'local' &&
        mode.id !== 'api' &&
        !('generic' in mode && mode.generic),
    ) &&
    !customClis.some((other, i) => i !== index && other.id === cli.id)

  const showApiExecutor = usesApiExecutor(config)
  const healthLabel = health
    ? health.system.ready
      ? 'All prerequisites met'
      : 'Setup needs attention'
    : 'Checking prerequisites…'
  const searchResults = [
    ...SETTINGS_SEARCH_INDEX,
    ...projects.flatMap((project): SettingsSearchEntry[] => [
      {
        id: `project_${project.id}`,
        section: `project_${project.id}`,
        label: { en: project.name, es: project.name },
        keywords: ['project', 'proyecto'],
        projectTab: 'general',
      },
      ...[
        ['name', 'Name', 'nombre'],
        ['icon', 'Icon', 'icono'],
        ['branch', 'Base branch', 'rama'],
        ['script', 'Setup script', 'script'],
      ].map(([field, label, keyword]) => ({
        id: `project_${project.id}_${field}`,
        section: `project_${project.id}`,
        label: { en: `${project.name} · ${label}`, es: `${project.name} · ${label}` },
        keywords: ['project', 'proyecto', keyword],
        projectTab: 'general' as const,
      })),
    ]),
  ]
    .map((entry) =>
      entry.id === 'health'
        ? {
            ...entry,
            label: { en: healthLabel, es: healthLabel },
          }
        : entry,
    )
    .filter((entry) => entry.id !== 'executor-iterations' || apiMode === 'agentic')
    .filter((entry) => entry.section !== 'executor' || showApiExecutor)
    .filter((entry) =>
      normalizeSettingsSearch(`${entry.label[language]} ${entry.keywords.join(' ')}`).includes(
        normalizeSettingsSearch(searchQuery),
      ),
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
          setUsageError(error instanceof Error ? error.message : 'Usage could not be loaded')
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
          setProviderError(error instanceof Error ? error.message : 'Providers could not be loaded')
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
      fetch('/api/models/catalog').then((response) => response.json()),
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
          setSettingsError(error instanceof Error ? error.message : 'Settings could not be loaded')
      })
      .finally(() => {
        if (!disposed) setSettingsLoading(false)
      })
    return () => {
      disposed = true
      controller.abort()
    }
  }, [configProjectId])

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
      showSaveSuccess('API keys')
    } catch (error) {
      cancelKeyEdit(provider)
      showToast(error instanceof Error ? error.message : 'Could not save API key', 'error')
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
      showSaveSuccess(language === 'es' ? 'configuración de Ollama' : 'Ollama settings')
    } catch (error) {
      setOllamaHost(apiKeys.ollama.masked)
      showToast(error instanceof Error ? error.message : 'Could not save Ollama settings', 'error')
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
      showToast(error instanceof Error ? error.message : 'Could not save model routing', 'error')
      return false
    }
  }

  const handleSavePermissionMode = async (permissionMode: 'yolo' | 'manual') => {
    try {
      await saveConfig({ permissionMode }, activeProjectId)
      setConfig((await getConfig(configProjectId)) as ConfigResponse)
      showToast(
        permissionMode === 'manual'
          ? 'Tasks created in chat: Ask first'
          : 'Tasks created in chat: Run automatically',
      )
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Could not save permissions', 'error')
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
        error instanceof Error ? error.message : 'Could not save executor settings',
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
      const catalog = await fetch('/api/models/catalog').then((response) => response.json())
      setRoutingCatalog(catalog.agents ?? [])
      return true
    } catch (error) {
      setCustomClis(baseline?.customClis ?? [])
      const message = error instanceof Error ? error.message : 'Could not save CLIs'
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
      name: 'Auto',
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
      name: 'Local',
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
  const selectedTask = tasks.find((task) => task.id === selectedTaskId)

  const themeOptions = [
    { id: 'orchestos', name: 'OrchestOS' },
    { id: 'graphite', name: 'Graphite' },
    { id: 'carbon', name: 'Carbon' },
    { id: 'light', name: 'Light' },
  ]

  const isProjectSection = activeSection.startsWith('project_')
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
              aria-label={language === 'es' ? 'Buscar configuración' : 'Search settings'}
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
                    aria-label={language === 'es' ? 'Buscar configuración' : 'Search settings'}
                    aria-expanded="true"
                    aria-controls="settings-search-results"
                    aria-autocomplete="list"
                    aria-activedescendant={
                      searchResults[searchIndex] ? `settings-result-${searchIndex}` : undefined
                    }
                    placeholder={
                      language === 'es' ? 'Buscar configuración...' : 'Search settings...'
                    }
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
                  aria-label={language === 'es' ? 'Resultados' : 'Results'}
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
                      {entry.label[language]}
                    </div>
                  ))}
                  {searchResults.length === 0 && (
                    <p className="px-3 py-2 text-sm text-app-muted">
                      {language === 'es' ? 'Sin resultados' : 'No results'}
                    </p>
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
            <span>{language === 'es' ? 'Volver a la app' : 'Back to app'}</span>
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
                    placeholder={
                      language === 'es' ? 'Buscar configuración...' : 'Search settings...'
                    }
                    aria-label={language === 'es' ? 'Buscar configuración' : 'Search settings'}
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
                label: 'App',
                entries: [
                  { id: 'general', label: 'General', icon: SettingsIcon },
                  { id: 'appearance', label: 'Appearance', icon: Palette },
                  { id: 'keybindings', label: 'Keybindings', icon: Keyboard },
                  { id: 'terminal', label: 'Terminal', icon: Terminal },
                  { id: 'editor', label: 'Editor', icon: FileCode },
                  { id: 'chat', label: 'Chat', icon: MessageSquare },
                  { id: 'browser', label: 'Browser', icon: Globe },
                  { id: 'notifications', label: 'Notifications', icon: Bell },
                ],
              },
              {
                label: 'Agents',
                entries: [
                  { id: 'providers', label: 'Providers', icon: Bot },
                  { id: 'model_routing', label: 'Model routing', icon: Cpu },
                  ...(showApiExecutor
                    ? [{ id: 'executor' as const, label: 'Executor', icon: Server }]
                    : []),
                  { id: 'api_models', label: 'API keys', icon: Key },
                ],
              },
              {
                label: 'Observe',
                entries: [
                  { id: 'health', label: 'Health', icon: Activity },
                  { id: 'usage', label: 'Usage', icon: DollarSign },
                  { id: 'storage', label: 'Storage', icon: HardDrive },
                ],
              },
              {
                label: 'Protect',
                entries: [{ id: 'danger_zone', label: 'Danger zone', icon: ShieldAlert }],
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
                <span>Projects</span>
                {onAddProject && <ProjectAddButton onSelect={onAddProject} />}
              </div>

              {projects.length === 0 ? (
                <div className="px-2 py-2 text-[12.5px] text-app-muted">No projects registered</div>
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
            Loading live settings…
          </div>
        )}
        {settingsError && (
          <div className="px-4 py-2 border-b border-rose-800/60 bg-rose-950/30 text-xs text-rose-300">
            {settingsError}
          </div>
        )}

        {/* SECTION: GENERAL */}
        {activeSection === 'general' && (
          <SettingsPage title="General">
            <SettingsGroup>
              <SettingsRow data-settings-anchor="language" label="Language">
                <SettingsSegmented
                  value={language}
                  onChange={onSelectLanguage}
                  ariaLabel="Language"
                  options={[
                    { value: 'en', label: 'English' },
                    { value: 'es', label: 'Español' },
                  ]}
                />
              </SettingsRow>
              <SettingsRow
                label={
                  <SettingsTooltipLabel
                    content={
                      language === 'es'
                        ? 'No oculta las herramientas de código y suma una revisión de seguridad a cada tarea'
                        : 'No hides code tools and adds a security review to every task'
                    }
                    label={language === 'es' ? '¿Escribes código?' : 'Do you write code?'}
                  />
                }
              >
                <SettingsSegmented
                  value={profile.codes === true ? 'yes' : profile.codes === false ? 'no' : ''}
                  onChange={(value) => void profile.save(value === 'yes')}
                  ariaLabel={language === 'es' ? '¿Escribes código?' : 'Do you write code?'}
                  options={[
                    { value: 'yes', label: 'Yes' },
                    { value: 'no', label: 'No' },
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
          <SettingsPage title="Appearance">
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
                        <Check className="h-4 w-4 text-app-accent" aria-label="Active" />
                      ) : null}
                    </span>
                  </button>
                )
              })}
            </div>
            <SettingsGroup>
              <SettingsRow label="Interface scale" data-settings-anchor="interface-scale">
                <div className="flex items-center gap-2">
                  <Select
                    ariaLabel="Interface scale"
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
                      Reset
                    </Button>
                  )}
                </div>
              </SettingsRow>
              <SettingsRow label="Show git-ignored files" data-settings-anchor="show-git-ignored">
                <SettingsSwitch
                  aria-label="Show git-ignored files"
                  checked={appearanceSettings.showGitIgnored}
                  onChange={(event) =>
                    writeAppearanceSettings({ showGitIgnored: event.target.checked })
                  }
                />
              </SettingsRow>
              <SettingsRow label="Diff colors" data-settings-anchor="diff-colors">
                <SettingsSegmented
                  value={appearanceSettings.diffPalette}
                  onChange={(value) =>
                    writeAppearanceSettings({ diffPalette: value as 'default' | 'colorblind' })
                  }
                  ariaLabel="Diff colors"
                  options={[
                    { value: 'default', label: 'Default' },
                    { value: 'colorblind', label: 'Color-blind friendly' },
                  ]}
                />
              </SettingsRow>
            </SettingsGroup>
          </SettingsPage>
        )}

        {activeSection === 'keybindings' && (
          <SettingsPage title="Keybindings">
            <div className="flex items-center gap-3">
              <div className="relative flex-1">
                <Search
                  aria-hidden
                  className="pointer-events-none absolute left-2.5 top-2 size-4 text-app-muted"
                />
                <input
                  type="search"
                  aria-label={language === 'es' ? 'Buscar atajos' : 'Search keybindings'}
                  placeholder={language === 'es' ? 'Buscar atajos...' : 'Search keybindings...'}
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
                  Reset all
                </Button>
              )}
            </div>
            <div data-keybindings className="flex flex-col gap-6">
              {(
                [
                  ['App', 'App'],
                  ['Dev', 'Dev'],
                  ['Settings', 'Ajustes'],
                  ['Turn running', 'Con turno en curso'],
                ] as const
              ).map(([when, es]) => {
                const bindings = KEYBINDINGS.filter(
                  (binding) =>
                    binding.when === when &&
                    normalizeSettingsSearch(`${binding.title} ${binding.keys.join('+')}`).includes(
                      normalizeSettingsSearch(keybindingQuery.trim()),
                    ),
                )
                if (!bindings.length) return null
                return (
                  <SettingsGroup key={when} title={language === 'es' ? es : when}>
                    {bindings.map((binding) => (
                      <div key={binding.id} data-keybinding={binding.id}>
                        <SettingsRow label={binding.title}>
                          <div className="flex flex-col items-end gap-2 text-[13px]">
                            <div className="flex items-center gap-3">
                              <button
                                type="button"
                                data-keybinding-record
                                aria-label={binding.title}
                                aria-live="polite"
                                className="inline-flex items-center gap-1 rounded-control focus-visible:ring-1 focus-visible:ring-app-accent"
                                onClick={() => {
                                  setRecordError('')
                                  setChordConflict(null)
                                  setRecording(binding.id)
                                }}
                              >
                                {recording === binding.id
                                  ? 'Press keys…'
                                  : effectiveChord(binding.id) === null
                                    ? 'Disabled'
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
                                  Reset
                                </button>
                              )}
                            </div>
                            {recording === binding.id && recordError && (
                              <div className="text-app-error" role="alert">
                                {recordError}
                              </div>
                            )}
                            {recording === binding.id && chordConflict && (
                              <div className="flex items-center gap-3">
                                <span>
                                  Used by{' '}
                                  {
                                    KEYBINDINGS.find((entry) => entry.id === chordConflict.id)!
                                      .title
                                  }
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
                                  Replace
                                </button>
                                <button type="button" onClick={stopRecording}>
                                  Cancel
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
          <SettingsPage title="Notifications">
            <SettingsGroup>
              {(
                [
                  ['turnFinished', 'When an agent finishes'],
                  ['needsInput', 'When an agent needs your input'],
                  ['sound', 'Play a sound'],
                ] as const
              ).map(([key, label]) => (
                <SettingsRow key={key} data-settings-anchor={`notifications-${key}`} label={label}>
                  <SettingsSwitch
                    aria-label={label}
                    checked={notificationSettings[key]}
                    onChange={(event) => writeNotificationSettings({ [key]: event.target.checked })}
                  />
                </SettingsRow>
              ))}
              <SettingsRow
                data-settings-anchor="notifications-permission"
                label="Browser permission"
              >
                <div className="flex items-center gap-3">
                  <span className="text-xs text-app-muted">
                    {notificationPermission === 'granted'
                      ? 'Allowed'
                      : notificationPermission === 'default'
                        ? 'Not requested'
                        : notificationPermission === 'denied'
                          ? "Blocked. Allow it in the browser's site settings"
                          : 'Not supported'}
                  </span>
                  {notificationPermission === 'default' && (
                    <Button
                      size="compact"
                      onClick={() =>
                        void Notification.requestPermission().then(setNotificationPermission)
                      }
                    >
                      Allow notifications
                    </Button>
                  )}
                  <Button
                    variant="secondary"
                    size="compact"
                    disabled={notificationPermission === 'denied'}
                    onClick={() =>
                      deliverAttention(
                        {
                          key: 'test',
                          threadId: 'test',
                          title: 'Notifications',
                          type: 'turnFinished',
                          body: 'Finished',
                        },
                        notificationSettings.sound,
                        () => undefined,
                      )
                    }
                  >
                    Send test
                  </Button>
                </div>
              </SettingsRow>
            </SettingsGroup>
          </SettingsPage>
        )}

        {activeSection === 'browser' && (
          <SettingsPage title="Browser">
            <SettingsGroup>
              <SettingsRow data-settings-anchor="browser-recent-sites" label="Recent sites">
                <SettingsSwitch
                  aria-label="Recent sites"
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
                  <SettingsRow data-settings-anchor="browser-server" label="Server">
                    <code className="max-w-80 truncate font-mono text-xs text-app-muted">
                      {browserCommand}
                    </code>
                  </SettingsRow>
                )}
                <SettingsRow
                  data-settings-anchor="browser-on-launch"
                  label="When the server starts"
                >
                  <SettingsSegmented
                    value={projectBrowser.onLaunch}
                    onChange={(onLaunch) => writeBrowserSettings(browserProject.id, { onLaunch })}
                    ariaLabel="When the server starts"
                    options={[
                      { value: 'follow', label: 'Open its page' },
                      { value: 'keep', label: 'Keep current page' },
                    ]}
                  />
                </SettingsRow>
                <SettingsRow
                  data-settings-anchor="browser-history"
                  label="History"
                  description={
                    confirmClearHistory
                      ? `Clear recent sites for ${browserProject.name}?`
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
                        Cancel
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
                        Clear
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
                      Clear history…
                    </Button>
                  )}
                </SettingsRow>
              </SettingsGroup>
            )}
          </SettingsPage>
        )}

        {activeSection === 'chat' && (
          <SettingsPage title="Chat">
            <SettingsGroup>
              <SettingsRow
                data-settings-anchor="chat-send-key"
                label="Send with"
                description={
                  chatSettings.sendKey === 'enter'
                    ? 'Shift+Enter inserts a new line.'
                    : 'Enter inserts a new line.'
                }
              >
                <SettingsSegmented
                  value={chatSettings.sendKey}
                  onChange={(sendKey) => writeChatSettings({ sendKey })}
                  ariaLabel="Send with"
                  options={[
                    { value: 'enter', label: 'Enter' },
                    { value: 'mod-enter', label: isMacPlatform() ? '⌘ Enter' : 'Ctrl Enter' },
                  ]}
                />
              </SettingsRow>
              <SettingsRow
                data-settings-anchor="chat-while-running"
                label="While the agent is working"
              >
                <SettingsSegmented
                  value={chatSettings.whileRunning}
                  onChange={(whileRunning) => writeChatSettings({ whileRunning })}
                  ariaLabel="While the agent is working"
                  options={[
                    { value: 'queue', label: 'Queue message' },
                    { value: 'stop-and-send', label: 'Stop and send' },
                  ]}
                />
              </SettingsRow>
              <SettingsRow data-settings-anchor="chat-dictation" label="Dictation">
                <SettingsSegmented
                  value={chatSettings.dictationLanguage}
                  onChange={(dictationLanguage) => writeChatSettings({ dictationLanguage })}
                  ariaLabel="Dictation"
                  options={[
                    { value: 'es', label: 'Español' },
                    { value: 'en', label: 'English' },
                    { value: 'auto', label: 'Auto' },
                  ]}
                />
              </SettingsRow>
              <SettingsRow
                data-settings-anchor="chat-close-running"
                label="Closing a working agent's tab"
              >
                <SettingsSegmented
                  value={chatSettings.closeRunningTab}
                  onChange={(closeRunningTab) => writeChatSettings({ closeRunningTab })}
                  ariaLabel="Closing a working agent's tab"
                  options={[
                    { value: 'ask', label: 'Ask' },
                    { value: 'stop', label: 'Stop it' },
                    { value: 'keep', label: 'Keep running' },
                  ]}
                />
              </SettingsRow>
              {(
                [
                  {
                    key: 'confirmDelete',
                    anchor: 'chat-confirm-delete',
                    label: 'Confirm before deleting a chat',
                  },
                  {
                    key: 'confirmArchive',
                    anchor: 'chat-confirm-archive',
                    label: 'Confirm before archiving an agent',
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
          <SettingsPage title="Terminal">
            <SettingsGroup>
              <SettingsRow data-settings-anchor="terminal-font-family" label="Font family">
                <Select
                  ariaLabel="Font family"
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
                    label: 'Font size',
                    min: 10,
                    max: 24,
                    step: 1,
                  },
                  {
                    key: 'lineHeight',
                    anchor: 'line-height',
                    label: 'Line height',
                    min: 1,
                    max: 2,
                    step: 0.1,
                  },
                  {
                    key: 'scrollback',
                    anchor: 'scrollback',
                    label: 'Scrollback',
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
              <SettingsRow data-settings-anchor="terminal-cursor-style" label="Cursor style">
                <SettingsSegmented
                  value={terminalSettings.cursorStyle}
                  onChange={(cursorStyle) => writeTerminalSettings({ cursorStyle })}
                  ariaLabel="Cursor style"
                  options={[
                    { value: 'block', label: 'Block' },
                    { value: 'bar', label: 'Bar' },
                    { value: 'underline', label: 'Underline' },
                  ]}
                />
              </SettingsRow>
              <SettingsRow data-settings-anchor="terminal-cursor-blink" label="Cursor blink">
                <SettingsSwitch
                  aria-label="Cursor blink"
                  checked={terminalSettings.cursorBlink}
                  onChange={(event) => writeTerminalSettings({ cursorBlink: event.target.checked })}
                />
              </SettingsRow>
            </SettingsGroup>
          </SettingsPage>
        )}

        {activeSection === 'editor' && (
          <SettingsPage title="Editor">
            <SettingsGroup>
              <SettingsRow data-settings-anchor="editor-auto-save" label="Auto save">
                <SettingsSwitch
                  aria-label="Auto save"
                  checked={editorSettings.autoSave === 'afterDelay'}
                  onChange={(event) =>
                    writeEditorSettings({ autoSave: event.target.checked ? 'afterDelay' : 'off' })
                  }
                />
              </SettingsRow>
              {editorSettings.autoSave === 'afterDelay' && (
                <SettingsRow data-settings-anchor="editor-auto-save-delay" label="Auto save delay">
                  <SettingsStepper
                    value={editorSettings.autoSaveDelayMs}
                    onChange={(autoSaveDelayMs) => writeEditorSettings({ autoSaveDelayMs })}
                    min={500}
                    max={10000}
                    step={500}
                    unit="ms"
                    ariaLabel="Auto save delay"
                  />
                </SettingsRow>
              )}
              <SettingsRow data-settings-anchor="editor-word-wrap" label="Word wrap">
                <SettingsSwitch
                  aria-label="Word wrap"
                  checked={editorSettings.wordWrap}
                  onChange={(event) => writeEditorSettings({ wordWrap: event.target.checked })}
                />
              </SettingsRow>
              <SettingsRow data-settings-anchor="editor-font-size" label="Font size">
                <SettingsStepper
                  editable
                  value={editorSettings.fontSize}
                  onChange={(fontSize) => writeEditorSettings({ fontSize })}
                  min={10}
                  max={24}
                  unit="px"
                  ariaLabel="Font size"
                />
              </SettingsRow>
            </SettingsGroup>
            <SettingsGroup>
              <SettingsRow data-settings-anchor="diff-view" label="Diff view">
                <SettingsSegmented
                  value={diffSettings.view}
                  onChange={(view) => writeDiffSettings({ view })}
                  ariaLabel="Diff view"
                  options={[
                    { value: 'unified', label: 'Unified' },
                    { value: 'split', label: 'Split' },
                  ]}
                />
              </SettingsRow>
              <SettingsRow data-settings-anchor="diff-ignore-whitespace" label="Ignore whitespace">
                <SettingsSwitch
                  aria-label="Ignore whitespace"
                  checked={diffSettings.ignoreWhitespace}
                  onChange={(event) =>
                    writeDiffSettings({ ignoreWhitespace: event.target.checked })
                  }
                />
              </SettingsRow>
              <SettingsRow data-settings-anchor="changes-layout" label="Changes layout">
                <SettingsSegmented
                  value={diffSettings.changesLayout}
                  onChange={(changesLayout) => writeDiffSettings({ changesLayout })}
                  ariaLabel="Changes layout"
                  options={[
                    { value: 'list', label: 'List' },
                    { value: 'tree', label: 'Tree' },
                  ]}
                />
              </SettingsRow>
              <SettingsRow data-settings-anchor="diff-expand-folders" label="Expand folders">
                <SettingsSwitch
                  aria-label="Expand folders"
                  checked={diffSettings.foldersExpanded && diffSettings.changesLayout !== 'list'}
                  disabled={diffSettings.changesLayout === 'list'}
                  onChange={(event) => writeDiffSettings({ foldersExpanded: event.target.checked })}
                />
              </SettingsRow>
            </SettingsGroup>
          </SettingsPage>
        )}

        {activeSection === 'providers' && (
          <SettingsPage
            wide
            title="Providers"
            status={
              <div className="flex items-center gap-2 text-xs text-app-muted">
                {providersLoading ? (
                  <span role="status">{language === 'es' ? 'Cargando…' : 'Loading…'}</span>
                ) : (
                  providerUpdatedAt !== null && (
                    <span>
                      {language === 'es'
                        ? `hace ${Math.max(0, Math.floor((providerNow - providerUpdatedAt) / 60000))} min`
                        : `${Math.max(0, Math.floor((providerNow - providerUpdatedAt) / 60000))} min ago`}
                    </span>
                  )
                )}
                <Button
                  variant="ghost"
                  size="icon-compact"
                  aria-label={language === 'es' ? 'Refrescar providers' : 'Refresh providers'}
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
                          <span>{`${language === 'es' ? 'Instalados' : 'Installed'} (${providers.filter((cli) => cli.installed).length + installedCatalog.length + (localProvider?.available ? 1 : 0)})`}</span>
                          <span>
                            {language === 'es' ? 'En el selector de modelos' : 'In model picker'}
                          </span>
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
                                        {cli.broken
                                          ? language === 'es'
                                            ? 'Reinstalar'
                                            : 'Reinstall'
                                          : 'Update'}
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
                                    {language === 'es'
                                      ? 'Instalación dañada'
                                      : 'Not installed correctly'}
                                  </span>
                                ) : (
                                  <span className="inline-flex items-center gap-1.5">
                                    <span
                                      aria-hidden
                                      className={`size-1.5 rounded-full ${cli.auth.status === 'ok' ? 'bg-emerald-500' : 'bg-app-muted'}`}
                                    />
                                    {cli.auth.status === 'missing'
                                      ? language === 'es'
                                        ? 'Sin sesión'
                                        : 'Signed out'
                                      : cli.auth.account
                                        ? cli.auth.account.replace(/^(.).*(@.*)$/, '$1•••$2')
                                        : cli.auth.status === 'ok'
                                          ? language === 'es'
                                            ? 'Sesión activa'
                                            : 'Signed in'
                                          : language === 'es'
                                            ? 'Sesión desconocida'
                                            : 'Session unknown'}
                                    {cli.auth.plan && ` · ${cli.auth.plan}`} · {cli.models.length}{' '}
                                    {language === 'es' ? 'modelos' : 'models'}
                                  </span>
                                )
                              }
                            >
                              <div className="flex items-center gap-4">
                                {/* biome-ignore lint/a11y/noLabelWithoutControl: el control es el input de SettingsSwitch */}
                                <label className="flex items-center">
                                  <SettingsSwitch
                                    aria-label={`${language === 'es' ? 'Mostrar en el picker' : 'Show in picker'} ${cli.label}`}
                                    checked={!hiddenClis.includes(cli.id)}
                                    disabled={settingsLoading || visibilitySaving}
                                    onChange={() => void toggleProvider(cli.id)}
                                  />
                                </label>
                              </div>
                            </SettingsRow>
                            {providerUpdateErrors[cli.id] && (
                              <details role="alert" className="px-4 pb-3 text-xs text-app-muted">
                                <summary>Update failed</summary>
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
                                    aria-label={
                                      language === 'es' ? 'Copiar comando' : 'Copy command'
                                    }
                                    onClick={() =>
                                      void navigator.clipboard
                                        .writeText(
                                          cli.id === 'claude' ? 'claude auth login' : 'codex login',
                                        )
                                        .catch((error: unknown) =>
                                          showToast(
                                            error instanceof Error
                                              ? error.message
                                              : 'Could not copy command',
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
                                Ollama
                              </span>
                            }
                            description={
                              <span className="inline-flex items-center gap-1.5">
                                <span
                                  aria-hidden
                                  className="size-1.5 rounded-full bg-emerald-500"
                                />
                                Local · {localProvider.models.length}{' '}
                                {language === 'es' ? 'modelo' : 'model'}
                                {localProvider.models.length === 1 ? '' : 's'}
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
                        {`${language === 'es' ? 'Disponibles' : 'Available'} (${available.length})`}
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
                              {language === 'es' ? 'Cómo instalar' : 'How to install'}
                            </a>
                          </div>
                        ))}
                      </div>
                    </details>
                  </>
                )
              })()}
            <SettingsGroup title={language === 'es' ? 'CLIs propios' : 'Custom CLIs'}>
              <div data-settings-anchor="executor-clis">
                {customClis.map((cli, index) => (
                  <React.Fragment key={index}>
                    <SettingsRow
                      label={cli.label || (language === 'es' ? 'Nuevo CLI' : 'New CLI')}
                      description={<span className="font-mono">{cli.command}</span>}
                    >
                      <span className="text-xs text-app-muted">
                        {cli.installed
                          ? language === 'es'
                            ? '● Instalado'
                            : '● Installed'
                          : language === 'es'
                            ? '○ No instalado'
                            : '○ Not installed'}
                      </span>
                      <Button
                        variant="ghost"
                        size="icon-compact"
                        aria-label={`${language === 'es' ? 'Editar' : 'Edit'} ${cli.label}`}
                        disabled={settingsLoading || !baseline}
                        onClick={() => setEditingCli(editingCli === index ? null : index)}
                      >
                        <Pencil />
                      </Button>
                      <button
                        type="button"
                        aria-label={`${language === 'es' ? 'Quitar' : 'Remove'} ${cli.label}`}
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
                            ['label', language === 'es' ? 'Nombre' : 'Name'],
                            ['id', 'ID'],
                            ['command', language === 'es' ? 'Comando' : 'Command'],
                            ['argsText', language === 'es' ? 'Argumentos' : 'Arguments'],
                            ['modelArgsText', language === 'es' ? 'Args de modelo' : 'Model args'],
                            ['modelsText', language === 'es' ? 'Modelos' : 'Models'],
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
                            {field === 'argsText' && (
                              <span>
                                {language === 'es' ? (
                                  <>
                                    Usa {'{prompt}'} donde va la tarea; sin {'{prompt}'} se envía
                                    por stdin.
                                  </>
                                ) : (
                                  <>
                                    Use {'{prompt}'} where the task goes; without {'{prompt}'} it is
                                    sent via stdin.
                                  </>
                                )}
                              </span>
                            )}
                            {field === 'modelArgsText' && (
                              <span>
                                {language === 'es'
                                  ? 'Opcional, uno por línea.'
                                  : 'Optional, one per line.'}
                              </span>
                            )}
                            {field === 'modelsText' && (
                              <span>
                                {language === 'es'
                                  ? 'Opcional, separados por coma.'
                                  : 'Optional, comma-separated.'}
                              </span>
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
                    {language === 'es' ? 'Agregar CLI' : 'Add CLI'}
                  </Button>
                </div>
              </div>
            </SettingsGroup>
          </SettingsPage>
        )}

        {/* SECTION: HEALTH */}
        {activeSection === 'health' &&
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
                            label={`${checks.length - failed.length} of ${checks.length} checks passed`}
                          />
                        ) : (
                          <span>{settingsError || 'Checking prerequisites…'}</span>
                        )}
                      </span>
                    }
                    description={
                      failed.length
                        ? failed.map((item) => `${item.label}: ${item.hint}`).join(' ')
                        : undefined
                    }
                  />
                ),
              },
              {
                attention: Boolean(health && !health.browser.available),
                node: (
                  <SettingsRow key="browser" label="Browser">
                    <div className="flex items-center gap-3">
                      {value(
                        !health
                          ? 'Checking…'
                          : health.browser.available
                            ? ({ chrome: 'Chrome', msedge: 'Edge', chromium: 'Chromium' } as const)[
                                health.browser.channel ?? 'chromium'
                              ]
                            : health.browser.install.state === 'running'
                              ? 'Installing…'
                              : health.browser.install.state === 'failed'
                                ? (health.browser.install.message ?? 'Missing')
                                : 'Missing',
                        Boolean(health && !health.browser.available),
                      )}
                      {health && !health.browser.available && (
                        <Button
                          variant="secondary"
                          size="compact"
                          disabled={health.browser.install.state === 'running'}
                          onClick={() => void installBrowserFromHealth()}
                        >
                          Install
                        </Button>
                      )}
                    </div>
                  </SettingsRow>
                ),
              },
              {
                attention: blocked > 0,
                node: (
                  <SettingsRow key="blocked" label="Blocked tasks">
                    <div className="flex items-center gap-3">
                      {value(
                        health
                          ? [
                              health.blockedTasks.filter((task) => task.status === 'paused').length
                                ? `${health.blockedTasks.filter((task) => task.status === 'paused').length} paused`
                                : '',
                              health.blockedTasks.filter((task) => task.status.startsWith('failed'))
                                .length
                                ? `${health.blockedTasks.filter((task) => task.status.startsWith('failed')).length} failed`
                                : '',
                            ]
                              .filter(Boolean)
                              .join(', ') || '0'
                          : '…',
                        blocked > 0,
                      )}
                      {blocked > 0 && view('View tasks', () => openTab('tasks'))}
                    </div>
                  </SettingsRow>
                ),
              },
              {
                attention: Boolean(pendingText),
                node: (
                  <SettingsRow key="pending" label="Pending review">
                    <div className="flex items-center gap-3">
                      {value(health ? pendingText || 'None' : '…', Boolean(pendingText))}
                      {pendingText && view('Review', () => openTab(pendingReviewTab(pending)))}
                    </div>
                  </SettingsRow>
                ),
              },
              {
                attention: false,
                node: (
                  <SettingsRow key="cost" label="Last 7 days cost">
                    <div className="flex items-center gap-3">
                      {health?.costLast7dPartial ? (
                        <Tooltip content="Some runs have no known price">
                          <button type="button" className="cursor-help">
                            {value(`At least $${cost.toFixed(2)}`)}
                          </button>
                        </Tooltip>
                      ) : (
                        value(health ? `$${cost.toFixed(2)}` : '…')
                      )}
                      {(cost > 0 || health?.costLast7dPartial) &&
                        view('View usage', () => setActiveSection('usage'))}
                    </div>
                  </SettingsRow>
                ),
              },
              {
                attention: false,
                node: (
                  <SettingsRow key="learnings" label="Recent learnings">
                    <div className="flex items-center gap-3">
                      {value(health ? String(learnings) : '…')}
                      {learnings > 0 && view('View instincts', () => openTab('instincts'))}
                    </div>
                  </SettingsRow>
                ),
              },
            ].sort((a, b) => Number(b.attention) - Number(a.attention))
            return (
              <SettingsPage title="Health">
                <SettingsGroup>{rows.map((row) => row.node)}</SettingsGroup>
              </SettingsPage>
            )
          })()}

        {/* SECTION: API & MODELS */}
        {activeSection === 'api_models' && (
          <SettingsPage title={language === 'es' ? 'Claves de API' : 'API keys'}>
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
                          {key.set ? 'Set' : 'Not set'}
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
                                aria-label={`${label} key`}
                                autoComplete="off"
                                placeholder="Paste secret key..."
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
                                Cancel
                              </Button>
                            </form>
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
                              {key.set ? 'Replace key' : 'Add key'}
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
                    <span>Ollama Local</span>
                    <span
                      className={`text-[10px] ${localProvider?.available ? 'text-app-success' : 'text-app-muted'}`}
                    >
                      {localProvider?.available ? 'Available' : 'Not responding'}
                    </span>
                  </span>
                }
                description={
                  localProvider?.models.length
                    ? `${localProvider.models.length} local model${localProvider.models.length === 1 ? '' : 's'} detected.`
                    : undefined
                }
              >
                <div data-settings-anchor="api-ollama-url">
                  <label htmlFor="ollama-url" className="sr-only">
                    Ollama URL
                  </label>
                  <input
                    id="ollama-url"
                    type="url"
                    onBlur={() => {
                      if (ollamaHost !== apiKeys.ollama.masked) void handleSaveOllama()
                    }}
                    value={ollamaHost}
                    placeholder="http://localhost:11434"
                    onChange={(e) => setOllamaHost(e.target.value)}
                    className="h-7 w-64 rounded-control border border-app bg-app-elevated px-2.5 font-mono text-xs text-app"
                  />
                </div>
              </SettingsRow>
            </SettingsGroup>
          </SettingsPage>
        )}

        {/* SECTION: MODEL ROUTING */}
        {activeSection === 'model_routing' && (
          <SettingsPage
            wide
            title={
              <Tooltip content={config?.source ? 'orchestos.config.yaml' : 'Defaults'}>
                <button type="button" className="cursor-help">
                  Model routing
                </button>
              </Tooltip>
            }
          >
            {routingCollapsed && (
              <div
                data-settings-anchor="routing-default"
                className="flex items-center justify-between gap-3 rounded-card border border-app bg-app-card p-3.5 text-xs"
              >
                <span className="text-[13px] font-medium text-app">All roles: chat agent</span>
                <Button variant="secondary" size="sm" onClick={() => setRoutingCustomize(true)}>
                  Customize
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
                      Assign {routingAgentName(suggestedCli ?? '')} to {empty} empty{' '}
                      {empty === 1 ? 'role' : 'roles'}
                    </Button>
                  )
                })()}
                <div className="rounded-card border border-app bg-app-card text-xs [&>*+*]:border-t [&>*+*]:[border-top-color:color-mix(in_srgb,var(--app-border)_50%,transparent)]">
                  <div
                    aria-hidden
                    className="grid grid-cols-[minmax(140px,1.2fr)_minmax(0,1fr)_minmax(0,1.5fr)_minmax(0,1fr)_40px] items-center gap-2 px-3 py-2 text-app-muted"
                  >
                    <span>Role</span>
                    <span className="px-2">Agent</span>
                    <span className="px-2">Model</span>
                    <span className="px-2">Effort</span>
                    <span>Color</span>
                  </div>
                  {(
                    [
                      ['orchestrator', 'Orchestrator', 'Chat, drafts and task splitting'],
                      ['executor', 'Executor · Mechanical', 'Specified tasks'],
                      ['executor_judgment', 'Executor · Judgment', 'Design and debugging'],
                      ['reviewer', 'Reviewer', 'QA (read-only)'],
                      ['auxiliary', 'Auxiliary', 'Diagnose and memory judge (read-only)'],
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
                        ? `${routingAgentName(assignment.agent)} default`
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
                            aria-label={`${label} agent`}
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
                                : 'Unassigned'}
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
                                Unassigned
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
                            aria-label={`${label} model`}
                            disabled={!agent}
                            onClick={() => {
                              setActiveComboboxRole(activeComboboxRole === key ? null : key)
                              setComboboxSearch('')
                            }}
                            className="w-full flex items-center justify-between gap-1 px-2 py-1 rounded-control border border-transparent hover:border-app focus-visible:border-app aria-expanded:border-app text-xs text-app text-left disabled:opacity-50"
                          >
                            <span className="truncate">{selectedName || 'Select model'}</span>
                            <ChevronDown className="w-3.5 h-3.5 text-app-muted" />
                          </button>
                          {activeComboboxRole === key && (
                            // biome-ignore lint/a11y/noNoninteractiveElementInteractions: Captura navegación y Escape de los controles del selector; dialog nativo cambiaría su comportamiento.
                            <div
                              role="dialog"
                              aria-label={`${label} model selector`}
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
                                placeholder="Filter models..."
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
                                <div className="px-2 py-2 text-app-muted">No models match</div>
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
                              aria-label={`${label} effort`}
                              aria-expanded={activeComboboxRole === `${key}-effort`}
                              onClick={() =>
                                setActiveComboboxRole(
                                  activeComboboxRole === `${key}-effort` ? null : `${key}-effort`,
                                )
                              }
                              className="w-full flex items-center justify-between gap-1 px-2 py-1 rounded-control border border-transparent hover:border-app focus-visible:border-app aria-expanded:border-app text-xs text-app text-left disabled:opacity-50"
                            >
                              <span>{assignment?.effort ?? 'Default effort'}</span>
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
                                    {effort || 'Default effort'}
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
                              {language === 'es'
                                ? 'No está en el catálogo de'
                                : 'Not in the catalog of'}{' '}
                              {routingAgentName(assignment.agent)}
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
                                Use {replacement}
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
                              Same agent and model as Executor: errors may correlate.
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
                <span>Task rules ({taskAgentRules.length})</span>
                <ChevronDown
                  className={`w-4 h-4 text-app-muted transition-transform ${isTaskModelTableOpen ? 'rotate-180' : ''}`}
                />
              </button>
              {isTaskModelTableOpen && (
                <div className="space-y-2 border-t border-[color:color-mix(in_srgb,var(--app-border)_50%,transparent)] p-3">
                  <p className="text-app-muted">The first matching rule wins.</p>
                  {taskAgentRules.map((rule, index) => (
                    <div
                      key={rule.localId}
                      data-routing-rule
                      data-draft={!validRule(rule) || undefined}
                      className={`grid grid-cols-1 sm:grid-cols-5 gap-2 items-center ${!validRule(rule) ? 'rounded-control border border-dashed border-app p-2' : ''}`}
                    >
                      {!validRule(rule) && (
                        <span className="text-xs text-app-muted sm:col-span-5">
                          {language === 'es' ? 'Borrador' : 'Draft'}
                        </span>
                      )}
                      <input
                        aria-label="output globs"
                        placeholder="output globs"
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
                        aria-label="skill"
                        placeholder="skill"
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
                          aria-label="rule agent"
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
                          aria-label="rule model"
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
                                ? 'CLI default'
                                : rule.agent === routingRoles.executor?.agent
                                  ? 'Executor model'
                                  : 'Model required'}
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
                                    ? 'Executor model'
                                    : 'Model required',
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
                            aria-label="rule effort"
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
                            <span className="truncate">{rule.cli_effort ?? 'Default effort'}</span>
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
                                  {effort || 'Default effort'}
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                        <button
                          type="button"
                          aria-label="Delete rule"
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
                    Add rule
                  </button>
                </div>
              )}
            </div>
            <SettingsGroup>
              <SettingsRow
                data-settings-anchor="permissions"
                label={language === 'es' ? 'Tareas creadas en el chat' : 'Tasks created in chat'}
              >
                <div data-permission-mode-control>
                  <SettingsSegmented
                    ariaLabel={
                      language === 'es' ? 'Tareas creadas en el chat' : 'Tasks created in chat'
                    }
                    value={config?.permissionMode ?? 'yolo'}
                    options={[
                      {
                        value: 'yolo',
                        label: language === 'es' ? 'Correr solas' : 'Run automatically',
                      },
                      {
                        value: 'manual',
                        label: language === 'es' ? 'Preguntar antes' : 'Ask first',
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
        {activeSection === 'executor' && (
          <SettingsPage title="Executor">
            <SettingsGroup>
              <SettingsRow
                data-settings-anchor="executor-mode"
                label="Mode"
                description="Choose single-shot execution or agentic loop"
              >
                <SettingsSegmented
                  ariaLabel="Mode"
                  value={apiMode}
                  options={[
                    { value: 'single-shot', label: 'Single-shot' },
                    { value: 'agentic', label: 'Agentic' },
                  ]}
                  onChange={(mode) => {
                    setApiMode(mode)
                  }}
                />
              </SettingsRow>
              {apiMode === 'agentic' && (
                <SettingsRow
                  data-settings-anchor="executor-iterations"
                  label="Max iterations"
                  description="Stop recursive tool calls after this threshold"
                >
                  <SettingsStepper
                    ariaLabel="iterations"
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
          <SettingsPage wide title="Usage">
            <UsageDashboard
              usage={usage}
              loading={usageLoading}
              error={usageError}
              language={language}
            />
          </SettingsPage>
        )}

        {activeSection === 'storage' && <StorageSettings />}

        {/* SECTION: DANGER ZONE (GLOBAL RESET) */}
        {activeSection === 'danger_zone' && (
          <SettingsPage title="Danger zone">
            <SettingsGroup>
              <SettingsRow
                data-settings-anchor="reset"
                label={`Reset ${browserProject?.name ?? 'project'}`}
                description="Deletes its runs and unverified instincts, and resets its tasks to pending. Config, skills, CONTEXT.md and memory stay."
              >
                <Button
                  variant="destructive"
                  size="compact"
                  className="border border-app"
                  onClick={() => setShowResetConfirm(true)}
                >
                  Reset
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

              {/* Sub-tabs: Tasks | Runs | Graph | Memory | Specs | Skills | Instincts | Plan */}
              <div className="flex items-center gap-1 overflow-x-auto">
                {(
                  [
                    { id: 'general', label: 'General', icon: SettingsIcon },
                    { id: 'tasks', label: 'Tasks', icon: Kanban },
                    { id: 'runs', label: 'Runs', icon: Activity },
                    { id: 'graph', label: 'Graph', icon: Layers },
                    { id: 'memory', label: 'Memory', icon: Brain },
                    { id: 'specs', label: 'Specs', icon: FileCheck },
                    { id: 'skills', label: 'Skills', icon: Blocks },
                    { id: 'instincts', label: 'Instincts', icon: Zap },
                    { id: 'plan', label: 'Plan', icon: Kanban },
                  ] as const
                ).map((tab) => {
                  const Icon = tab.icon
                  const isActive = activeProjectTab === tab.id
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      data-project-tab
                      onClick={() => {
                        setEvidenceRun(undefined)
                        setActiveProjectTab(tab.id)
                      }}
                      className={`inline-flex h-7 shrink-0 items-center gap-2 rounded-control px-2 text-[12.5px] font-medium transition-colors ${
                        isActive
                          ? 'bg-app-elevated text-app'
                          : 'text-app-muted hover:bg-app-elevated hover:text-app'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5" />
                      <span>{tab.label}</span>
                    </button>
                  )
                })}
              </div>
            </div>

            {/* Sub-tab view contents */}
            <div className="flex-1 flex flex-col overflow-y-auto">
              <div className="flex min-h-full shrink-0 flex-col">
                {(projectTabsLoading || projectTabsError) && (
                  <div
                    className={`px-4 py-2 text-xs ${projectTabsError ? 'text-app-error' : 'text-app-muted'}`}
                  >
                    {projectTabsError ?? 'Loading project data…'}
                  </div>
                )}
                {activeProjectTab === 'general' && purgingGeneralId !== selectedProject.id && (
                  <ProjectGeneralSettings
                    key={selectedProject.id}
                    project={selectedProject}
                    onUpdated={(project) => onProjectUpdated?.(project)}
                  />
                )}
                {/* TAB: Tasks */}
                {activeProjectTab === 'tasks' && (
                  <div data-tasks-tab className="px-6 py-4 space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="text-xs text-app-muted">{tasks.length} tasks</span>
                      {onRunNextTask &&
                        (canRunNextTask ? (
                          <Button variant="primary" size="compact" onClick={onRunNextTask}>
                            Run next task
                          </Button>
                        ) : (
                          <Tooltip
                            content={
                              taskRunBusy || tasks.some((task) => task.status === 'running')
                                ? 'A task is already running'
                                : 'No pending task is ready'
                            }
                          >
                            <span>
                              <Button variant="secondary" size="compact" disabled aria-disabled>
                                Run next task
                              </Button>
                            </span>
                          </Tooltip>
                        ))}
                    </div>

                    {taskError &&
                      tasks.length > 0 &&
                      !tasks.some((task) => task.retryReason === taskError) && (
                        <p className="text-xs text-app-error" role="alert">
                          {taskError}
                        </p>
                      )}
                    {onOpenTaskRouting && taskError && (
                      <button
                        type="button"
                        className="px-2 py-1.5 rounded-control border border-app text-app"
                        onClick={() => {
                          onOpenTaskRouting()
                          setActiveSection('model_routing')
                        }}
                      >
                        Model routing
                      </button>
                    )}
                    {tasks.length === 0 ? (
                      <EmptyState
                        icon={Kanban}
                        title={taskError ? 'Tasks unavailable' : 'No Tasks Defined'}
                        description={
                          taskError ||
                          'Tasks appear here when the orchestrator creates them from Chat.'
                        }
                      />
                    ) : (
                      groupTasks(tasks).map((group) => {
                        const visible =
                          group.id === 'done' && !showAllDone
                            ? group.tasks.slice(0, DONE_PREVIEW)
                            : group.tasks
                        return (
                          <section key={group.id} data-task-group={group.id}>
                            <h3 className="px-3 pb-1 text-xs font-medium text-app-muted">
                              {group.title} · {group.tasks.length}
                            </h3>
                            {visible.map((task) => {
                              const meta = [
                                task.assignedAgent || 'unassigned',
                                task.lastRunAt ? relativeTime(task.lastRunAt) : '',
                              ]
                              return (
                                <ListRow
                                  key={task.id}
                                  data-task-row=""
                                  data-task-id={task.id}
                                  selected={selectedTaskId === task.id}
                                  onOpen={() => setSelectedTaskId(task.id)}
                                  leading={
                                    <span
                                      className={`h-1.5 w-1.5 shrink-0 rounded-full ${TASK_STATUS_DOT[task.status] ?? 'bg-app-muted'}`}
                                    />
                                  }
                                  title={taskTitle(task)}
                                  subtitle={group.id === 'attention' ? taskReason(task) : undefined}
                                  meta={meta.filter(Boolean).join(' · ')}
                                  trailing={
                                    <>
                                      {group.id !== 'done' && (
                                        <span className="text-xs text-app-muted">
                                          {taskStatusLabel(task.status)}
                                        </span>
                                      )}
                                      {onRunTask && isTaskRunnable(task, tasks) && (
                                        <Button
                                          variant="ghost"
                                          size="compact"
                                          onClick={() => onRunTask(task.id)}
                                          disabled={taskRunBusy}
                                          aria-disabled={taskRunBusy}
                                          aria-label={`Run ${task.id}`}
                                        >
                                          {task.status === 'paused' ||
                                          task.status === 'failed_permanent'
                                            ? 'Resume'
                                            : 'Run'}
                                        </Button>
                                      )}
                                    </>
                                  }
                                />
                              )
                            })}
                            {visible.length < group.tasks.length && (
                              <Button
                                variant="ghost"
                                size="compact"
                                onClick={() => setShowAllDone(true)}
                              >
                                Show all ({group.tasks.length})
                              </Button>
                            )}
                          </section>
                        )
                      })
                    )}
                    {selectedTask && (
                      <TaskDetailPanel
                        task={selectedTask}
                        projectId={selectedProject.id}
                        run={runs.find((run) => run.id === selectedTask.runId)}
                        maxAttempts={TASK_MAX_ATTEMPTS}
                        busy={taskRunBusy}
                        onRun={
                          onRunTask && isTaskRunnable(selectedTask, tasks)
                            ? () => onRunTask(selectedTask.id)
                            : undefined
                        }
                        onClose={() => setSelectedTaskId(null)}
                        onViewRun={(run) => {
                          setSelectedTaskId(null)
                          setEvidenceRun(run)
                          setActiveProjectTab('runs')
                        }}
                      />
                    )}
                  </div>
                )}

                {/* TAB: Runs */}
                {activeProjectTab === 'runs' && (
                  <RunsEvidenceView
                    runs={
                      evidenceRun && !runs.some((run) => run.id === evidenceRun.id)
                        ? [...runs, evidenceRun]
                        : runs
                    }
                    error={runsError}
                    tasks={tasks}
                    initialRunId={evidenceRun?.id ?? initialRunId}
                  />
                )}

                {/* TAB: Graph */}
                {activeProjectTab === 'graph' &&
                  (projectContext ? (
                    <ContextView context={projectContext} />
                  ) : (
                    <div className="flex-1 flex items-center justify-center text-sm text-app-muted">
                      Loading project graph…
                    </div>
                  ))}

                {/* TAB: Memory */}
                {activeProjectTab === 'memory' && (
                  <MemoryView
                    memories={memories}
                    onResolveConflict={onResolveConflict || (() => {})}
                  />
                )}

                {/* TAB: Specs */}
                {activeProjectTab === 'specs' && (
                  <SpecsView
                    specs={specs}
                    onApproveSpec={onApproveSpec || (() => {})}
                    onDraftSpec={onDraftSpec || (() => {})}
                    onLintSpec={onLintSpec || (() => {})}
                  />
                )}

                {/* TAB: Skills */}
                {activeProjectTab === 'skills' && (
                  <SkillsView
                    skills={skills}
                    onAddLibrarySkill={onAddLibrarySkill}
                    onEnableLibrarySkill={onEnableLibrarySkill}
                    onSetLibrarySkillPhases={onSetLibrarySkillPhases}
                    onCompileSkill={onCompileSkill || (async () => ({ paths: [] }))}
                  />
                )}

                {/* TAB: Instincts */}
                {activeProjectTab === 'instincts' && (
                  <InstinctsView
                    instincts={instincts}
                    onApproveInstinct={onApproveInstinct || (() => {})}
                    onRejectInstinct={onRejectInstinct || (() => {})}
                    onSetInstinctStatus={onSetInstinctStatus}
                    onPreviewGraduation={onPreviewGraduation}
                    onGraduateInstinct={onGraduateInstinct}
                    onAddInstinct={onAddInstinct || (() => {})}
                    onUpdateInstinct={onUpdateInstinct}
                  />
                )}

                {/* TAB: Plan */}
                {activeProjectTab === 'plan' && (
                  <PlanBoardView
                    tasks={tasks}
                    projectId={selectedProject?.id ?? activeProjectId}
                    onRunTask={onRunTask || (() => {})}
                    onExplainTask={onExplainTask || (() => {})}
                  />
                )}
              </div>

              {/* DANGER ZONE AT THE BOTTOM OF THE PROJECT SETTINGS */}
              <div data-danger-zone className="px-6 pb-6 pt-4">
                <SettingsGroup
                  title={<span className="text-app-error">Zona de peligro (Danger Zone)</span>}
                >
                  <div className="space-y-3 p-4">
                    <p className="text-xs leading-relaxed text-app-muted">
                      Borra permanentemente los datos de este proyecto guardados en SQLite. No borra
                      la carpeta del proyecto.
                    </p>
                    <Button
                      variant="destructive"
                      size="compact"
                      leadingIcon={Trash2}
                      onClick={() => setShowPurgeConfirm(true)}
                    >
                      Borrar definitivamente los datos del proyecto
                    </Button>
                  </div>
                </SettingsGroup>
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
              <span>Confirm Data Purge</span>
            </div>
            <p className="text-app-muted leading-relaxed">
              This deletes the project's SQLite data. It does not delete the project folder.
            </p>
            <div className="flex justify-end gap-2 pt-2 border-t border-app">
              <button
                type="button"
                onClick={() => setShowPurgeConfirm(false)}
                className="px-3 py-1.5 rounded-control text-app-muted hover:text-app hover:bg-app-elevated"
              >
                Cancel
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
                Yes, Purge Permanently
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
              <span>{`Reset ${browserProject?.name ?? 'project'}`}</span>
            </div>
            <p className="text-app-muted leading-relaxed">
              Deletes the runs and unverified instincts of{' '}
              <strong className="text-app">{browserProject?.name}</strong>, and resets its tasks to
              pending. Config, skills, CONTEXT.md and memory stay.
            </p>
            <div className="flex justify-end gap-2 pt-2 border-t border-app">
              <button
                type="button"
                onClick={() => setShowResetConfirm(false)}
                className="px-3 py-1.5 rounded-control text-app-muted hover:text-app hover:bg-app-elevated"
              >
                Cancel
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
                      showSaveSuccess('OrchestOS reset completed')
                    })
                    .catch((error: unknown) =>
                      showToast(error instanceof Error ? error.message : 'Reset failed', 'error'),
                    )
                }}
                className="px-3 py-1.5 rounded-control bg-rose-600 hover:bg-rose-500 text-white font-bold"
              >
                Confirm Reset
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
