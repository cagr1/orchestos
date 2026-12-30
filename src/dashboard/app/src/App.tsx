import { MessageSquare, PanelLeftOpen, PanelRight } from 'lucide-react'
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import { flushSync } from 'react-dom'
import { Tooltip, TooltipProvider } from '@/components/ui/tooltip'
import type { TaskClass } from '../../../router/classify'
import {
  archiveSession,
  attachTurnDetails,
  type ChatActivityRow,
  type ChatMessageRow,
  commitAndRunProjectTask,
  createSession,
  deleteProjectTask,
  deleteSession,
  getProjectTasks,
  getSessionMessages,
  getTimeline,
  listArchivedSessions,
  listChatActivity,
  listSessions,
  mapMessage,
  newChatProjectId,
  type ProjectTaskRow,
  renameSession,
  restoreSession,
  runProjectTask,
  sendMessage,
  stopActiveChatTurn as stopActiveChatSession,
  type TimelineResponse,
} from './api/chat'
import { getProjectContext } from './api/project'
import {
  chooseProject,
  deleteProject,
  listProjects,
  purgeProjectData,
  savePreviewUrl,
} from './api/projects'
import {
  addInstinct,
  addLibrarySkill,
  approveInstinct,
  enableSkill,
  explainTask,
  findLibrarySkills,
  graduateInstinct,
  listInstincts,
  listSkills,
  previewGraduation,
  rejectInstinct,
  removeLibrarySkill,
  setInstinctStatus,
  setLibrarySkillPhases,
  updateInstinct,
} from './api/projectTabs'
import { getRunApprovals, listRuns, type PendingApproval } from './api/runs'
import { pollProjectAndThreadTasks } from './api/taskPolling'
import {
  applyTask,
  decideTaskPollAction,
  getRunnableTask,
  listTasks,
  resolveTaskReportPoll,
  runTask,
  TaskRunError,
} from './api/tasks'
import { mergeOptimisticAttachments } from './components/chat/mergeAttachments'
import { OrchestChatView } from './components/chat/OrchestChatView'
import {
  AgentStatusIcon,
  agentIndicator,
  updateUnseenSessions,
} from './components/common/AgentStatusIcon'
import { CloneProjectDialog } from './components/common/CloneProjectDialog'
import { CommandPalette } from './components/common/CommandPalette'
import { ConfirmDialog } from './components/common/ConfirmDialog'
import type { ProjectAddAction } from './components/common/ProjectAddButton'
import { ResizableAside, ResizeSeparator } from './components/common/ResizableAside'
import { addToChatTarget } from './components/dev/add-to-chat-target'
import { BrowserNoteChip } from './components/dev/BrowserNoteChip'
import {
  addPick,
  cancelNote,
  cancelPicks,
  markMissing,
  pickUrl,
  prepareNotes,
  queuePicks,
  removePicks,
  type StagedPick,
  saveNote,
  settlePicks,
  visiblePicks,
} from './components/dev/browser-picks'
import { DevDiffPanel } from './components/dev/DevDiffPanel'
import { DevFilePanel } from './components/dev/DevFilePanel'
import { DevPreviewPanel } from './components/dev/DevPreviewPanel'
import { DevSessionTabs } from './components/dev/DevSessionTabs'
import { DevToolTabs } from './components/dev/DevToolTabs'
import { DiscardChangesModal } from './components/dev/DiscardChangesModal'
import {
  type BrowserPick,
  samePage,
  siteCount,
  visibleFeedback,
} from './components/dev/design-feedback'
import {
  type BrowserComposerPlacement,
  browserComposerPlacement,
  type DevBrowserLayout,
  type DevTool,
  type DevToolItem,
  devBrowserKey,
  devBrowserLayoutKey,
  devToolSelectionsKey,
  devWorkTabId,
  type InspectorSection,
  isInspectorSection,
  readDevBrowserLayouts,
  readDevBrowserState,
  readDevToolSelections,
} from './components/dev/dev-browser'
import {
  dirtyPaths,
  drop,
  getSnapshot,
  hasDirtyBuffers,
  isDirty,
  subscribe,
} from './components/dev/file-buffers'
import { openFileTab, openPathTab } from './components/dev/file-tabs'
import { GoToFileDialog } from './components/dev/GoToFileDialog'
import { OpenCodeTerminal } from './components/dev/OpenCodeTerminal'
import { type HistorySession, OrcaRightInspector } from './components/dev/OrcaRightInspector'
import { OrchestDevWorkspace } from './components/dev/OrchestDevWorkspace'
import { announcePreviewTab, showServerTab } from './components/dev/preview-tabs'
import {
  closeSessionTab,
  convertNewTab,
  type DevTab,
  emptySessionTabs,
  openNewTab,
  openSessionTab,
  persistedDevTabs,
  readSessionTabs,
  refreshSessionTabs,
  restoreSessionTabs,
  SESSION_TABS_KEY,
  visibleSessionTabs,
} from './components/dev/session-tabs'
import { DashboardUpdatesEntry } from './components/layout/DashboardUpdatesEntry'
import type { DevServer } from './components/layout/DevServersEntry'
import { ShellHeader } from './components/layout/ShellHeader'
import { ShellSidebar } from './components/layout/ShellSidebar'
import { ShellStatusBar } from './components/layout/ShellStatusBar'
import { SlidePane } from './components/layout/SlidePane'
import { openWhenBelow } from './components/layout/terminal-dock'
import { useDevGeometry } from './components/layout/useDevGeometry'
import { useTerminalDock } from './components/layout/useTerminalDock'
import {
  OrchestSettingsView,
  type ProjectSubTab,
  type SettingsSection,
} from './components/settings/OrchestSettingsView'
import { FileLinksContext } from './components/thread/fileLinks'
import {
  buildTaskCards,
  projectsWithApprovals,
  threadsWithApprovals,
} from './components/thread/taskCards'
import { WorkView } from './components/work/WorkView'
import type { WorkTabView } from './components/work/work-views'
import {
  SESSION_POLL_INTERVAL_MS,
  useAttentionNotifications,
} from './hooks/useAttentionNotifications'
import { stopActiveChatTurn } from './hooks/useStopChatTurn'
import { useUserProfile } from './hooks/useUserProfile'
import {
  readAppearanceSettings,
  resetScale,
  stepScale,
  useAppearanceSettings,
  writeAppearanceSettings,
} from './lib/appearance-settings'
import {
  type ComposerMessageContext,
  discardChatQueue,
  queueDevSessionMessage,
  writeChatQueue,
} from './lib/chat-queue'
import { readChatSettings, writeChatSettings } from './lib/chat-settings'
import { moveComposerDraft, moveComposerEffort } from './lib/composer-drafts'
import {
  type CommandId,
  KEYBINDINGS,
  reachesAppFromTerminal,
  useKeybindings,
} from './lib/keybindings'
import { activeAfterLoad, mergeLoadedThreads, threadPendingForSend } from './lib/merge-threads'
import type {
  AppMode,
  ChatAttachment,
  ChatThread,
  InstinctItem,
  NavigationTab,
  ProjectContext,
  ProjectItem,
  RunItem,
  SessionStatus,
  SkillItem,
  TaskItem,
} from './types/orchestos'

export default function App() {
  useKeybindings()
  const profile = useUserProfile()
  const { codes } = profile
  const showCodeTools = codes !== false
  const { uiScale } = useAppearanceSettings()
  const [theme, setTheme] = useState<string>(() => {
    try {
      return localStorage.getItem('orchestos-theme') || 'orchestos'
    } catch {
      return 'orchestos'
    }
  })
  const [mode, setMode] = useState<AppMode>('chat')
  const [previousMode, setPreviousMode] = useState<AppMode>('chat')
  const [browserTabsSlot, setBrowserTabsSlot] = useState<HTMLElement | null>(null)
  const modeRef = useRef(mode)
  modeRef.current = mode
  // Tras esperar la red solo se cambia de vista si el usuario sigue donde estaba.
  const switchModeLater = () => {
    const from = modeRef.current
    return (next: AppMode) => {
      if (modeRef.current === from) setMode(next)
      else if (modeRef.current === 'settings') setPreviousMode(next)
    }
  }

  const [isCommandPaletteOpen, setIsCommandPaletteOpen] = useState<boolean>(false)
  const [isGoToFileOpen, setIsGoToFileOpen] = useState(false)
  const [newChatSignal, setNewChatSignal] = useState(0)
  const [settingsSearchSignal, setSettingsSearchSignal] = useState(0)
  const [isLeftSidebarOpen, setIsLeftSidebarOpen] = useState<boolean>(true)

  // Projects state
  const [projects, setProjects] = useState<ProjectItem[]>([])
  const [deletingProjectIds, setDeletingProjectIds] = useState<Set<string>>(() => new Set())
  const [activeProjectId, setActiveProjectId] = useState<string>('')
  const [inspectors, setInspectors] = useState<Record<string, boolean>>({})
  const isRightInspectorOpen = inspectors[activeProjectId] ?? true
  const currentProject = projects.find((project) => project.id === activeProjectId) || projects[0]
  const currentProjectId = currentProject?.id
  const [diffRevision, setDiffRevision] = useState(0)
  const [rightWorkspaces, setRightWorkspaces] = useState(readDevBrowserState)
  const rightWorkspaceOpen = rightWorkspaces[activeProjectId] ?? false
  const [devBrowserLayouts, setDevBrowserLayouts] = useState(readDevBrowserLayouts)
  const devLayout = rightWorkspaceOpen ? (devBrowserLayouts[activeProjectId] ?? 'split') : 'chat'
  const [devTools, setDevTools] = useState(readDevToolSelections)
  const projectTool = devTools[activeProjectId]
  const terminalDock = useTerminalDock(uiScale)
  const terminalBelow = showCodeTools && terminalDock.below
  const rightTool = rightWorkspaceOpen
    ? showCodeTools
      ? terminalBelow && projectTool === 'terminal'
        ? 'files'
        : (projectTool ?? 'browser')
      : 'browser'
    : showCodeTools && isRightInspectorOpen
      ? 'files'
      : null
  const [inspectorSections, setInspectorSections] = useState<Record<string, InspectorSection>>({})
  const rightItem =
    rightTool === 'files' ? (inspectorSections[activeProjectId] ?? 'files') : rightTool
  const [visitedDevProjects, setVisitedDevProjects] = useState<Set<string>>(() => new Set())
  const devProjectIds = new Set(visitedDevProjects)
  if (currentProjectId) devProjectIds.add(currentProjectId)
  const devMounted = mode === 'dev' || (mode === 'settings' && previousMode === 'dev')
  const [browserNavOpen, setBrowserNavOpen] = useState(false)
  const [overlayNavOpen, setOverlayNavOpen] = useState(false)
  const geometry = useDevGeometry(uiScale, {
    dev: devMounted,
    navOpen:
      mode !== 'settings' &&
      (mode === 'dev' && devLayout === 'browser' ? browserNavOpen : isLeftSidebarOpen),
    mode:
      devMounted && devLayout !== 'chat'
        ? devLayout
        : mode === 'dev' && showCodeTools && currentProject && isRightInspectorOpen
          ? 'inspector'
          : 'thread',
    inspector: rightTool === 'files',
  })
  const compactBrowser = geometry.mode === 'compactBrowser'
  const browserOnly = geometry.mode === 'browser' || compactBrowser
  const navOverlay = mode === 'dev' && geometry.autoCollapseNav
  const navOpen = geometry.nav > 0 || (navOverlay && overlayNavOpen)
  const rightVisible = mode === 'dev' && geometry.right > 0
  // Una terminal abierta sigue viva aunque se mire otra herramienta u otro proyecto.
  const [openTerminals, setOpenTerminals] = useState<Set<string>>(() => new Set())
  const terminalBelowOpen =
    terminalBelow && devMounted && !!currentProjectId && !!terminalDock.open[currentProjectId]
  const terminalVisible = terminalBelowOpen || (rightVisible && rightTool === 'terminal')
  useEffect(() => {
    if (!terminalVisible || !currentProjectId) return
    setOpenTerminals((open) =>
      open.has(currentProjectId) ? open : new Set(open).add(currentProjectId),
    )
  }, [terminalVisible, currentProjectId])
  useEffect(() => {
    if (!devMounted || !currentProjectId || visitedDevProjects.has(currentProjectId)) return
    setVisitedDevProjects((visited) => new Set(visited).add(currentProjectId))
  }, [devMounted, currentProjectId, visitedDevProjects])
  useEffect(() => {
    if (!navOverlay) setOverlayNavOpen(false)
  }, [navOverlay])
  const toggleNavigation = () => {
    if (navOverlay) setOverlayNavOpen((open) => !open)
    else if (mode === 'dev' && browserOnly) setBrowserNavOpen((open) => !open)
    else setIsLeftSidebarOpen((open) => !open)
  }
  const setInspectorOpen = (open: boolean) =>
    setInspectors((current) => ({ ...current, [activeProjectId]: open }))
  const lastRightTool = useRef(new Map<string, DevToolItem>())
  const beforeTerminal = useRef(new Map<string, DevToolItem | null>())
  const [previewTargets, setPreviewTargets] = useState<Record<string, string>>({})
  const [browserPicks, setBrowserPicks] = useState<Record<string, StagedPick[]>>({})
  const reselectId = useRef<string | undefined>(undefined)
  // A ref besides the state: a drawing arrives after the click, with the closures of then.
  const noteEditRef = useRef<{ projectId: string; id: string } | null>(null)
  const noteText = useRef('')
  const [noteEdit, setNoteEditState] = useState<{ projectId: string; id: string } | null>(null)
  const setNoteEdit = (next: { projectId: string; id: string } | null) => {
    noteEditRef.current = next
    setNoteEditState(next)
  }
  const changeProjectPicks = (projectId: string, change: (list: StagedPick[]) => StagedPick[]) =>
    setBrowserPicks((picks) => ({ ...picks, [projectId]: change(picks[projectId] ?? []) }))
  /** Saves the note being written, if any. */
  const commitNote = () => {
    const open = noteEditRef.current
    if (!open) return
    const text = noteText.current
    changeProjectPicks(open.projectId, (list) => saveNote(list, open.id, text))
  }
  const [browserEditors, setBrowserEditors] = useState<Record<string, boolean>>({})
  const browserEditorOpen =
    browserOnly && rightTool === 'browser' && !!browserEditors[activeProjectId]
  const [composerPlacement, setComposerPlacement] = useState<BrowserComposerPlacement>('bottom')
  const [composerSpace, setComposerSpace] = useState(0)
  const [composerCover, setComposerCover] = useState(0)
  const settingsReturnFocus = useRef<HTMLElement | null>(null)
  // Ver el trabajo de otro proyecto no cambia dónde estaba el usuario.
  const settingsReturnProject = useRef<string | null>(null)
  const rightPanelReturnFocus = useRef(new Map<string, HTMLElement>())
  const devWorkPanel = useRef<HTMLDivElement>(null)
  const devBrowserPanel = useRef<HTMLDivElement>(null)
  useEffect(() => {
    try {
      for (const [id, open] of Object.entries(rightWorkspaces)) {
        localStorage.setItem(devBrowserKey(id), open ? '1' : '0')
      }
    } catch {
      /* Storage may be disabled. */
    }
  }, [rightWorkspaces])
  useEffect(() => {
    try {
      for (const [id, layout] of Object.entries(devBrowserLayouts))
        localStorage.setItem(devBrowserLayoutKey(id), layout)
    } catch {
      /* Storage may be disabled. */
    }
  }, [devBrowserLayouts])
  useEffect(() => {
    try {
      localStorage.setItem(devToolSelectionsKey, JSON.stringify(devTools))
    } catch {
      /* Storage may be disabled. */
    }
  }, [devTools])
  const [devTabs, setDevTabs] = useState(readSessionTabs)
  useSyncExternalStore(subscribe, getSnapshot)
  const dirtyFileTabs = new Set([...dirtyPaths(activeProjectId)].map((path) => `file:${path}`))
  const [discardTab, setDiscardTab] = useState<{ projectId: string; path: string } | null>(null)
  const [closeRunning, setCloseRunning] = useState<{ projectId: string; id: string } | null>(null)
  useEffect(() => {
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (!hasDirtyBuffers()) return
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', beforeUnload)
    return () => window.removeEventListener('beforeunload', beforeUnload)
  }, [])
  const activeDevTabs = visibleSessionTabs(devTabs[activeProjectId] ?? emptySessionTabs(), codes)
  const activeDevTab = activeDevTabs.tabs.find((tab) => tab.id === activeDevTabs.activeId)
  const activeAgentId = activeDevTab?.type === 'session' ? activeDevTab.id : null
  const projectPicks = visiblePicks(browserPicks[activeProjectId] ?? [], activeAgentId)
  const handleOpenFile = (path: string, { pin }: { pin: boolean }) => {
    if (!showCodeTools) return
    if (browserOnly) handleDevLayoutChangeWithoutFocus('split')
    updateDevTabs(activeProjectId, (tabs) => openFileTab(tabs, path, pin))
  }
  const updateDevTabs = (
    projectId: string,
    update: (
      tabs: import('./components/dev/session-tabs').SessionTabs,
    ) => import('./components/dev/session-tabs').SessionTabs,
  ) => {
    setDevTabs((current) => ({
      ...current,
      [projectId]: update({
        ...(current[projectId] ?? emptySessionTabs()),
        tabs: (current[projectId]?.tabs ?? []).map((tab) =>
          tab.type === 'file' && isDirty(projectId, tab.path) ? { ...tab, pinned: true } : tab,
        ),
      }),
    }))
  }
  useEffect(() => {
    try {
      localStorage.setItem(
        SESSION_TABS_KEY,
        JSON.stringify(
          Object.fromEntries(
            Object.entries(devTabs).map(([id, tabs]) => [id, persistedDevTabs(tabs)]),
          ),
        ),
      )
    } catch {
      /* Storage unavailable. */
    }
  }, [devTabs])
  useEffect(() => {
    if (!projects.length) return
    setDevTabs((current) =>
      Object.fromEntries(
        projects.map((project) => [
          project.id,
          (() => {
            const live = current[project.id]
            const restored = refreshSessionTabs(
              live,
              project.agents.map((agent) => agent.id),
              (() => {
                try {
                  const last = JSON.parse(localStorage.getItem('orchestos-last-dev') || 'null')
                  return last?.projectId === project.id ? last.sessionId : undefined
                } catch {
                  return undefined
                }
              })(),
            )
            if (!live?.tabs.some((tab) => tab.type === 'process')) return restored
            const tabs = live.tabs.filter(
              (tab) => tab.type === 'process' || restored.tabs.some((item) => item.id === tab.id),
            )
            return {
              tabs,
              activeId: tabs.find((tab) => tab.id === live.activeId)?.id ?? tabs[0]?.id ?? null,
            }
          })(),
        ]),
      ),
    )
  }, [projects])
  const [sessionStatus, setSessionStatus] = useState<SessionStatus | null>(() => {
    try {
      const cached = localStorage.getItem('orchestos-session-status')
      return cached ? (JSON.parse(cached) as SessionStatus) : null
    } catch {
      return null
    }
  })
  const [refreshingUsage, setRefreshingUsage] = useState(false)
  const usageAbortRef = useRef<AbortController | null>(null)
  const [historySessions, setHistorySessions] = useState<HistorySession[]>([])
  const [projectError, setProjectError] = useState<string | null>(null)

  // Settings deep-link state
  const [settingsSection, setSettingsSection] = useState<SettingsSection>('general')
  const [settingsProjectTab, setSettingsProjectTab] = useState<ProjectSubTab>('general')
  const [language, setLanguage] = useState<'en' | 'es'>(() => {
    try {
      return (localStorage.getItem('orchestos-language') as 'en' | 'es' | null) || 'en'
    } catch {
      return 'en'
    }
  })

  useEffect(() => {
    localStorage.setItem('orchestos-theme', theme)
    // USO.13 — menús y tooltips van por portal a <body>, fuera del div con data-theme: el tema va también en <html>.
    document.documentElement.setAttribute('data-theme', theme)
  }, [theme])
  useEffect(() => {
    localStorage.setItem('orchestos-language', language)
  }, [language])

  // Core OrchestOS entities state
  const [tasks, setTasks] = useState<TaskItem[]>([])
  const [threadTasks, setThreadTasks] = useState<{
    projectId: string | null | undefined
    tasks: TaskItem[]
  } | null>(null)
  const [approvals, setApprovals] = useState<{
    projectId: string | null | undefined
    byRun: Record<string, PendingApproval[]>
  } | null>(null)
  const [taskError, setTaskError] = useState<string | null>(null)
  const [taskRunError, setTaskRunError] = useState<{ message: string; code?: string } | null>(null)
  const [runningTaskId, setRunningTaskId] = useState<string | null>(null)
  const [evidenceRunId, setEvidenceRunId] = useState<string | undefined>()
  const [runs, setRuns] = useState<RunItem[]>([])
  const [runsProject, setRunsProject] = useState<string>()
  const [workRequest, setWorkRequest] = useState(0)
  // La pestaña de trabajo que Settings tiene a la vista ('' si es otra).
  const [shownWork, setShownWork] = useState<WorkTabView | ''>('')
  // Abrirla o cambiar de vista vuelve a leer; un run nuevo llega con el cambio de su tarea.
  const workRead = mode === 'settings' && shownWork ? `${shownWork}:${workRequest}` : ''
  const workRuns = workRead && tasks.map((task) => `${task.status}:${task.runId}`).join()
  const [runsError, setRunsError] = useState<string | null>(null)
  const [projectContext, setProjectContext] = useState<ProjectContext | null>(null)
  const [projectContextError, setProjectContextError] = useState<string | null>(null)
  const [instincts, setInstincts] = useState<InstinctItem[]>([])
  const [threads, setThreads] = useState<ChatThread[]>([])
  const [attentionSessionsProject, setAttentionSessionsProject] = useState<string | null>()
  const [attentionTasksProject, setAttentionTasksProject] = useState<string>()
  const [scopedRunningIds, setRunningSessionIds] = useState<Set<string>>(() => new Set())
  const [scopedDelegatingIds, setDelegatingSessionIds] = useState<Set<string>>(() => new Set())
  const [projectActivity, setProjectActivity] = useState<ChatActivityRow[]>([])
  const sessionProjectIds = useRef(new Map<string, string>())
  const locallyRunningSessionIds = useRef(new Set<string>())
  const { runningSessionIds, delegatingSessionIds } = useMemo(() => {
    const inScope = (id: string) => {
      const projectId = sessionProjectIds.current.get(id)
      return (
        !projectId || projectId === currentProjectId || locallyRunningSessionIds.current.has(id)
      )
    }
    const runningSessionIds = new Set([...scopedRunningIds].filter(inScope))
    const delegatingSessionIds = new Set([...scopedDelegatingIds].filter(inScope))
    for (const session of projectActivity) {
      if (session.running) runningSessionIds.add(session.id)
      if (session.delegating) delegatingSessionIds.add(session.id)
    }
    return { runningSessionIds, delegatingSessionIds }
  }, [currentProjectId, projectActivity, scopedDelegatingIds, scopedRunningIds])
  const turnApprovals = useMemo(
    () =>
      new Map(
        projectActivity.flatMap((session) =>
          session.approvals?.length ? [[session.id, session.approvals] as const] : [],
        ),
      ),
    [projectActivity],
  )
  const previousRunningSessionIds = useRef(runningSessionIds)
  const [unseenSessionIds, setUnseenSessionIds] = useState<ReadonlySet<string>>(() => {
    try {
      const stored: unknown = JSON.parse(localStorage.getItem('orchestos-unseen-sessions') ?? '[]')
      if (Array.isArray(stored)) return new Set(stored.filter((id) => typeof id === 'string'))
    } catch {
      /* Storage may be disabled. */
    }
    return new Set()
  })
  const closeDevTab = (projectId: string, id: string) => {
    if (id.startsWith('file:') && isDirty(projectId, id.slice(5))) {
      setDiscardTab({ projectId, path: id.slice(5) })
      return
    }
    if (id.startsWith('file:')) drop(projectId, id.slice(5))
    if (!id.startsWith('file:') && runningSessionIds.has(id)) {
      const preference = readChatSettings().closeRunningTab
      if (preference === 'stop') void stopActiveChatSession(id, projectId)
      else if (preference === 'ask') {
        setCloseRunning({ projectId, id })
        return
      }
    }
    updateDevTabs(projectId, (tabs) => closeSessionTab(tabs, id))
  }
  const failedSessionIds = useRef(new Set<string>())
  const [seenFailureIds, setSeenFailureIds] = useState(() => new Set<string>())
  const syncSessionActivity = useCallback((sessions: ChatThread[]) => {
    for (const session of sessions)
      if (session.projectId) sessionProjectIds.current.set(session.id, session.projectId)
    setRunningSessionIds((current) => {
      const next = new Set(current)
      for (const session of sessions) {
        if (session.running) next.add(session.id)
        else if (!locallyRunningSessionIds.current.has(session.id)) next.delete(session.id)
      }
      return next
    })
    setDelegatingSessionIds((current) => {
      const next = new Set(current)
      for (const session of sessions) {
        if (session.delegating) next.add(session.id)
        else next.delete(session.id)
      }
      return next
    })
  }, [])
  useEffect(() => {
    let disposed = false
    let polling = false
    const poll = async () => {
      if (polling) return
      polling = true
      try {
        const activity = await listChatActivity()
        if (disposed) return
        for (const session of activity) sessionProjectIds.current.set(session.id, session.projectId)
        setProjectActivity(activity)
      } catch {
        // A failed read is not a completion transition.
      } finally {
        polling = false
      }
    }
    void poll()
    const timer = window.setInterval(() => void poll(), SESSION_POLL_INTERVAL_MS)
    return () => {
      disposed = true
      window.clearInterval(timer)
    }
  }, [])
  // Sube en cada envío local; settleChatTurn descarta lecturas que empezaron antes.
  const localSendGeneration = useRef<Map<string, number>>(new Map())
  const handleDevTimelinePending = useCallback((sessionId: string, pending: boolean) => {
    if (pending || locallyRunningSessionIds.current.has(sessionId)) return
    setRunningSessionIds((current) => {
      if (!current.has(sessionId)) return current
      const next = new Set(current)
      next.delete(sessionId)
      return next
    })
  }, [])
  const [skills, setSkills] = useState<SkillItem[]>([])
  const [projectTabsLoading, setProjectTabsLoading] = useState(false)
  const [projectTabsError, setProjectTabsError] = useState<string | null>(null)
  const [activeThreadId, setActiveThreadId] = useState<string>('')
  const threadsRef = useRef<ChatThread[]>([])
  const pendingNewChat = useRef<Promise<ChatThread | null> | null>(null)
  const pendingDevAgent = useRef<Promise<ChatThread | null> | null>(null)
  useEffect(() => {
    if (mode === 'dev') setActiveThreadId(activeAgentId || '')
  }, [mode, activeAgentId])
  threadsRef.current = threads
  const reportedTaskIds = useRef(new Set<string>())
  const completedTaskPollAttempts = useRef(new Map<string, number>())
  const seenRunningTaskIds = useRef(new Set<string>())
  const projectHydrationControllers = useRef(new Map<string, Set<AbortController>>())
  const projectHydrationReads = useRef(new Map<string, Set<Promise<unknown>>>())
  const purgingProjectIds = useRef(new Set<string>())

  const abortProjectHydrations = async (projectId: string) => {
    for (const controller of projectHydrationControllers.current.get(projectId) ?? []) {
      controller.abort()
    }
    projectHydrationControllers.current.delete(projectId)
    const pendingReads = [...(projectHydrationReads.current.get(projectId) ?? [])]
    await Promise.allSettled(pendingReads)
    projectHydrationReads.current.delete(projectId)
  }

  // El servidor no persiste adjuntos: se recuerdan por sesión para devolverlos al mensaje al recargar.
  const sentAttachments = useRef(
    new Map<string, Array<{ content: string; attachments: ChatAttachment[] }>>(),
  )

  const loadThreadMessagesRaw = useCallback(
    async (sessionId: string, projectId?: string | null, onIncomplete?: () => void) => {
      if (projectId && purgingProjectIds.current.has(projectId)) return []
      const controller = new AbortController()
      if (projectId) {
        const controllers = projectHydrationControllers.current.get(projectId) ?? new Set()
        controllers.add(controller)
        projectHydrationControllers.current.set(projectId, controllers)
      }
      let settled: [
        PromiseSettledResult<ChatMessageRow[]>,
        PromiseSettledResult<TimelineResponse>,
        PromiseSettledResult<ProjectTaskRow[]>,
      ]
      try {
        const reads = Promise.allSettled([
          getSessionMessages(sessionId, projectId ?? null, controller.signal),
          getTimeline(sessionId, projectId ?? null, controller.signal),
          getProjectTasks(projectId, controller.signal),
        ])
        if (projectId) {
          const pending = projectHydrationReads.current.get(projectId) ?? new Set()
          pending.add(reads)
          projectHydrationReads.current.set(projectId, pending)
        }
        try {
          settled = await reads
        } finally {
          if (projectId) {
            const pending = projectHydrationReads.current.get(projectId)
            pending?.delete(reads)
            if (pending?.size === 0) projectHydrationReads.current.delete(projectId)
          }
        }
      } finally {
        if (projectId) {
          const controllers = projectHydrationControllers.current.get(projectId)
          controllers?.delete(controller)
          if (controllers?.size === 0) projectHydrationControllers.current.delete(projectId)
        }
      }
      if (controller.signal.aborted) {
        onIncomplete?.()
        return []
      }
      const [messagesResult, timelineResult, tasksResult] = settled
      if (messagesResult.status !== 'fulfilled') throw messagesResult.reason
      const rows = messagesResult.value
      const baseMessages = rows.map(mapMessage)
      if (timelineResult.status !== 'fulfilled' || tasksResult.status !== 'fulfilled') {
        onIncomplete?.()
        return baseMessages
      }
      const detailed = attachTurnDetails(baseMessages, rows, timelineResult.value)
      const pendingTasks = new Map(
        tasksResult.value
          .filter((task) => task.status === 'pending')
          .map((task) => [task.id, task]),
      )
      const taskById = new Map(tasksResult.value.map((task) => [task.id, task]))
      return detailed.map((named) => {
        const row = rows.find((candidate) => String(candidate.id) === named.id)
        let message = named
        if (row?.taskId) {
          const known = taskById.get(row.taskId)
          const hasLaterReport = rows.some(
            (other) => other.taskId === row.taskId && other.taskReport && other.id > row.id,
          )
          message = {
            ...named,
            taskDescription: known?.description,
            ...(!known && !hasLaterReport && !named.taskReport ? { taskDeleted: true } : {}),
          }
        }
        if (!message.taskHeld || !row?.taskId) return message
        const task = pendingTasks.get(row.taskId)
        // Una pending con motivo ya fue lanzada (fallo o bloqueo por árbol sucio).
        if (task?.status === 'pending' && task.retryReason?.trim())
          return { ...message, taskHeld: false, proposedTask: undefined }
        // ERP.4.13: ya se lanzó (hay un reporte posterior de la misma tarea): la acción vive en el último reporte
        const launched = rows.some(
          (later) => later.id > row.id && later.taskId === row.taskId && later.taskReport,
        )
        if (launched) return { ...message, taskHeld: false, proposedTask: undefined }
        if (!task) return { ...message, taskHeld: false, proposedTask: undefined }
        return {
          ...message,
          proposedTask: {
            id: task.id,
            description: task.description,
            output: row.existingFiles.length ? row.existingFiles : (task.output ?? []),
          },
        }
      })
    },
    [],
  )

  const loadThreadMessages = useCallback(
    async (sessionId: string, projectId?: string | null, onIncomplete?: () => void) => {
      const messages = await loadThreadMessagesRaw(sessionId, projectId, onIncomplete)
      return [...(sentAttachments.current.get(sessionId) ?? [])]
        .reverse()
        .reduce((merged, entry) => mergeOptimisticAttachments(merged, entry), messages)
    },
    [loadThreadMessagesRaw],
  )

  // USO.8: los hilos que no están abiertos y el historial solo leen mensajes; la línea de tiempo y las
  // tareas se piden al abrir el hilo (antes: una por sesión al cargar, ~38).
  const loadThreadMessagesLight = useCallback(
    async (sessionId: string, projectId?: string | null) => {
      if (projectId && purgingProjectIds.current.has(projectId)) return []
      const messages = (await getSessionMessages(sessionId, projectId ?? null)).map(mapMessage)
      return [...(sentAttachments.current.get(sessionId) ?? [])]
        .reverse()
        .reduce((merged, entry) => mergeOptimisticAttachments(merged, entry), messages)
    },
    [],
  )

  const settleChatTurn = useCallback(
    async (
      sessionId: string,
      projectId?: string | null,
      attempt = 0,
      generation = localSendGeneration.current.get(sessionId) ?? 0,
    ): Promise<void> => {
      let messages: Awaited<ReturnType<typeof loadThreadMessages>>
      try {
        messages = await loadThreadMessages(sessionId, projectId)
      } catch (error) {
        // El hilo ya pasó a running:false: ningún poll lo vuelve a pedir, así que se reintenta aquí.
        if (attempt >= 3) throw error
        await new Promise((resolve) => window.setTimeout(resolve, 1000 * 2 ** attempt))
        return settleChatTurn(sessionId, projectId, attempt + 1, generation)
      }
      // Hubo un envío nuevo desde que empezó esta lectura (en curso o ya terminado): su propia
      // recarga es más nueva; aplicar esta pisaría su turno.
      if ((localSendGeneration.current.get(sessionId) ?? 0) !== generation) return
      setThreads((current) =>
        current.map((thread) =>
          thread.id === sessionId ? { ...thread, messages, running: false } : thread,
        ),
      )
    },
    [loadThreadMessages],
  )

  useEffect(() => {
    let disposed = false
    const visibleProjectId = mode === 'chat' ? null : activeProjectId || projects[0]?.id || null
    void listSessions(visibleProjectId)
      .then(async (loaded) => {
        if (disposed) return
        const initial = loaded.map((thread) => ({ ...thread, messagesLoaded: false }))
        syncSessionActivity(loaded)
        setThreads((current) => mergeLoadedThreads(current, initial, visibleProjectId))
        setAttentionSessionsProject(visibleProjectId)
        setActiveThreadId((current) =>
          activeAfterLoad(
            current,
            mergeLoadedThreads(threadsRef.current, initial, visibleProjectId),
            loaded,
          ),
        )
        const hydrated = await Promise.all(
          loaded.map(async (thread) => ({
            ...thread,
            messages: await loadThreadMessagesLight(thread.id, thread.projectId).catch(() => []),
            messagesLoaded: true,
            detailsLoaded: false,
          })),
        )
        const activeTimelines = await Promise.all(
          loaded
            .filter((thread) => thread.running)
            .map(async (thread) => ({
              id: thread.id,
              pending: (await getTimeline(thread.id, thread.projectId).catch(() => null))?.pending,
            })),
        )
        if (!disposed) {
          setRunningSessionIds((current) => {
            const next = new Set(current)
            for (const timeline of activeTimelines)
              if (timeline.pending === false && !locallyRunningSessionIds.current.has(timeline.id))
                next.delete(timeline.id)
            return next
          })
        }
        if (!disposed)
          setThreads((current) => mergeLoadedThreads(current, hydrated, visibleProjectId))
      })
      .catch(() => {
        if (!disposed) setThreads([])
      })
    return () => {
      disposed = true
    }
  }, [activeProjectId, projects, mode, loadThreadMessagesLight, syncSessionActivity])

  useEffect(() => {
    let disposed = false
    void listProjects()
      .then((loaded) => {
        if (disposed) return
        setProjects(loaded)
        const remembered = (() => {
          try {
            return JSON.parse(localStorage.getItem('orchestos-last-dev') || 'null') as {
              projectId?: string
              sessionId?: string
            } | null
          } catch {
            return null
          }
        })()
        const rememberedProjectId =
          remembered?.projectId || localStorage.getItem('orchestos-last-project')
        const rememberedProject =
          rememberedProjectId && loaded.find((project) => project.id === rememberedProjectId)
        const rememberedAgent = rememberedProject?.agents.find(
          (agent) => agent.id === remembered?.sessionId,
        )
        setActiveProjectId((current) =>
          current && loaded.some((project) => project.id === current)
            ? current
            : rememberedProject?.id || loaded[0]?.id || '',
        )
        if (rememberedProject && rememberedAgent) {
          setDevTabs((current) => ({
            ...current,
            [rememberedProject.id]:
              current[rememberedProject.id] ??
              openSessionTab(emptySessionTabs(), rememberedAgent.id),
          }))
          void listSessions(rememberedProject.id).then(async (sessions) => {
            const session = sessions.find((item) => item.id === rememberedAgent.id)
            if (!session) return
            const hydrated = {
              ...session,
              messages: await loadThreadMessages(session.id, session.projectId),
            }
            setThreads((current) => [
              ...current.filter((item) => item.id !== hydrated.id),
              hydrated,
            ])
          })
        }
      })
      .catch(() => {
        if (!disposed) setProjects([])
      })
    return () => {
      disposed = true
    }
  }, [loadThreadMessages])

  // USO.8: el hilo abierto completa su línea de tiempo y tareas si solo tenía los mensajes.
  const detailsInFlight = useRef(new Set<string>())
  const [detailsRetry, setDetailsRetry] = useState(0)
  const activeNeedsDetails = threads.find(
    (thread) => thread.id === activeThreadId && thread.detailsLoaded === false,
  )
  // biome-ignore lint/correctness/useExhaustiveDependencies: detailsRetry relanza la lectura que quedó vieja.
  useEffect(() => {
    const target = activeNeedsDetails
    if (!target || detailsInFlight.current.has(target.id)) return
    // Con un envío en vuelo la lectura del servidor aún no lo trae: se espera a que asiente.
    if (target.messages.some((message) => message.id.startsWith('pending_'))) return
    detailsInFlight.current.add(target.id)
    let complete = true
    let stale = false
    void loadThreadMessages(target.id, target.projectId, () => {
      complete = false
    })
      .then((messages) => {
        // Sin línea de tiempo o tareas se queda pendiente: se reintenta al volver a abrirlo.
        if (!complete) return
        // Los mensajes cambiaron mientras se leía (envío, sondeo): esta lectura es vieja.
        const now = threadsRef.current.find((thread) => thread.id === target.id)
        if (now?.messages !== target.messages) {
          stale = now?.detailsLoaded === false
          return
        }
        setThreads((current) =>
          current.map((thread) =>
            thread.id === target.id &&
            thread.detailsLoaded === false &&
            thread.messages === target.messages
              ? { ...thread, messages, detailsLoaded: true }
              : thread,
          ),
        )
      })
      .catch(() => {})
      .finally(() => {
        detailsInFlight.current.delete(target.id)
        if (stale) setDetailsRetry((count) => count + 1)
      })
  }, [activeNeedsDetails, loadThreadMessages, detailsRetry])

  const currentProjectIdRef = useRef(currentProjectId)
  currentProjectIdRef.current = currentProjectId

  const [terminalInputs, setTerminalInputs] = useState<
    { id: string; projectId: string; data: string }[]
  >([])
  const handleRunCommand = (command: string) => {
    if (!showCodeTools || !currentProject) return
    setTerminalInputs((pending) => [
      ...pending,
      {
        id: crypto.randomUUID(),
        projectId: currentProject.id,
        data: `${command}\r`,
      },
    ])
    handleOpenTerminal()
  }

  const [allDevServers, setAllDevServers] = useState<DevServer[]>([])
  useEffect(() => {
    if (mode !== 'dev' || !currentProjectId) return
    let disposed = false
    const seen = new Set<string>()
    let restored = false
    let asked = 0
    let shown = 0
    const refresh = async () => {
      const turn = ++asked
      // Aparte: si falla, las pestañas del proyecto actual se refrescan igual.
      void fetch('/api/dev-processes/all')
        .then(async (response) => {
          if (!response.ok) return
          const servers = (await response.json()) as DevServer[]
          // Una respuesta atrasada haría reaparecer un servidor detenido.
          if (disposed || turn < shown) return
          shown = turn
          setAllDevServers(servers)
        })
        .catch(() => {})
      try {
        const response = await fetch(
          `/api/dev-processes?project=${encodeURIComponent(currentProjectId)}`,
        )
        if (!response.ok) return
        const entries = (await response.json()) as (DevServer & { origin?: 'preview' | 'agent' })[]
        if (disposed) return
        const fresh = entries.filter(
          (entry) => (restored || entry.code === null) && !seen.has(entry.id),
        )
        restored = true
        for (const entry of entries) seen.add(entry.id)
        // NORTE.2.14: el servidor reemplazado conserva su pestaña; su etiqueta sigue al comando nuevo.
        const relabel = (tabs: DevTab[]) =>
          tabs.map((tab) => {
            const entry = tab.type === 'process' && entries.find((item) => item.id === tab.id)
            return entry && entry.command !== tab.command ? { ...tab, command: entry.command } : tab
          })
        setDevTabs((current) => {
          const state = current[currentProjectId]
          if (!state) return current
          const tabs = relabel(state.tabs)
          return tabs.every((tab, index) => tab === state.tabs[index])
            ? current
            : { ...current, [currentProjectId]: { ...state, tabs } }
        })
        if (!fresh.length) return
        setDevTabs((current) => {
          const state = current[currentProjectId] ?? emptySessionTabs()
          const tabs = [...state.tabs]
          for (const entry of fresh)
            if (!tabs.some((tab) => tab.id === entry.id))
              tabs.push({ type: 'process', id: entry.id, command: entry.command })
          return {
            ...current,
            [currentProjectId]: {
              tabs,
              activeId: fresh.filter((entry) => !entry.origin).at(-1)?.id ?? state.activeId,
            },
          }
        })
      } catch {
        /* next poll retries */
      }
    }
    void refresh()
    const onProcess = (event: Event) => {
      if ((event as CustomEvent<{ projectId: string }>).detail.projectId === currentProjectId)
        void refresh()
    }
    window.addEventListener('orchestos-dev-process', onProcess)
    const timer = window.setInterval(() => void refresh(), 1000)
    return () => {
      disposed = true
      window.clearInterval(timer)
      window.removeEventListener('orchestos-dev-process', onProcess)
    }
  }, [mode, currentProjectId])

  const handleOpenTerminal = () => {
    if (!showCodeTools || !currentProject) return
    flushSync(() => selectDevTool('terminal'))
    focusRightTerminal()
  }
  const focusRightTerminal = () => {
    document
      .querySelector<HTMLTextAreaElement>('#dev-tool-panel-terminal .xterm-helper-textarea')
      ?.focus({ preventScroll: true })
  }
  const focusDevEditor = () => {
    const panel = devWorkPanel.current
    const editor =
      panel?.querySelector<HTMLTextAreaElement>('[data-composer-region]:not([hidden]) textarea') ??
      panel?.querySelector<HTMLTextAreaElement>('.xterm-helper-textarea:not([hidden] *)')
    editor?.focus({ preventScroll: true })
    return !!editor
  }
  const focusDevBrowser = () => {
    devBrowserPanel.current
      ?.querySelector<HTMLInputElement>('[data-preview-active] [data-dev-browser-address]')
      ?.focus()
  }
  const clickSelectElement = (keepOn = false) => {
    const picker = devBrowserPanel.current?.querySelector<HTMLButtonElement>(
      '[data-preview-active] [aria-label="Select element"]',
    )
    picker?.focus()
    if (!keepOn || picker?.getAttribute('aria-pressed') !== 'true') picker?.click()
    return !!picker && !picker.disabled
  }
  const handleServerLogs = (server: DevServer) => {
    const projectId = server.project
    if (!showCodeTools || !currentProjectId || !projectId) return
    flushSync(() => {
      if (projectId !== currentProjectId) {
        handleSelectProject(projectId)
        if (devBrowserLayouts[projectId] === 'browser')
          setDevBrowserLayouts((layouts) => ({ ...layouts, [projectId]: 'split' }))
        if (geometry.compact) setRightWorkspaces((opened) => ({ ...opened, [projectId]: false }))
      } else if (browserOnly) handleDevLayoutChangeWithoutFocus('split')
      updateDevTabs(projectId, (state) => ({
        tabs: state.tabs.some((tab) => tab.id === server.id)
          ? state.tabs
          : [...state.tabs, { type: 'process', id: server.id, command: server.command }],
        activeId: server.id,
      }))
    })
    if (!focusDevEditor()) devWorkPanel.current?.focus()
  }
  const rememberRightPanelFocus = () => {
    const focused = document.activeElement
    if (focused instanceof HTMLElement && focused !== document.body)
      rightPanelReturnFocus.current.set(activeProjectId, focused)
  }
  const selectDevTool = (item: DevToolItem) => {
    const tool: DevTool = isInspectorSection(item) ? 'files' : item
    if (!currentProject || (tool !== 'browser' && !showCodeTools)) return
    if (tool === 'terminal' && terminalBelow) {
      terminalDock.setOpen(currentProject.id, true)
      return
    }
    if (tool === 'terminal' && rightItem !== 'terminal')
      beforeTerminal.current.set(activeProjectId, rightVisible ? rightItem : null)
    if (isInspectorSection(item))
      setInspectorSections((sections) => ({ ...sections, [activeProjectId]: item }))
    if (!rightWorkspaceOpen && tool === 'files' && !geometry.compact) {
      setInspectorOpen(true)
      return
    }
    if (!rightWorkspaceOpen) {
      rememberRightPanelFocus()
      setRightWorkspaces((opened) => ({ ...opened, [activeProjectId]: true }))
    }
    setDevTools((selected) => ({ ...selected, [activeProjectId]: tool }))
  }
  const hideTerminalBelow = () => {
    if (!currentProject) return
    const focused = !!document.activeElement?.closest('#dev-tool-panel-terminal')
    flushSync(() => terminalDock.setOpen(currentProject.id, false))
    if (focused && !focusDevEditor()) devWorkPanel.current?.focus({ preventScroll: true })
  }
  const moveTerminalBelow = () => {
    if (!currentProject) return
    const before = beforeTerminal.current.get(activeProjectId)
    const next = before === undefined && !geometry.compact ? 'files' : before
    flushSync(() => {
      if (browserOnly && !compactBrowser) handleDevLayoutChangeWithoutFocus('split')
      terminalDock.moveBelow(openWhenBelow(currentProject.id, rightWorkspaces, devTools))
      if (next) selectRightTool(next)
      else {
        setRightWorkspaces((opened) => ({ ...opened, [activeProjectId]: false }))
        setInspectorOpen(false)
      }
    })
    focusRightTerminal()
  }
  const moveTerminalRight = () => {
    beforeTerminal.current.set(activeProjectId, rightVisible ? rightItem : null)
    flushSync(() => {
      if (!rightWorkspaceOpen) rememberRightPanelFocus()
      terminalDock.moveRight()
      const open = Object.fromEntries(
        Object.entries(terminalDock.open).filter(
          ([id, isOpen]) => isOpen && id !== activeProjectId,
        ),
      )
      setRightWorkspaces((current) => ({ ...current, ...open }))
      setDevTools((current) => ({
        ...current,
        ...Object.fromEntries(Object.keys(open).map((id) => [id, 'terminal' as const])),
      }))
      selectRightTool('terminal')
    })
    focusRightTerminal()
  }
  const selectRightTool = (item: DevToolItem) => {
    if (isInspectorSection(item))
      setInspectorSections((sections) => ({ ...sections, [activeProjectId]: item }))
    setRightWorkspaces((opened) => ({ ...opened, [activeProjectId]: true }))
    setDevTools((selected) => ({
      ...selected,
      [activeProjectId]: isInspectorSection(item) ? 'files' : item,
    }))
  }
  const toggleRightSide = () => {
    if (!rightVisible || !rightItem) {
      const last = lastRightTool.current.get(activeProjectId)
      selectDevTool(
        last && !(last === 'terminal' && terminalBelow)
          ? last
          : showCodeTools
            ? 'files'
            : 'browser',
      )
      return
    }
    lastRightTool.current.set(activeProjectId, rightItem)
    flushSync(() => {
      setRightWorkspaces((opened) => ({ ...opened, [activeProjectId]: false }))
      // Archivos queda debajo del Browser y de la Terminal: sin esto, al ocultarlos aparecería.
      setInspectorOpen(false)
    })
    const previous = rightPanelReturnFocus.current.get(activeProjectId)
    rightPanelReturnFocus.current.delete(activeProjectId)
    if (previous?.isConnected && previous.getClientRects().length) {
      previous.focus({ preventScroll: true })
    } else if (!focusDevEditor()) {
      devWorkPanel.current?.focus({ preventScroll: true })
    }
  }
  const handleDevLayoutChangeWithoutFocus = (layout: DevBrowserLayout) => {
    if (!currentProject) return
    if (!rightWorkspaceOpen) {
      rememberRightPanelFocus()
      setDevTools((selected) => ({ ...selected, [activeProjectId]: rightTool ?? 'browser' }))
    }
    setDevBrowserLayouts((layouts) => ({ ...layouts, [currentProject.id]: layout }))
    setRightWorkspaces((opened) => ({
      ...opened,
      [currentProject.id]: layout !== 'split' || !geometry.compact,
    }))
  }
  const handleDevLayoutChange = (layout: DevBrowserLayout) => {
    if (!currentProject) return
    flushSync(() => handleDevLayoutChangeWithoutFocus(layout))
    if (layout === 'browser' && rightTool === 'browser') focusDevBrowser()
    else if (!focusDevEditor()) devWorkPanel.current?.focus()
  }

  const activeThread = threads.find(
    (t) =>
      t.id === (devMounted ? activeAgentId : activeThreadId) && (mode !== 'chat' || !t.projectId),
  )
  const visibleSessionId =
    mode === 'dev' ? activeAgentId : mode === 'chat' ? (activeThread?.id ?? null) : null
  useEffect(() => {
    const previous = previousRunningSessionIds.current
    previousRunningSessionIds.current = runningSessionIds
    setUnseenSessionIds((unseen) =>
      updateUnseenSessions(unseen, previous, runningSessionIds, visibleSessionId),
    )
  }, [runningSessionIds, visibleSessionId])
  useEffect(() => {
    try {
      localStorage.setItem('orchestos-unseen-sessions', JSON.stringify([...unseenSessionIds]))
    } catch {
      /* Storage may be disabled. */
    }
  }, [unseenSessionIds])
  useEffect(() => {
    if (visibleSessionId && failedSessionIds.current.has(visibleSessionId)) {
      setSeenFailureIds((seen) => new Set(seen).add(visibleSessionId))
    }
  }, [visibleSessionId])
  const hasRunningTasks = tasks.some((task) => task.status === 'running')
  const activeThreadTasks =
    threadTasks?.projectId === activeThread?.projectId ? (threadTasks?.tasks ?? []) : []
  const hasRunningThreadTasks = activeThreadTasks.some((task) => task.status === 'running')
  const pollThreadId = activeThread?.id
  const activeThreadProjectId = activeThread?.projectId
  const activeThreadMessages = activeThread?.messages
  useEffect(() => {
    if (!currentProjectId) return
    const messagesById = new Map(
      (activeThreadMessages ?? []).map((message) => [message.id, message]),
    )
    const messageTaskIds = (activeThreadMessages ?? [])
      .filter((message) => message.role === 'assistant' && message.taskId && !message.taskHeld)
      .map((message) => message.taskId as string)
    if (
      !hasRunningTasks &&
      !hasRunningThreadTasks &&
      !activeThreadMessages?.some((message) => message.taskId)
    )
      return
    const localCountOf = (taskId: string) =>
      (activeThreadMessages ?? []).filter((other) => other.taskId === taskId).length
    let disposed = false
    let timer: number | undefined
    const poll = async () => {
      let shouldPoll = true
      try {
        if (document.hidden) return
        const result = await pollProjectAndThreadTasks(currentProjectId, activeThreadProjectId)
        if (disposed) return
        const tasks = result.threadTasks
        setTasks(result.projectTasks)
        setThreadTasks({ projectId: activeThreadProjectId, tasks })
        const byRun: Record<string, PendingApproval[]> = {}
        await Promise.all(
          tasks
            .filter(
              (task) => task.status === 'running' && task.runId && (task.pendingApprovals ?? 0) > 0,
            )
            .map(async (task) => {
              byRun[task.runId!] = await getRunApprovals(task.runId!, activeThreadProjectId)
            }),
        )
        if (disposed) return
        setApprovals({ projectId: activeThreadProjectId, byRun })
        const cards = buildTaskCards(activeThreadMessages ?? [], {}, tasks)
        const taskIds = new Set(messageTaskIds)
        for (const card of cards.byTask.values()) {
          const anchor = messagesById.get(card.anchorId)
          if (anchor?.role === 'assistant' && !anchor.taskHeld && anchor.taskId !== card.taskId)
            taskIds.add(card.taskId)
        }
        const awaiting = [...taskIds].filter(
          (id) => !reportedTaskIds.current.has(`${pollThreadId}:${id}:${localCountOf(id)}`),
        )
        shouldPoll = awaiting.length > 0 || hasRunningTasks || hasRunningThreadTasks
        for (const taskId of awaiting) {
          if (disposed || !pollThreadId) return
          const task = tasks.find((item) => item.id === taskId)
          const localCount = localCountOf(taskId)
          const runKey = `${pollThreadId}:${taskId}`
          const key = `${runKey}:${localCount}`
          const action = decideTaskPollAction({
            task,
            localCount,
            seenRunning: seenRunningTaskIds.current.has(runKey),
          })
          if (action === 'running') {
            seenRunningTaskIds.current.add(runKey)
            completedTaskPollAttempts.current.delete(key)
            continue
          }
          if (action === 'resolve') {
            reportedTaskIds.current.add(key)
            completedTaskPollAttempts.current.delete(key)
            continue
          }
          const messages = await loadThreadMessages(pollThreadId, activeThreadProjectId)
          if (disposed) return
          const outcome = resolveTaskReportPoll({
            localCount,
            serverCount: messages.filter((message) => message.taskId === taskId).length,
            attempts: completedTaskPollAttempts.current.get(key) ?? 0,
          })
          if (outcome.resolved) {
            reportedTaskIds.current.add(key)
            completedTaskPollAttempts.current.delete(key)
            if (outcome.merge) seenRunningTaskIds.current.delete(runKey)
          } else {
            completedTaskPollAttempts.current.set(key, outcome.attempts)
          }
          if (outcome.merge) {
            setThreads((prev) =>
              prev.map((thread) =>
                thread.id === pollThreadId
                  ? {
                      ...thread,
                      messages: [
                        ...thread.messages,
                        ...messages.filter(
                          (message) =>
                            !thread.messages.some((existing) => existing.id === message.id),
                        ),
                      ],
                    }
                  : thread,
              ),
            )
          }
        }
      } catch {
        // A transient polling failure should not hide a report forever.
      } finally {
        if (!disposed && shouldPoll) {
          // USO.3: 1 s solo con una tarea corriendo; una que espera turno se consulta cada 5 s.
          timer = window.setTimeout(
            () => void poll(),
            hasRunningTasks || hasRunningThreadTasks ? 1_000 : 5_000,
          )
        }
      }
    }
    void poll()
    return () => {
      disposed = true
      window.clearTimeout(timer)
    }
  }, [
    pollThreadId,
    activeThreadProjectId,
    activeThreadMessages,
    currentProjectId,
    hasRunningTasks,
    hasRunningThreadTasks,
    loadThreadMessages,
  ])
  const activeAgent = currentProject?.agents.find((a) => a.id === activeAgentId) || null
  const projectForSession = (id: string) => {
    const thread = threads.find((item) => item.id === id)
    if (thread) return thread.projectId
    const archived = historySessions.find((item) => item.id === id)
    return archived?.projectId && archived.projectId !== 'workspace' ? archived.projectId : null
  }

  const handleSelectProject = (projectId: string) => {
    setActiveProjectId(projectId)
    localStorage.setItem('orchestos-last-project', projectId)
  }

  const reloadHistory = useCallback(async () => {
    // Solo lo consume el inspector de Dev (filtra por proyecto): trae todas las archivadas.
    const archived = await listArchivedSessions()
    const projectNames = new Map(projects.map((project) => [project.id, project.name]))
    const loaded = await Promise.all(
      archived.map(async (session) => {
        const messages = await loadThreadMessagesLight(session.id, session.projectId).catch(
          () => [],
        )
        const last = messages[messages.length - 1]
        const elapsed = Math.max(0, Date.now() - Date.parse(session.updatedAt))
        const minutes = Math.floor(elapsed / 60000)
        const timeAgo =
          minutes < 60
            ? `${minutes}m`
            : minutes < 2880
              ? `${Math.floor(minutes / 60)}h`
              : `${Math.floor(minutes / 1440)}d`
        return {
          id: session.id,
          projectId: session.projectId || 'workspace',
          projectName: session.projectId
            ? projectNames.get(session.projectId) || 'Unknown project'
            : 'Workspace',
          title: session.title,
          lastMessage: last?.content?.split(/\r?\n/).filter(Boolean).pop() || 'No messages',
          cliId: session.agent,
          model: last?.model || session.agent,
          messageCount: messages.length,
          timeAgo,
          logs: messages.map((message) => `${message.role}: ${message.content}`).slice(-8),
        } satisfies HistorySession
      }),
    )
    setHistorySessions(loaded)
  }, [projects, loadThreadMessagesLight])

  useEffect(() => {
    if (projects.length) void reloadHistory().catch(() => setHistorySessions([]))
  }, [projects, reloadHistory])

  // biome-ignore lint/correctness/useExhaustiveDependencies: Work abierto y sus tareas refrescan los runs.
  useEffect(() => {
    setRunsError(null)
    if (!currentProjectId) {
      setRuns([])
      return
    }
    let disposed = false
    void listRuns(currentProjectId)
      .then((loaded) => {
        if (disposed) return
        setRuns(loaded)
        setRunsProject(currentProjectId)
      })
      .catch((error: unknown) => {
        if (disposed) return
        setRuns([])
        setRunsError(error instanceof Error ? error.message : String(error))
      })
    return () => {
      disposed = true
    }
  }, [currentProjectId, workRead, workRuns])

  useEffect(() => {
    if (!currentProjectId) {
      setProjectContext(null)
      return
    }
    let disposed = false
    setProjectContext(null)
    setProjectContextError(null)
    void getProjectContext(currentProjectId)
      .then((context) => {
        if (!disposed) setProjectContext(context)
      })
      .catch((error) => {
        if (!disposed)
          setProjectContextError(error instanceof Error ? error.message : String(error))
      })
    return () => {
      disposed = true
    }
  }, [currentProjectId])

  // biome-ignore lint/correctness/useExhaustiveDependencies: cambiar de modo o abrir el trabajo refresca las tareas del proyecto.
  useEffect(() => {
    if (!currentProjectId) {
      setTasks([])
      setTaskError(null)
      return
    }
    if (purgingProjectIds.current.has(currentProjectId)) return
    let disposed = false
    const controller = new AbortController()
    const controllers = projectHydrationControllers.current.get(currentProjectId) ?? new Set()
    controllers.add(controller)
    projectHydrationControllers.current.set(currentProjectId, controllers)
    const taskRead = listTasks(currentProjectId, controller.signal)
    const pendingReads = projectHydrationReads.current.get(currentProjectId) ?? new Set()
    pendingReads.add(taskRead)
    projectHydrationReads.current.set(currentProjectId, pendingReads)
    void taskRead
      .then((result) => {
        if (disposed) return
        setTasks(result.tasks)
        setAttentionTasksProject(currentProjectId)
        setTaskError(result.error || null)
      })
      .catch((error) => {
        if (!disposed && !controller.signal.aborted) {
          setTasks([])
          setTaskError(error instanceof Error ? error.message : String(error))
        }
      })
    return () => {
      disposed = true
      controller.abort()
      const active = projectHydrationControllers.current.get(currentProjectId)
      active?.delete(controller)
      if (active?.size === 0) projectHydrationControllers.current.delete(currentProjectId)
      const pending = projectHydrationReads.current.get(currentProjectId)
      pending?.delete(taskRead)
      if (pending?.size === 0) projectHydrationReads.current.delete(currentProjectId)
    }
  }, [mode, currentProjectId, workRead])

  const latestTabsRead = useRef<AbortController | null>(null)
  const refreshProjectTabs = useCallback(async (projectId: string) => {
    if (purgingProjectIds.current.has(projectId) || currentProjectIdRef.current !== projectId)
      return
    // Registrada como hidratación del proyecto: el purge la aborta antes de borrar (si no, 404 tras el purge).
    const controller = new AbortController()
    const controllers = projectHydrationControllers.current.get(projectId) ?? new Set()
    controllers.add(controller)
    projectHydrationControllers.current.set(projectId, controllers)
    // Dos lecturas a la vez: la más vieja no puede pisar a la más nueva.
    latestTabsRead.current?.abort()
    latestTabsRead.current = controller
    setProjectTabsLoading(true)
    setProjectTabsError(null)
    const reads = Promise.all([
      listSkills(projectId, controller.signal),
      listInstincts(projectId, controller.signal),
    ])
    const pending = projectHydrationReads.current.get(projectId) ?? new Set()
    pending.add(reads)
    projectHydrationReads.current.set(projectId, pending)
    try {
      const [nextSkills, nextInstincts] = await reads
      if (controller.signal.aborted || currentProjectIdRef.current !== projectId) return
      setSkills(nextSkills)
      setInstincts(nextInstincts)
    } catch (error) {
      if (!controller.signal.aborted && currentProjectIdRef.current === projectId)
        setProjectTabsError(error instanceof Error ? error.message : String(error))
    } finally {
      pending.delete(reads)
      if (pending.size === 0) projectHydrationReads.current.delete(projectId)
      controllers.delete(controller)
      if (controllers.size === 0) projectHydrationControllers.current.delete(projectId)
      if (latestTabsRead.current === controller) setProjectTabsLoading(false)
    }
  }, [])

  // biome-ignore lint/correctness/useExhaustiveDependencies: cambiar de modo refresca Skills y Lessons.
  useEffect(() => {
    if (currentProjectId) void refreshProjectTabs(currentProjectId)
    else {
      setSkills([])
      setInstincts([])
    }
  }, [mode, currentProjectId, refreshProjectTabs])

  const refreshUsage = useCallback(async () => {
    if (!currentProjectId) return
    usageAbortRef.current?.abort()
    const controller = new AbortController()
    usageAbortRef.current = controller
    setRefreshingUsage(true)
    try {
      const response = await fetch('/api/session/status', {
        headers: { 'x-orchestos-project-id': currentProjectId },
        signal: controller.signal,
      })
      if (!response.ok) throw new Error(String(response.status))
      const nextStatus = (await response.json()) as SessionStatus
      setSessionStatus(nextStatus)
      try {
        localStorage.setItem('orchestos-session-status', JSON.stringify(nextStatus))
      } catch {
        // Storage is an optimization only; the live response remains authoritative.
      }
    } catch (error) {
      if (!(error instanceof DOMException && error.name === 'AbortError')) setSessionStatus(null)
    } finally {
      if (usageAbortRef.current === controller) {
        usageAbortRef.current = null
        setRefreshingUsage(false)
      }
    }
  }, [currentProjectId])

  useEffect(() => {
    if (!currentProjectId) return
    void refreshUsage()
    // El servidor decide cuándo consultar de verdad (actividad del CLI en cualquier programa); aquí solo se pregunta.
    const timer = window.setInterval(() => void refreshUsage(), 15_000)
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') void refreshUsage()
    }
    document.addEventListener('visibilitychange', onVisibilityChange)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisibilityChange)
      usageAbortRef.current?.abort()
    }
  }, [currentProjectId, refreshUsage])

  // Mode change handler that tracks previous mode
  const handleModeChange = (newMode: AppMode) => {
    if (mode !== 'settings') {
      setPreviousMode(mode)
    }
    if (newMode === 'dev' && currentProject && !devTabs[activeProjectId]?.tabs.length) {
      let lastId: string | undefined
      try {
        const last = JSON.parse(localStorage.getItem('orchestos-last-dev') || 'null')
        if (last?.projectId === currentProject.id) lastId = last.sessionId
      } catch {
        /* Storage unavailable. */
      }
      updateDevTabs(currentProject.id, (tabs) =>
        restoreSessionTabs(
          tabs,
          currentProject.agents.map((agent) => agent.id),
          lastId,
        ),
      )
    }
    setMode(newMode)
  }

  const handleOpenSettings = (section?: SettingsSection, tab: ProjectSubTab = 'general') => {
    if (mode === 'dev' && document.activeElement instanceof HTMLElement)
      settingsReturnFocus.current = document.activeElement
    setSettingsSearchSignal(0)
    if (mode !== 'settings') {
      setPreviousMode(mode)
      settingsReturnProject.current = null
    }
    setSettingsSection(section || (currentProject ? `project_${currentProject.id}` : 'general'))
    setSettingsProjectTab(tab)
    setMode('settings')
  }

  const openWork = (projectId: string, view: WorkTabView = 'tasks', runId?: string) => {
    handleSelectProject(projectId)
    setEvidenceRunId(runId)
    handleOpenSettings(`project_${projectId}`, view)
    if (mode !== 'settings' && projectId !== activeProjectId)
      settingsReturnProject.current = activeProjectId
    setOverlayNavOpen(false)
    setWorkRequest((count) => count + 1)
  }

  // Tareas y runs no llevan proyecto: sin vaciar, se verían los del anterior mientras carga.
  // biome-ignore lint/correctness/useExhaustiveDependencies: solo al cambiar de proyecto.
  useLayoutEffect(() => {
    setTasks([])
    setRuns([])
    setRunsProject(undefined)
    setAttentionTasksProject(undefined)
    setTaskError(null)
    setTaskRunError(null)
  }, [currentProjectId])

  const handleOpenProjectSettings = (projectId: string) => {
    setActiveProjectId(projectId)
    handleOpenSettings(`project_${projectId}`, 'general')
    if (mode !== 'settings' && projectId !== activeProjectId)
      settingsReturnProject.current = activeProjectId
  }

  // Agent selection and launch in Dev mode
  const handleSelectAgent = async (agentId: string, projectId: string) => {
    const switchMode = switchModeLater()
    setActiveProjectId(projectId)
    updateDevTabs(projectId, (tabs) => openSessionTab(tabs, agentId))
    const sessionAgent = projects
      .find(({ id }) => id === projectId)
      ?.agents.find(({ id }) => id === agentId)
    if (sessionAgent?.agent === 'opencode' && devBrowserLayouts[projectId] === 'browser') {
      if (rightWorkspaces[projectId])
        setDevBrowserLayouts((layouts) => ({ ...layouts, [projectId]: 'split' }))
    } else if (sessionAgent) {
      setPreviewTargets((targets) => ({ ...targets, [projectId]: agentId }))
    }
    localStorage.setItem(
      'orchestos-last-dev',
      JSON.stringify({ kind: 'session', projectId, sessionId: agentId }),
    )
    const session = (await listSessions(projectId)).find((item) => item.id === agentId)
    if (session) {
      const hydrated = {
        ...session,
        messages: await loadThreadMessages(agentId, session.projectId),
      }
      setThreads((current) => [...current.filter((item) => item.id !== agentId), hydrated])
      setActiveThreadId(agentId)
    }
    switchMode('dev')
  }

  // Chat lista sesiones sin proyecto (USO.10): `ready` espera la lista del modo visible; el hook vigila ambos scopes.
  const attentionScope = mode === 'chat' ? null : (currentProject?.id ?? null)
  useAttentionNotifications({
    ready:
      attentionSessionsProject === attentionScope && attentionTasksProject === currentProject?.id,
    threads,
    runningIds: runningSessionIds,
    failedIds: failedSessionIds.current,
    projectId: currentProject?.id ?? null,
    taskSources: [
      { projectId: currentProject?.id, tasks },
      ...(threadTasks && threadTasks.projectId !== currentProject?.id ? [threadTasks] : []),
    ],
    approvals,
    turnApprovals,
    onSessions: (sessions) => {
      // Un turno retomado tras recargar puede terminar sin que lo vea el timeline: recargar sus mensajes aquí.
      for (const thread of threadsRef.current) {
        const session = sessions.find((item) => item.id === thread.id)
        if (
          thread.running &&
          session &&
          !session.running &&
          !locallyRunningSessionIds.current.has(thread.id)
        )
          void settleChatTurn(thread.id, thread.projectId).catch(() => {})
      }
      setThreads((current) =>
        current.map((thread) => {
          const session = sessions.find((item) => item.id === thread.id)
          return session
            ? { ...thread, running: session.running, updatedAt: session.updatedAt }
            : thread
        }),
      )
      syncSessionActivity(sessions)
    },
    onOpen: (thread) => {
      if (
        thread.projectId &&
        (turnApprovals.has(thread.id) ||
          devTabs[thread.projectId]?.tabs.some(
            (tab) => tab.type === 'session' && tab.id === thread.id,
          ))
      ) {
        void handleSelectAgent(thread.id, thread.projectId)
      } else {
        if (thread.projectId) setActiveProjectId(thread.projectId)
        setActiveThreadId(thread.id)
        setMode('chat')
      }
    },
  })

  // Restore session from history to sidebar
  // Project creation
  const [showCloneProject, setShowCloneProject] = useState(false)
  const handleNewProject = async (action: ProjectAddAction) => {
    if (action === 'clone') {
      setShowCloneProject(true)
      return
    }
    setProjectError(null)
    try {
      const project = await chooseProject()
      if (!project) return
      const loaded = await listProjects()
      setProjects(loaded)
      setActiveProjectId(project.id)
    } catch (error) {
      setProjectError(error instanceof Error ? error.message : 'Could not choose a project folder.')
    }
  }

  const [confirmation, setConfirmation] = useState<{
    kind: 'delete' | 'archive'
    action: () => unknown
  } | null>(null)
  const confirmThen = (kind: 'delete' | 'archive', action: () => unknown) => {
    const settings = readChatSettings()
    if (kind === 'delete' ? settings.confirmDelete : settings.confirmArchive)
      setConfirmation({ kind, action })
    else void action()
  }

  const handleCloseAgent = (agentId: string, projectId?: string) =>
    confirmThen('archive', async () => {
      try {
        await archiveSession(agentId, projectId ?? projectForSession(agentId))
        sessionProjectIds.current.delete(agentId)
        setDevTabs((current) =>
          Object.fromEntries(
            Object.entries(current).map(([projectId, tabs]) => [
              projectId,
              closeSessionTab(tabs, agentId),
            ]),
          ),
        )
        setProjects(await listProjects())
        await reloadHistory()
      } catch {
        // Keep the agent visible when the archive request fails.
      }
    })

  const handleStopAgent = async (agentId: string, projectId: string) => {
    setProjectError(null)
    try {
      await stopActiveChatSession(agentId, projectId)
      return true
    } catch (error) {
      setProjectError(error instanceof Error ? error.message : 'Could not stop the agent.')
      return false
    }
  }

  const handleRestoreAgent = async (session: HistorySession) => {
    try {
      await restoreSession(session.id, session.projectId === 'workspace' ? null : session.projectId)
      setProjects(await listProjects())
      await reloadHistory()
    } catch {
      // Keep the history entry visible when the restore request fails.
    }
  }

  const handleDeleteHistorySession = (sessionId: string, projectId?: string | null) =>
    confirmThen('delete', async () => {
      try {
        await deleteSession(sessionId, projectId ?? projectForSession(sessionId))
        discardChatQueue(sessionId)
        await reloadHistory()
      } catch {
        // Keep the history entry visible when the delete request fails.
      }
    })

  const handleDeleteProject = async (projectId: string) => {
    purgingProjectIds.current.add(projectId)
    // Desmontar primero: el cleanup cancela también las lecturas propias de Chat/Dev.
    flushSync(() => setDeletingProjectIds((current) => new Set(current).add(projectId)))
    await abortProjectHydrations(projectId)
    try {
      await deleteProject(projectId)
      const loaded = await listProjects()
      setProjects(loaded)
      setActiveProjectId((current) =>
        current === projectId || !loaded.some((project) => project.id === current)
          ? loaded[0]?.id || ''
          : current,
      )
      setThreads((current) => current.filter((thread) => thread.projectId !== projectId))
      setActiveThreadId((current) =>
        threads.some((thread) => thread.id === current && thread.projectId === projectId)
          ? ''
          : current,
      )
      updateDevTabs(projectId, () => emptySessionTabs())
      await reloadHistory()
    } catch {
      // Keep the project visible when the delete request fails.
    } finally {
      purgingProjectIds.current.delete(projectId)
      setDeletingProjectIds((current) => {
        const next = new Set(current)
        next.delete(projectId)
        return next
      })
    }
  }

  // Purge all project telemetry data (Danger Zone in Project Settings)
  const handlePurgeProjectData = async (projectId: string) => {
    purgingProjectIds.current.add(projectId)
    flushSync(() => setDeletingProjectIds((current) => new Set(current).add(projectId)))
    await abortProjectHydrations(projectId)
    try {
      await purgeProjectData(projectId)
      const loaded = await listProjects()
      setProjects(loaded)
      setActiveProjectId((current) => (current === projectId ? loaded[0]?.id || '' : current))
      updateDevTabs(projectId, () => emptySessionTabs())
      setRuns([])
      setThreads((current) => current.filter((thread) => thread.projectId !== projectId))
      setMode(previousMode || 'dev')
      await reloadHistory()
    } catch {
      // Keep the project settings visible when the purge request fails.
    } finally {
      purgingProjectIds.current.delete(projectId)
      setDeletingProjectIds((current) => {
        const next = new Set(current)
        next.delete(projectId)
        return next
      })
    }
  }

  // Danger Zone - Reset OrchestOS
  const handleResetOrchestos = () => {
    setRuns([])
    setInstincts((prev) => prev.filter((i) => i.verified))
    setTasks((prev) =>
      prev.map((t) => ({ ...t, status: 'pending', retryCount: 0, qaVerdict: undefined })),
    )
  }

  // Create new agent in project (triggered by Plus on project row)
  const handleCreateAgentInProject = (
    projectId: string,
    cliId: string,
    model: string,
    title: string,
    firstMessage?: string,
    effort?: string,
  ) => {
    setProjectTabsError(null)
    // Solo si el composer a la vista era el de `new:<projectId>` (pestaña "new" o Dev sin pestaña activa):
    // con una sesión abierta, el borrador de "new" no se mueve.
    const launchedFromNewTab =
      mode === 'dev' &&
      activeProjectId === projectId &&
      (!activeDevTab || activeDevTab.type === 'new')
    const switchMode = switchModeLater()
    const creating = createSession({ agent: cliId, projectId, title })
    const pending = creating.catch(() => null)
    pendingDevAgent.current = pending
    void creating
      .then(async (thread) => {
        // USO.41: el agente debe estar en projects antes de activar la pestaña.
        const nextProjects = await listProjects()
        if (firstMessage) queueDevSessionMessage(thread.id, firstMessage, cliId, model, effort)
        // Lo escrito en la pestaña nueva mientras se lanzaba el agente pasa a su sesión (USO.12).
        if (launchedFromNewTab) {
          moveComposerDraft(`new:${projectId}`, thread.id)
          moveComposerEffort(`new:${projectId}`, thread.id)
        }
        setActiveProjectId(projectId)
        updateDevTabs(projectId, (tabs) => openSessionTab(tabs, thread.id))
        localStorage.setItem(
          'orchestos-last-dev',
          JSON.stringify({ kind: 'session', projectId, sessionId: thread.id }),
        )
        threadsRef.current = [...threadsRef.current.filter((item) => item.id !== thread.id), thread]
        setThreads((current) => [...current.filter((item) => item.id !== thread.id), thread])
        setActiveThreadId(thread.id)
        setProjects(nextProjects)
        switchMode('dev')
      })
      .catch((error) => setProjectTabsError(error instanceof Error ? error.message : String(error)))
      .finally(() => {
        if (pendingDevAgent.current === pending) pendingDevAgent.current = null
      })
  }

  // Chat actions
  const handleNewChat = async (
    cliId?: string,
    _model?: string,
    title?: string,
    _selectedProjectId?: string | null,
    firstMessage?: string,
  ) => {
    const switchMode = switchModeLater()
    const creating = createSession({
      ...(cliId ? { agent: cliId } : {}),
      projectId: newChatProjectId(),
      title,
    })
    pendingNewChat.current = creating.catch(() => null)
    let newThread: ChatThread
    try {
      newThread = await creating
      threadsRef.current = [newThread, ...threadsRef.current]
      setThreads((prev) => [newThread, ...prev])
      setActiveThreadId(newThread.id)
    } catch {
      return
    } finally {
      pendingNewChat.current = null
    }
    switchMode('chat')
    // Lo escrito en el diálogo es el primer mensaje del chat (USO.19), no un título que se pierde.
    // Va a la cola del composer del hilo nuevo, que lo envía con su modelo y esfuerzo.
    if (firstMessage)
      writeChatQueue(newThread.id, [
        {
          id: crypto.randomUUID(),
          content: firstMessage,
          attachments: [],
          cli: '',
          model: '',
          isShellCmd: false,
        },
      ])
  }

  const handleDeleteChat = (id: string) =>
    confirmThen('delete', async () => {
      try {
        await deleteSession(id, projectForSession(id))
        discardChatQueue(id)
        setThreads((prev) => {
          const remaining = prev.filter((thread) => thread.id !== id)
          if (activeThreadId === id) setActiveThreadId(remaining[0]?.id || '')
          return remaining
        })
      } catch {
        // Keep the server-backed row visible when the API rejects the mutation.
      }
    })

  const handleRenameChat = async (id: string) => {
    const thread = threads.find((item) => item.id === id)
    const title = window.prompt('Rename conversation', thread?.title || '')
    if (!title?.trim()) return
    try {
      const updated = await renameSession(id, title.trim(), projectForSession(id))
      setThreads((prev) =>
        prev.map((item) => (item.id === id ? { ...item, title: updated.title } : item)),
      )
    } catch {
      // Keep the current title when validation or the request fails.
    }
  }

  const handleSlashCommand = async (command: string, argument?: string) => {
    const id = mode === 'dev' ? activeAgentId : activeThreadId
    if (!id) return
    if (command === '/rename') {
      const title = argument?.trim() || window.prompt('Rename conversation', '')
      if (title?.trim()) {
        const updated = await renameSession(id, title.trim(), projectForSession(id))
        setThreads((prev) =>
          prev.map((item) => (item.id === id ? { ...item, title: updated.title } : item)),
        )
        setHistorySessions((prev) =>
          prev.map((item) => (item.id === id ? { ...item, title: updated.title } : item)),
        )
        setProjects(await listProjects())
      }
    } else if (command === '/usage') {
      handleOpenSettings('usage')
    } else if (command === '/archive') {
      await handleCloseAgent(id)
    }
  }

  const devSendLock = useRef(false)
  // La pestaña nueva toma el id de su sesión al primer envío; la vista conserva su key para no
  // remontarse y perder el mensaje optimista mientras corre el primer turno.
  const devTabKeys = useRef(new Map<string, string>())
  const handleDevSendMessage: typeof handleSendMessage = async (
    content,
    attachments,
    agent,
    model,
    effort,
    approvalMode,
  ) => {
    if (devSendLock.current || !currentProject) return false
    devSendLock.current = true
    try {
      let thread = threadsRef.current.find((item) => item.id === activeAgentId)
      if (!activeAgentId) {
        const pending = pendingDevAgent.current
        const pendingThread = await threadPendingForSend(activeAgentId, pending)
        if (pending && !pendingThread) return false
        const resolvedThread =
          pendingThread ??
          (await createSession({ ...(agent ? { agent } : {}), projectId: currentProject.id }))
        thread = resolvedThread
        const nextProjects = await listProjects()
        threadsRef.current = [
          resolvedThread,
          ...threadsRef.current.filter((item) => item.id !== resolvedThread.id),
        ]
        setThreads((current) => [
          resolvedThread,
          ...current.filter((item) => item.id !== resolvedThread.id),
        ])
        setActiveThreadId(thread.id)
        // USO.48: el effort elegido en la pestaña nueva sigue en la sesión que se crea al enviar.
        moveComposerEffort(`new:${currentProject.id}`, resolvedThread.id)
        if (activeDevTab?.type === 'new') devTabKeys.current.set(resolvedThread.id, activeDevTab.id)
        updateDevTabs(currentProject.id, (tabs) =>
          convertNewTab(tabs, activeDevTab?.id ?? null, resolvedThread.id),
        )
        localStorage.setItem(
          'orchestos-last-dev',
          JSON.stringify({ projectId: currentProject.id, sessionId: thread.id }),
        )
        setProjects(nextProjects)
      }
      // Una sesión restaurada se puede escribir antes de que cargue la lista de sesiones.
      if (!thread) {
        const loaded = (await listSessions(currentProject.id)).find(
          (item) => item.id === activeAgentId,
        )
        if (!loaded) return false
        thread = threadsRef.current.find((item) => item.id === loaded.id) ?? loaded
        if (thread === loaded) {
          threadsRef.current = [loaded, ...threadsRef.current]
          setThreads((current) =>
            current.some((item) => item.id === loaded.id) ? current : [loaded, ...current],
          )
        }
      }
      return await handleSendMessage(
        content,
        attachments,
        agent,
        model,
        effort,
        approvalMode,
        thread,
      )
    } finally {
      devSendLock.current = false
    }
  }

  const handleSendMessage = async (
    content: string,
    attachments?: ChatAttachment[],
    agent?: string,
    model?: string,
    effort?: string,
    approvalMode?: import('./types/orchestos').ApprovalMode,
    devThread?: ChatThread,
  ): Promise<boolean> => {
    let threadId = devThread?.id ?? activeThreadId
    let thread = devThread ?? threads.find((item) => item.id === threadId)
    // El composer del estado vacío ya es visible mientras New chat crea el hilo: se espera ese hilo
    // en vez de abrir una sesión general aparte y mandarle el mensaje sin proyecto.
    const pendingThread = await threadPendingForSend(threadId, pendingNewChat.current)
    if (pendingThread) {
      thread = pendingThread
      threadId = pendingThread.id
      agent = pendingThread.agent
      model = undefined
      effort = undefined
    }
    if (!threadId) {
      try {
        thread = await createSession({ ...(agent ? { agent } : {}), projectId: null })
        threadId = thread.id
        threadsRef.current = [thread, ...threadsRef.current]
        setThreads((prev) => [thread!, ...prev])
        setActiveThreadId(thread.id)
      } catch {
        return false
      }
    }
    const activeModel = model || undefined
    const optimistic = {
      id: `pending_${Date.now()}`,
      role: 'user' as const,
      content,
      timestamp: new Date().toISOString(),
      attachments,
      model: activeModel,
      effort,
    }
    if (attachments?.length) {
      const sent = sentAttachments.current.get(threadId) ?? []
      sentAttachments.current.set(threadId, [...sent, { content, attachments }])
    }
    setThreads((prev) =>
      prev.map((thread) =>
        thread.id === threadId ? { ...thread, messages: [...thread.messages, optimistic] } : thread,
      ),
    )
    failedSessionIds.current.delete(threadId)
    setSeenFailureIds((seen) => {
      if (!seen.has(threadId)) return seen
      const next = new Set(seen)
      next.delete(threadId)
      return next
    })
    locallyRunningSessionIds.current.add(threadId)
    if (thread?.projectId) sessionProjectIds.current.set(threadId, thread.projectId)
    localSendGeneration.current.set(threadId, (localSendGeneration.current.get(threadId) ?? 0) + 1)
    setRunningSessionIds((current) => new Set(current).add(threadId))
    return sendMessage({
      sessionId: threadId,
      projectId: thread?.projectId ?? null,
      message: content,
      agent: agent || thread?.agent,
      model,
      effort,
      attachments,
      approvalMode,
    })
      .then(async () => {
        const firstMessageTitle =
          thread?.messages.length === 0 ? visibleFeedback(content).slice(0, 40) : undefined
        const reload = async () => {
          const messages = await loadThreadMessages(threadId, thread?.projectId)
          setThreads((prev) =>
            prev.map((item) =>
              item.id === threadId
                ? { ...item, messages, running: false, title: firstMessageTitle || item.title }
                : item,
            ),
          )
        }
        try {
          await reload()
        } catch {
          window.setTimeout(() => void reload().catch(() => {}), 1000)
        }
        if (firstMessageTitle) {
          void renameSession(threadId, firstMessageTitle, thread?.projectId ?? null).catch(
            () => undefined,
          )
          void listProjects()
            .then(setProjects)
            .catch(() => undefined)
        }
        void refreshUsage()
        return true
      })
      .catch(async (error) => {
        failedSessionIds.current.add(threadId)
        if (error.notice) {
          const messages = await loadThreadMessages(threadId, thread?.projectId)
          if (
            messages.some((message) =>
              message.notices?.some((notice) => notice.message === error.notice.message),
            )
          ) {
            setThreads((prev) =>
              prev.map((item) => (item.id === threadId ? { ...item, messages } : item)),
            )
            void refreshUsage()
            return false
          }
        }
        if (attachments?.length) {
          sentAttachments.current.set(
            threadId,
            (sentAttachments.current.get(threadId) ?? []).filter(
              (entry) => entry.attachments !== attachments,
            ),
          )
        }
        setThreads((prev) =>
          prev.map((item) =>
            item.id === threadId
              ? {
                  ...item,
                  messages: item.messages.filter((message) => message.id !== optimistic.id),
                }
              : item,
          ),
        )
        void refreshUsage()
        throw error
      })
      .finally(() => {
        locallyRunningSessionIds.current.delete(threadId)
        setDelegatingSessionIds((current) => {
          if (!current.has(threadId)) return current
          const next = new Set(current)
          next.delete(threadId)
          return next
        })
        setRunningSessionIds((current) => {
          const next = new Set(current)
          next.delete(threadId)
          return next
        })
      })
  }

  const handleApplyTask = async (taskId: string) => {
    const projectId = activeThread?.projectId
    if (!projectId) return
    await applyTask(taskId, projectId)
    const result = await listTasks(projectId)
    if (projectId === currentProject?.id) setTasks(result.tasks)
    setThreadTasks({ projectId, tasks: result.tasks })
    // Apply añade un reporte al chat; sin recargar, la tarjeta seguiría con el motivo de la pausa.
    const threadId = activeThread.id
    const messages = await loadThreadMessages(threadId, projectId).catch(() => null)
    if (messages)
      setThreads((prev) =>
        prev.map((item) => (item.id === threadId ? { ...item, messages } : item)),
      )
  }

  const handleApproveHeldTask = (taskId: string) =>
    launchThreadTask(taskId, (thread, onStarted) =>
      runProjectTask(taskId, thread.projectId, onStarted, thread.id),
    )

  // ERP.4.13 — "Commit & Run" del reporte de árbol sucio: mismo ciclo que aprobar, otro endpoint.
  const handleCommitRunTask = (taskId: string, files: string[]) =>
    launchThreadTask(taskId, (thread, onStarted) =>
      commitAndRunProjectTask(taskId, files, thread.projectId, onStarted, thread.id),
    )

  const launchThreadTask = async (
    taskId: string,
    launch: (thread: ChatThread, onStarted: () => void) => Promise<void>,
  ) => {
    const thread = activeThread
    if (!thread) return
    try {
      const runKey = `${thread.id}:${taskId}`
      for (const key of [...reportedTaskIds.current]) {
        if (key.startsWith(`${runKey}:`)) reportedTaskIds.current.delete(key)
      }
      seenRunningTaskIds.current.add(runKey)
      await launch(thread, () => {
        setThreads((prev) =>
          prev.map((item) =>
            item.id === thread.id
              ? {
                  ...item,
                  messages: item.messages.map((message) =>
                    message.proposedTask?.id === taskId
                      ? { ...message, taskHeld: false, proposedTask: undefined }
                      : message,
                  ),
                }
              : item,
          ),
        )
      })
    } finally {
      if (thread.projectId === currentProject?.id) {
        await listRuns(thread.projectId)
          .then(setRuns)
          .catch(() => undefined)
      }
      const messages = await loadThreadMessages(thread.id, thread.projectId).catch(() => null)
      if (messages) {
        setThreads((prev) =>
          prev.map((item) => (item.id === thread.id ? { ...item, messages } : item)),
        )
      }
      await refreshUsage()
    }
  }

  const handleRunTask = async (taskId: string) => {
    if (!currentProject || runningTaskId) return
    const projectId = currentProject.id
    const isCurrentProject = () => currentProjectIdRef.current === projectId
    setTaskRunError(null)
    setRunningTaskId(taskId)
    try {
      await runTask(taskId, projectId, (loaded) => {
        if (!isCurrentProject()) return
        setTasks(loaded)
        setTaskError(null)
      })
      if (isCurrentProject()) await refreshProjectTabs(projectId)
    } catch (error) {
      if (!isCurrentProject()) return
      setTaskRunError({
        message: error instanceof Error ? error.message : String(error),
        code: error instanceof TaskRunError ? error.code : undefined,
      })
      await listTasks(projectId)
        .then((result) => {
          if (!isCurrentProject()) return
          setTasks(result.tasks)
          setTaskError(result.error || null)
        })
        .catch(() => undefined)
    } finally {
      setRunningTaskId(null)
      await listRuns(projectId)
        .then((result) => {
          if (isCurrentProject()) setRuns(result)
        })
        .catch(() => undefined)
      if (isCurrentProject()) await refreshUsage()
    }
  }

  const handleRunNextTask = async () => {
    const nextTask = getRunnableTask(tasks)
    if (nextTask) await handleRunTask(nextTask.id)
  }

  const handleRejectHeldTask = async (taskId: string) => {
    const thread = activeThread
    if (!thread) return
    // Hide it immediately after the DELETE succeeds; the reload is only for
    // persisted state and must use the session's project context.
    await deleteProjectTask(taskId, thread.projectId)
    setThreads((prev) =>
      prev.map((item) =>
        item.id === thread.id
          ? {
              ...item,
              messages: item.messages.map((message) =>
                message.proposedTask?.id === taskId
                  ? { ...message, taskHeld: false, proposedTask: undefined, taskDeleted: true }
                  : message,
              ),
            }
          : item,
      ),
    )
    const messages = await loadThreadMessages(thread.id, thread.projectId)
    setThreads((prev) => prev.map((item) => (item.id === thread.id ? { ...item, messages } : item)))
  }

  const reloadTabs = () =>
    currentProject ? refreshProjectTabs(currentProject.id) : Promise.resolve()
  const handleFindLibrarySkills = async (url: string) => {
    if (!currentProject) throw new Error('Select a project')
    return findLibrarySkills(currentProject.id, url)
  }
  const handleRemoveLibrarySkill = async (id: string) => {
    if (!currentProject) throw new Error('Select a project')
    await removeLibrarySkill(currentProject.id, id)
    await reloadTabs()
  }
  const handleAddLibrarySkill = async (url: string, paths?: string[]) => {
    if (!currentProject) throw new Error('Select a project')
    const result = await addLibrarySkill(currentProject.id, url, paths)
    await reloadTabs()
    return result
  }
  const handleEnableSkill = async (id: string, enabled: boolean) => {
    if (!currentProject) throw new Error('Select a project')
    await enableSkill(currentProject.id, id, enabled)
    setSkills((list) => list.map((skill) => (skill.id === id ? { ...skill, enabled } : skill)))
    await reloadTabs()
  }
  const handleSetLibrarySkillPhases = async (id: string, phases: TaskClass[]) => {
    if (!currentProject) throw new Error('Select a project')
    await setLibrarySkillPhases(currentProject.id, id, phases)
    await reloadTabs()
  }
  const handleApproveInstinct = async (id: string) => {
    if (currentProject) {
      await approveInstinct(currentProject.id, id)
      await reloadTabs()
    }
  }
  const handleRejectInstinct = async (id: string) => {
    if (currentProject) {
      await rejectInstinct(currentProject.id, id)
      await reloadTabs()
    }
  }
  const handleSetInstinctStatus = async (id: string, status: 'active' | 'retired') => {
    if (!currentProject) return
    await setInstinctStatus(currentProject.id, id, status)
    await reloadTabs()
  }
  const handlePreviewGraduation = async (id: string) => {
    if (!currentProject) throw new Error('project required')
    return previewGraduation(currentProject.id, id)
  }
  const handleGraduateInstinct = async (id: string) => {
    if (!currentProject) throw new Error('project required')
    const result = await graduateInstinct(currentProject.id, id)
    await reloadTabs()
    return result
  }
  const handleUpdateInstinct = async (
    id: string,
    fields: { trigger: string; action: string; why: string },
  ) => {
    if (!currentProject) return
    await updateInstinct(currentProject.id, id, fields)
    await reloadTabs()
  }
  const handleAddInstinct = async (trigger: string, action: string) => {
    if (currentProject) {
      await addInstinct(currentProject.id, trigger, action)
      await reloadTabs()
    }
  }
  const handleExplainTask = async (id: string) => {
    if (!currentProject) return {}
    return explainTask(currentProject.id, id)
  }

  // Command Palette Handlers (Requirement 9)
  const handleCommandPaletteSelectTab = (tab: NavigationTab) => {
    if (tab === 'threads') {
      setMode('chat')
    } else if (tab === 'tasks' || tab === 'runs' || tab === 'plan') {
      if (currentProject) openWork(currentProject.id, tab)
    } else {
      handleOpenSettings(currentProject ? `project_${currentProject.id}` : 'general', tab)
    }
  }

  const selectDevTab = (id: string) => {
    const tab = activeDevTabs.tabs.find((tab) => tab.id === id)
    if (tab?.type === 'session') void handleSelectAgent(id, activeProjectId)
    else {
      updateDevTabs(activeProjectId, (tabs) => ({ ...tabs, activeId: id }))
    }
  }

  const browserTargets = activeDevTabs.tabs.flatMap((tab) => {
    const session = currentProject?.agents.find((agent) => agent.id === tab.id)
    return tab.type === 'session' && session && session.agent !== 'opencode'
      ? [{ id: tab.id, name: session.name, agent: session.agent }]
      : []
  })
  const targetId = addToChatTarget(
    browserTargets,
    browserTargets.some(({ id }) => id === activeAgentId)
      ? activeAgentId
      : (previewTargets[activeProjectId] ?? null),
  )
  const setBrowserEditorOpen = (open: boolean) =>
    setBrowserEditors((editors) => ({ ...editors, [activeProjectId]: open }))
  const openBrowserEditor = () => {
    if (!targetId) return
    flushSync(() => {
      setBrowserEditorOpen(true)
      if (targetId !== activeDevTabs.activeId) selectDevTab(targetId)
    })
    if (!focusDevEditor()) devWorkPanel.current?.focus()
  }
  const updateBrowserPicks = (update: (list: StagedPick[]) => StagedPick[]) =>
    changeProjectPicks(activeProjectId, update)
  const stagedPicks = projectPicks.filter((pick) => !pick.draft)
  const pickDomain = (pick: StagedPick) =>
    siteCount(stagedPicks.map(pickUrl)) > 1 ? new URL(pickUrl(pick)).host : undefined
  const openNote = (pick: StagedPick) => {
    if (noteEditRef.current?.id !== pick.id) {
      commitNote()
      noteText.current = pick.note
      setNoteEdit({ projectId: activeProjectId, id: pick.id })
    }
    if (!rightVisible || rightTool !== 'browser') selectDevTool('browser')
  }
  const receiveBrowserPick = (part: BrowserPick, threadId: string) => {
    const replaceId = reselectId.current
    reselectId.current = undefined
    commitNote()
    const lost = (browserPicks[activeProjectId] ?? []).find((item) => item.id === replaceId)
    noteText.current = lost?.missing ? lost.note : ''
    updateBrowserPicks((list) =>
      addPick(list, { ...part, note: '', threadId, draft: true }, replaceId),
    )
    setNoteEdit({ projectId: activeProjectId, id: part.id })
    if (threadId !== activeDevTabs.activeId) selectDevTab(threadId)
  }
  const noteFor = (projectId: string) => {
    const pick =
      noteEdit?.projectId === projectId
        ? browserPicks[projectId]?.find(
            (item) => item.id === noteEdit.id && item.threadId === activeAgentId,
          )
        : undefined
    if (!pick) return undefined
    return {
      pick,
      text: noteText.current,
      onText: (text: string) => {
        noteText.current = text
      },
      onSave: () => {
        commitNote()
        setNoteEdit(null)
      },
      onCancel: () => {
        changeProjectPicks(projectId, (list) => cancelNote(list, pick.id))
        setNoteEdit(null)
      },
    }
  }
  const visibleBrowserComposer = useRef({
    projectId: activeProjectId,
    activeAgentId,
    pickIds: [] as string[],
  })
  visibleBrowserComposer.current = {
    projectId: activeProjectId,
    activeAgentId,
    pickIds: mode === 'dev' && browserEditorOpen ? stagedPicks.map((pick) => pick.id) : [],
  }
  const unsentPicks = stagedPicks.filter((pick) => !pick.queued)
  const unsentIds = unsentPicks.map((pick) => pick.id)
  const noteNumber = (pick: StagedPick) => stagedPicks.indexOf(pick) + 1
  const messageContext: ComposerMessageContext | undefined =
    activeAgentId && unsentPicks.length
      ? {
          preview: (
            <div className="flex max-h-40 min-w-0 flex-wrap gap-1 overflow-auto">
              {unsentPicks.map((pick) => (
                <BrowserNoteChip
                  key={pick.id}
                  pick={pick}
                  number={noteNumber(pick)}
                  domain={pickDomain(pick)}
                />
              ))}
            </div>
          ),
          selectionId: unsentIds.join(' '),
          attachmentCount: unsentPicks.length,
          prepare: () =>
            prepareNotes(unsentPicks.map((pick) => ({ pick, number: noteNumber(pick) }))),
          onQueued: () => {
            if (noteEditRef.current && unsentIds.includes(noteEditRef.current.id)) setNoteEdit(null)
            updateBrowserPicks((list) => queuePicks(list, unsentIds))
          },
          onCancel: () => updateBrowserPicks((list) => cancelPicks(list, unsentIds)),
          onResult: (accepted, emptyDraft) => {
            const visible = visibleBrowserComposer.current
            if (
              accepted &&
              emptyDraft &&
              visible.projectId === activeProjectId &&
              visible.activeAgentId === activeAgentId &&
              visible.pickIds.length &&
              visible.pickIds.every((id) => unsentIds.includes(id))
            ) {
              setBrowserEditorOpen(false)
            }
            updateBrowserPicks((list) => settlePicks(list, unsentIds, accepted))
          },
        }
      : undefined

  const lastElement = stagedPicks.findLast((pick) => pick.kind === 'element')
  const selectedRect = lastElement?.kind === 'element' ? lastElement.element.rect : undefined
  const composerSessionId = browserEditorOpen ? activeAgentId : null
  useLayoutEffect(() => {
    const panel = devBrowserPanel.current
    const composer = devWorkPanel.current?.querySelector<HTMLElement>('[data-composer-region]')
    const frame = panel?.querySelector<HTMLIFrameElement>('[data-preview-active] iframe')
    if (mode !== 'dev' || !composerSessionId || !panel || !composer || !frame) {
      setComposerPlacement('bottom')
      setComposerSpace(0)
      setComposerCover(0)
      return
    }
    const measure = () => {
      const height = composer.offsetHeight
      const offset = frame.offsetHeight + (Number.parseFloat(panel.style.paddingTop) || 0)
      if (!height || !offset) return
      const side = browserComposerPlacement(selectedRect, offset, height)
      setComposerPlacement(side)
      setComposerSpace(side === 'reserved' ? height + 32 : 0)
      setComposerCover(side === 'bottom' ? height + 20 : 0)
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(composer)
    observer.observe(panel)
    return () => observer.disconnect()
  }, [mode, composerSessionId, selectedRect])
  const stagedPickId = lastElement?.id
  useEffect(() => {
    if (!composerSpace || !stagedPickId) return
    const frame = devBrowserPanel.current?.querySelector<HTMLIFrameElement>(
      '[data-preview-active] iframe',
    )
    if (!frame?.src) return
    frame.contentWindow?.postMessage(
      { type: 'orchestos:picker-reveal', id: stagedPickId },
      new URL(frame.src).origin,
    )
  }, [composerSpace, stagedPickId])

  const executeCommand = (id: CommandId): boolean => {
    const binding = KEYBINDINGS.find((binding) => binding.id === id)!
    if (binding.when === 'Dev' && (mode !== 'dev' || !currentProject)) return false
    switch (id) {
      case 'zoom-in':
      case 'zoom-out':
        writeAppearanceSettings({
          uiScale: stepScale(readAppearanceSettings().uiScale, id === 'zoom-in' ? 1 : -1),
        })
        break
      case 'zoom-reset':
        writeAppearanceSettings({ uiScale: resetScale() })
        break
      case 'command-palette':
        setIsCommandPaletteOpen(true)
        break
      case 'settings-search':
        if (mode !== 'settings') handleOpenSettings()
        setSettingsSearchSignal((value) => value + 1)
        break
      case 'go-to-file':
        if (!showCodeTools || !currentProject) return false
        setIsGoToFileOpen(true)
        break
      case 'open-settings':
        handleOpenSettings()
        break
      case 'mode-chat':
        handleModeChange('chat')
        break
      case 'mode-dev':
        handleModeChange('dev')
        break
      case 'new-chat':
        if (mode !== 'chat') handleModeChange('chat')
        setIsLeftSidebarOpen(true)
        setNewChatSignal((value) => value + 1)
        break
      case 'toggle-sidebar':
        if (mode === 'settings') return false
        toggleNavigation()
        break
      case 'toggle-right-panel':
        if (mode !== 'dev' || !currentProject) return false
        toggleRightSide()
        break
      case 'select-element':
        return clickSelectElement()
      case 'new-terminal':
        if (!showCodeTools) return false
        handleOpenTerminal()
        break
      case 'close-tab':
        if (!activeDevTab) return false
        closeDevTab(activeProjectId, activeDevTab.id)
        break
      case 'next-tab':
      case 'previous-tab': {
        const { tabs, activeId } = activeDevTabs
        if (!tabs.length) return false
        const index = tabs.findIndex((tab) => tab.id === activeId)
        selectDevTab(tabs[(index + (id === 'next-tab' ? 1 : -1) + tabs.length) % tabs.length].id)
        break
      }
      case 'stop-turn':
        return mode !== 'settings' && stopActiveChatTurn()
    }
    return true
  }

  // Bubble after local menus and inputs have had the opportunity to consume the key.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return
      const modal = '[role="dialog"], [aria-modal="true"], dialog[open]'
      if (
        document.querySelector(modal) ||
        event.composedPath().some((node) => node instanceof Element && node.matches(modal))
      )
        return
      const target = event.target instanceof Element ? event.target : null
      const terminal = !!target?.closest('.xterm')
      for (const binding of KEYBINDINGS) {
        if (binding.id === 'command-palette' && mode === 'settings') continue
        if (binding.id === 'settings-search' && mode !== 'settings') continue
        if (!binding.match(event)) continue
        if (terminal && !reachesAppFromTerminal(binding, event)) return
        if (binding.id === 'stop-turn') {
          const menu = '[role="menu"], [role="listbox"]'
          if (
            document.querySelector(menu) ||
            event.composedPath().some((node) => node instanceof Element && node.matches(menu))
          )
            return
          const input = target?.closest('input, textarea, [contenteditable="true"]')
          const text =
            input instanceof HTMLInputElement || input instanceof HTMLTextAreaElement
              ? input.value
              : input?.textContent
          if (terminal || text) return
        }
        if (executeCommand(binding.id)) event.preventDefault()
        return
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  })

  const sidebarProjects = projectsWithApprovals(projects, currentProject?.id, tasks)
  const agentStatuses = {
    runningSessionIds,
    delegatingSessionIds,
    failedSessionIds: new Set(
      [...failedSessionIds.current].filter((id) => !seenFailureIds.has(id)),
    ),
    unseenSessionIds,
    approvalSessionIds: new Set(turnApprovals.keys()),
  }

  return (
    <div
      data-theme={theme}
      style={{
        ...geometry.variables,
        width: `calc(100vw / ${uiScale})`,
        height: `calc(100vh / ${uiScale})`,
      }}
      className="h-screen w-screen flex flex-col bg-app-bg text-app font-sans overflow-hidden"
    >
      <FileLinksContext.Provider
        value={
          showCodeTools && currentProject
            ? {
                projectId: currentProject.id,
                projectPath: currentProject.path,
                open: (path) => {
                  if (mode !== 'dev') handleModeChange('dev')
                  handleOpenFile(path, { pin: true })
                },
              }
            : null
        }
      >
        <TooltipProvider>
          <DashboardUpdatesEntry language={language} />
          {confirmation && (
            <ConfirmDialog
              title={confirmation.kind === 'delete' ? 'Delete this chat?' : 'Archive this agent?'}
              body={
                confirmation.kind === 'archive'
                  ? 'It moves to History; you can restore it.'
                  : undefined
              }
              confirmLabel={confirmation.kind === 'delete' ? 'Delete' : 'Archive'}
              onCancel={() => setConfirmation(null)}
              onConfirm={(dontAskAgain) => {
                if (dontAskAgain)
                  writeChatSettings(
                    confirmation.kind === 'delete'
                      ? { confirmDelete: false }
                      : { confirmArchive: false },
                  )
                setConfirmation(null)
                void confirmation.action()
              }}
            />
          )}
          {closeRunning && (
            <ConfirmDialog
              title="Stop this agent?"
              body="It's still working. Keep it running and find it in the sidebar."
              confirmLabel="Stop and close"
              secondaryLabel="Keep running"
              onCancel={() => setCloseRunning(null)}
              onConfirm={(dontAskAgain) => {
                if (dontAskAgain) writeChatSettings({ closeRunningTab: 'stop' })
                void stopActiveChatSession(closeRunning.id, closeRunning.projectId)
                updateDevTabs(closeRunning.projectId, (tabs) =>
                  closeSessionTab(tabs, closeRunning.id),
                )
                setCloseRunning(null)
              }}
              onSecondary={(dontAskAgain) => {
                if (dontAskAgain) writeChatSettings({ closeRunningTab: 'keep' })
                updateDevTabs(closeRunning.projectId, (tabs) =>
                  closeSessionTab(tabs, closeRunning.id),
                )
                setCloseRunning(null)
              }}
            />
          )}
          {projectError && (
            <div
              role="alert"
              className="fixed right-4 top-12 z-[60] max-w-sm rounded-control border border-app-error/60 bg-app-surface px-3 py-2 text-xs text-app shadow-2xl"
            >
              {projectError}
            </div>
          )}
          {/* Top Shell Header */}
          <ShellHeader
            onOpenCommandPalette={() => setIsCommandPaletteOpen(true)}
            onToggleLeftSidebar={mode === 'settings' ? undefined : toggleNavigation}
            navOpen={navOpen}
            navAligned={geometry.nav > 0}
            navResize={mode === 'dev' ? geometry.navResize : undefined}
            panelSurface={mode !== 'settings'}
            rightResize={mode === 'dev' ? geometry.rightResize : undefined}
            rightTabs={rightVisible && rightTool === 'browser'}
            rightSurface={mode === 'dev' && rightVisible && rightTool === 'terminal'}
            rightTools={
              mode === 'dev' &&
              currentProject && (
                <DevToolTabs
                  language={language}
                  selected={rightVisible ? rightItem : null}
                  codeTools={showCodeTools}
                  layout={compactBrowser ? 'browser' : devLayout}
                  compact={geometry.compact}
                  terminalBelow={terminalBelow ? terminalBelowOpen : null}
                  tabsSlotRef={setBrowserTabsSlot}
                  onSelect={selectDevTool}
                  onActivate={(tool) => {
                    if (tool === 'terminal' && terminalBelowOpen) return hideTerminalBelow()
                    flushSync(() => selectDevTool(tool))
                    if (tool === 'browser') focusDevBrowser()
                    else if (tool === 'terminal') focusRightTerminal()
                  }}
                  onLayoutChange={handleDevLayoutChange}
                  onToggleSide={toggleRightSide}
                  onTerminalBelow={moveTerminalBelow}
                />
              )
            }
          />

          {/* Main App Workspace Layout */}
          <div data-shell-workspace className="relative min-h-0 flex-1 flex overflow-hidden">
            {/* Left Sidebar: ONLY shown in Chat and Dev modes (Hidden in Settings for full-screen mode, Requirement 7) */}
            <SlidePane
              side="left"
              open={navOpen}
              toggles={0}
              className={
                navOverlay
                  ? 'absolute inset-y-0 left-0 z-20 w-[var(--nav-overlay-width)] shadow-2xl'
                  : undefined
              }
            >
              <ShellSidebar
                width={navOverlay ? '100%' : 'var(--nav-width)'}
                resize={geometry.navResize}
                newChatSignal={newChatSignal}
                mode={mode}
                onChangeMode={(next) => {
                  setOverlayNavOpen(false)
                  handleModeChange(next)
                }}
                threads={threadsWithApprovals(threads, [
                  { projectId: currentProject?.id, tasks },
                  { projectId: activeThread?.projectId, tasks: activeThreadTasks },
                ])}
                agentStatuses={agentStatuses}
                sessionProjectIds={sessionProjectIds.current}
                activeThreadId={activeThreadId}
                onSelectThread={setActiveThreadId}
                onNewChat={handleNewChat}
                onDeleteChat={handleDeleteChat}
                projects={sidebarProjects}
                activeProjectId={activeProjectId}
                onSelectProject={(id) => {
                  setOverlayNavOpen(false)
                  handleSelectProject(id)
                }}
                onNewProject={(action) => {
                  void handleNewProject(action)
                }}
                onOpenAgentSettings={() => handleOpenSettings('providers')}
                onOpenSettings={() => handleOpenSettings()}
                onOpenProjectSettings={handleOpenProjectSettings}
                activeAgentId={activeAgentId}
                onSelectAgent={handleSelectAgent}
                onCloseAgent={handleCloseAgent}
                onStopAgent={handleStopAgent}
                onDeleteProject={handleDeleteProject}
                onCreateAgentInProject={handleCreateAgentInProject}
              />
            </SlidePane>

            {/* Panel: everything right of the sidebar, a lighter surface under the header */}
            <div
              className={`flex-1 min-w-0 flex overflow-hidden ${mode === 'settings' ? '' : 'bg-app-surface'}`}
            >
              {/* Center Canvas / Views */}
              <div className="flex-1 min-w-0 flex overflow-hidden">
                {/* VIEW 1: CHAT */}
                {mode === 'chat' &&
                  (!activeThread?.projectId || !deletingProjectIds.has(activeThread.projectId)) && (
                    <OrchestChatView
                      profile={profile}
                      language={language}
                      mode={mode}
                      thread={activeThread}
                      tasks={[]}
                      approvals={{}}
                      projectName={
                        projects.find((project) => project.id === activeThread?.projectId)?.name
                      }
                      projectPath={
                        projects.find((project) => project.id === activeThread?.projectId)?.path
                      }
                      projectExists={
                        !activeThread?.projectId ||
                        (!deletingProjectIds.has(activeThread.projectId) &&
                          projects.some((project) => project.id === activeThread.projectId))
                      }
                      onTurnSettled={() => {
                        if (activeThread)
                          return settleChatTurn(activeThread.id, activeThread.projectId).catch(
                            () => {},
                          )
                      }}
                      onSendMessage={handleSendMessage}
                      onApproveHeldTask={handleApproveHeldTask}
                      onViewEvidence={(runId) => {
                        if (activeThread?.projectId) openWork(activeThread.projectId, 'runs', runId)
                      }}
                      onRetryTask={handleApproveHeldTask}
                      onApplyTask={handleApplyTask}
                      onCommitRunTask={handleCommitRunTask}
                      onRejectHeldTask={handleRejectHeldTask}
                      sessionStatus={sessionStatus}
                      onSlashCommand={handleSlashCommand}
                      onOpenDev={() => handleModeChange('dev')}
                    />
                  )}

                {/* VIEW 2: DEV WORKSPACE */}
                {devMounted && (
                  <div
                    className={
                      mode === 'settings'
                        ? 'hidden'
                        : 'relative flex min-w-0 flex-1 flex-col overflow-hidden'
                    }
                  >
                    <div
                      data-dev-browser-workspace
                      className="relative flex min-h-0 min-w-0 flex-1 overflow-hidden"
                    >
                      <div
                        ref={devWorkPanel}
                        id="dev-work-panel"
                        {...(activeDevTab && {
                          role: 'tabpanel',
                          'aria-labelledby': devWorkTabId(activeDevTab.id),
                        })}
                        tabIndex={-1}
                        className={`w-[var(--thread-width)] shrink-0 flex flex-col ${browserOnly ? '' : 'overflow-hidden'}`}
                      >
                        <DevSessionTabs
                          visible={mode === 'dev'}
                          onOpenSettings={() => handleOpenSettings('providers')}
                          onOpenTerminal={showCodeTools ? handleOpenTerminal : undefined}
                          agents={
                            sidebarProjects.find((project) => project.id === currentProject?.id)
                              ?.agents ?? []
                          }
                          state={activeDevTabs}
                          agentStatuses={agentStatuses}
                          dirtyFileTabs={dirtyFileTabs}
                          projectId={activeProjectId}
                          onSelect={(id) => {
                            flushSync(() => {
                              if (compactBrowser) {
                                handleDevLayoutChangeWithoutFocus('split')
                              } else if (browserOnly) {
                                if (browserTargets.some((target) => target.id === id))
                                  setBrowserEditorOpen(true)
                                else handleDevLayoutChangeWithoutFocus('split')
                              }
                              selectDevTab(id)
                            })
                            if (!focusDevEditor()) devWorkPanel.current?.focus()
                          }}
                          onPin={(request) =>
                            updateDevTabs(activeProjectId, (tabs) => openPathTab(tabs, request))
                          }
                          onClose={(id) => closeDevTab(activeProjectId, id)}
                          onNew={(action) => {
                            if (browserOnly) handleDevLayoutChangeWithoutFocus('split')
                            if (action.kind === 'create-session') {
                              handleCreateAgentInProject(
                                activeProjectId,
                                action.agent,
                                '',
                                'OpenCode',
                              )
                            } else {
                              updateDevTabs(activeProjectId, (tabs) =>
                                openNewTab(tabs, undefined, action.agent),
                              )
                            }
                          }}
                        />
                        {browserOnly && !compactBrowser && (
                          <div className="flex flex-col items-center gap-2 pt-3">
                            <Tooltip content="Open composer">
                              <button
                                type="button"
                                data-dev-composer-toggle
                                aria-label="Open composer"
                                aria-expanded={browserEditorOpen && !!targetId}
                                disabled={!targetId}
                                onClick={openBrowserEditor}
                                className="relative grid size-8 place-items-center rounded-control hover:bg-app-hover disabled:opacity-50"
                              >
                                <MessageSquare aria-hidden size={16} />
                                {stagedPicks.length > 0 && (
                                  <span
                                    data-note-count
                                    className="absolute -right-1 -top-1 grid min-w-4 place-items-center rounded-pill bg-app-accent px-1 text-[11px] text-white"
                                  >
                                    {stagedPicks.length}
                                  </span>
                                )}
                              </button>
                            </Tooltip>
                            {activeAgent &&
                              (() => {
                                const session = sidebarProjects
                                  .find(({ id }) => id === activeProjectId)
                                  ?.agents.find(({ id }) => id === activeAgent.id)
                                const held = activeThread?.messages.some(
                                  (message) => message.taskHeld && message.proposedTask,
                                )
                                const indicator = agentIndicator(
                                  activeAgent.id,
                                  held ? 'waiting_approval' : session?.status,
                                  agentStatuses,
                                )
                                const label =
                                  indicator === 'approval' ? 'Review approval' : 'Open session'
                                return (
                                  <Tooltip content={label}>
                                    <button
                                      type="button"
                                      aria-label={label}
                                      onClick={() => handleDevLayoutChange('split')}
                                      className="grid size-8 place-items-center rounded-control hover:bg-app-hover"
                                    >
                                      <AgentStatusIcon
                                        indicator={indicator}
                                        icon={<PanelLeftOpen aria-hidden size={16} />}
                                      />
                                    </button>
                                  </Tooltip>
                                )
                              })()}
                          </div>
                        )}
                        <div
                          hidden={
                            browserOnly ||
                            (activeDevTab?.type !== 'diff' && activeDevTab?.type !== 'file')
                          }
                          className="flex min-h-0 flex-1 flex-col overflow-hidden"
                        >
                          {activeDevTab?.type === 'diff' ? (
                            <DevDiffPanel
                              key={`${activeProjectId}:${activeDevTab.path}`}
                              projectId={activeProjectId}
                              path={activeDevTab.path}
                              revision={diffRevision}
                              onOpenFile={handleOpenFile}
                            />
                          ) : activeDevTab?.type === 'file' ? (
                            <DevFilePanel
                              key={activeProjectId}
                              projectId={activeProjectId}
                              projectPath={projects.find((p) => p.id === activeProjectId)?.path}
                              path={activeDevTab.path}
                              onClose={(path) => closeDevTab(activeProjectId, `file:${path}`)}
                            />
                          ) : null}
                        </div>
                        {activeDevTab &&
                        activeDevTab.type !== 'diff' &&
                        activeDevTab.type !== 'file' &&
                        activeDevTab.type !== 'process' &&
                        activeAgent?.agent !== 'opencode' &&
                        currentProject &&
                        !deletingProjectIds.has(currentProject.id) ? (
                          <OrchestDevWorkspace
                            codes={codes}
                            language={language}
                            mode={mode === 'settings' ? 'dev' : mode}
                            key={
                              (activeDevTab && devTabKeys.current.get(activeDevTab.id)) ??
                              activeDevTab?.id ??
                              activeProjectId
                            }
                            activeProject={currentProject}
                            activeAgent={activeAgent}
                            obscured={mode === 'settings'}
                            browserComposer={
                              browserOnly
                                ? browserEditorOpen && activeAgent
                                  ? composerPlacement
                                  : 'hidden'
                                : undefined
                            }
                            onCollapseComposer={() => {
                              setBrowserEditorOpen(false)
                              devWorkPanel.current
                                ?.querySelector<HTMLButtonElement>('[data-dev-composer-toggle]')
                                ?.focus()
                            }}
                            messageContext={messageContext}
                            browserSelection={
                              stagedPicks.length > 0 && (
                                <div
                                  className="mb-1 flex max-h-40 flex-wrap gap-1 overflow-auto text-xs"
                                  data-browser-selection
                                >
                                  {stagedPicks.map((pick, index) => (
                                    <BrowserNoteChip
                                      key={pick.id}
                                      pick={pick}
                                      number={index + 1}
                                      domain={pickDomain(pick)}
                                      onOpen={pick.queued ? undefined : () => openNote(pick)}
                                      onReselect={
                                        pick.missing && !pick.queued && !pick.closed
                                          ? () => {
                                              reselectId.current = pick.id
                                              if (!rightVisible || rightTool !== 'browser')
                                                selectDevTool('browser')
                                              if (pick.tabId)
                                                flushSync(() =>
                                                  announcePreviewTab({
                                                    projectId: activeProjectId,
                                                    tabId: pick.tabId as string,
                                                  }),
                                                )
                                              clickSelectElement(true)
                                            }
                                          : undefined
                                      }
                                      removeLabel={
                                        stagedPicks.length > 1
                                          ? `Remove selection ${index + 1}`
                                          : 'Remove selection'
                                      }
                                      onRemove={() =>
                                        updateBrowserPicks((list) => removePicks(list, [pick.id]))
                                      }
                                    />
                                  ))}
                                </div>
                              )
                            }
                            messages={activeThread?.messages ?? []}
                            tasks={activeThreadTasks}
                            approvals={
                              approvals?.projectId === activeThread?.projectId
                                ? approvals?.byRun
                                : {}
                            }
                            onApproveHeldTask={handleApproveHeldTask}
                            onRejectHeldTask={handleRejectHeldTask}
                            onRetryTask={handleApproveHeldTask}
                            onApplyTask={handleApplyTask}
                            onCommitRunTask={handleCommitRunTask}
                            onViewEvidence={(runId) => {
                              if (activeThread?.projectId)
                                openWork(activeThread.projectId, 'runs', runId)
                            }}
                            newSessionAgent={
                              activeDevTab.type === 'new' ? activeDevTab.agent : undefined
                            }
                            onCloseAgent={handleCloseAgent}
                            onSendMessage={handleDevSendMessage}
                            onTimelinePending={handleDevTimelinePending}
                            onRunCommand={handleRunCommand}
                            sessionStatus={sessionStatus}
                            onSlashCommand={handleSlashCommand}
                            onContinueSession={(message) => {
                              if (!activeAgent) return
                              handleCreateAgentInProject(
                                currentProject.id,
                                activeAgent.agent ?? '',
                                activeAgent.model,
                                'New conversation',
                                message,
                                activeAgent.effort,
                              )
                            }}
                          />
                        ) : null}
                        {currentProject &&
                          activeDevTabs.tabs.map((tab) => {
                            const isProcess = tab.type === 'process'
                            if (
                              !isProcess &&
                              !(
                                tab.type === 'session' &&
                                currentProject.agents.some(
                                  (agent) => agent.id === tab.id && agent.agent === 'opencode',
                                )
                              )
                            )
                              return null
                            return (
                              <div
                                key={tab.id}
                                hidden={browserOnly || tab.id !== activeDevTabs.activeId}
                                className="flex-1 min-h-0 min-w-0 overflow-hidden"
                              >
                                <OpenCodeTerminal
                                  projectId={currentProject.id}
                                  kind={isProcess ? 'process' : 'opencode'}
                                  processId={isProcess ? tab.id : undefined}
                                />
                              </div>
                            )
                          })}
                      </div>
                      {Array.from(devProjectIds, (id) => {
                        const project = projects.find((candidate) => candidate.id === id)
                        if (!project) return null
                        const selectedProject = project.id === currentProjectId
                        const visible = selectedProject && rightVisible
                        return (
                          <div
                            key={project.id}
                            hidden={!visible}
                            className="h-full w-[var(--dev-right-width)] shrink-0 bg-app-bg"
                          >
                            <div
                              ref={selectedProject ? devBrowserPanel : undefined}
                              id={selectedProject ? 'dev-tool-panel-browser' : undefined}
                              role="tabpanel"
                              aria-labelledby={selectedProject ? 'dev-tool-tab-browser' : undefined}
                              hidden={!visible || rightTool !== 'browser'}
                              className="h-full w-full"
                              style={
                                selectedProject && browserOnly
                                  ? ({
                                      paddingTop: composerSpace || undefined,
                                      '--browser-composer-cover': `${composerCover}px`,
                                    } as React.CSSProperties)
                                  : undefined
                              }
                              data-dev-preview={selectedProject ? '' : undefined}
                            >
                              <ResizableAside
                                side="right"
                                width="100%"
                                resize={
                                  visible && rightTool === 'browser'
                                    ? geometry.rightResize
                                    : undefined
                                }
                                className="h-full flex flex-col"
                              >
                                <DevPreviewPanel
                                  projectId={project.id}
                                  liveSessionId={
                                    selectedProject &&
                                    activeAgentId &&
                                    runningSessionIds.has(activeAgentId)
                                      ? activeAgentId
                                      : null
                                  }
                                  onOpenSettings={() => handleOpenSettings('browser')}
                                  onOpenTerminal={selectedProject ? handleOpenTerminal : undefined}
                                  onServerLogs={(server) =>
                                    handleServerLogs({ ...server, project: project.id })
                                  }
                                  active={visible && rightTool === 'browser'}
                                  tabsSlot={browserTabsSlot}
                                  note={selectedProject ? noteFor(project.id) : undefined}
                                  browserPickIds={(selectedProject
                                    ? visiblePicks(browserPicks[project.id] ?? [], targetId)
                                    : (browserPicks[project.id] ?? [])
                                  ).map((pick) => pick.id)}
                                  onBrowserPick={
                                    selectedProject && targetId
                                      ? (part) => receiveBrowserPick(part, targetId)
                                      : undefined
                                  }
                                  onBrowserPickMissing={(id) =>
                                    selectedProject &&
                                    updateBrowserPicks((list) =>
                                      markMissing(list, (pick) => pick.id === id),
                                    )
                                  }
                                  onBrowserPageLoad={(url, tabId) =>
                                    selectedProject &&
                                    updateBrowserPicks((list) =>
                                      markMissing(
                                        list,
                                        (pick) =>
                                          pick.tabId === tabId && samePage(pickUrl(pick), url),
                                      ),
                                    )
                                  }
                                  onBrowserTabClosed={(tabId) =>
                                    selectedProject &&
                                    updateBrowserPicks((list) =>
                                      list.map((pick) =>
                                        pick.tabId === tabId ? { ...pick, closed: true } : pick,
                                      ),
                                    )
                                  }
                                />
                              </ResizableAside>
                            </div>
                            {showCodeTools && (
                              <div
                                role="tabpanel"
                                id={selectedProject ? 'dev-tool-panel-files' : undefined}
                                data-dev-inspector={selectedProject ? '' : undefined}
                                aria-labelledby={
                                  selectedProject
                                    ? `dev-tool-tab-${inspectorSections[project.id] ?? 'files'}`
                                    : undefined
                                }
                                hidden={!visible || rightTool !== 'files'}
                                className="h-full"
                              >
                                <OrcaRightInspector
                                  activeProject={selectedProject}
                                  section={inspectorSections[project.id] ?? 'files'}
                                  resize={
                                    visible && rightTool === 'files'
                                      ? geometry.rightResize
                                      : undefined
                                  }
                                  codes={codes}
                                  currentProject={project}
                                  projects={projects}
                                  activeFilePath={
                                    activeDevTab?.type === 'file' ? activeDevTab.path : null
                                  }
                                  activeDiffPath={
                                    activeDevTab?.type === 'diff' ? activeDevTab.path : null
                                  }
                                  onOpenDiff={(request) => {
                                    if (browserOnly) handleDevLayoutChangeWithoutFocus('split')
                                    updateDevTabs(activeProjectId, (tabs) =>
                                      openPathTab(tabs, request),
                                    )
                                  }}
                                  onDiffRefresh={() => setDiffRevision((value) => value + 1)}
                                  onOpenFile={handleOpenFile}
                                  historySessions={historySessions}
                                  onRestoreAgentToSidebar={handleRestoreAgent}
                                  onDeleteHistorySession={handleDeleteHistorySession}
                                />
                              </div>
                            )}
                          </div>
                        )
                      })}
                    </div>
                    {terminalBelowOpen && (
                      <div className="shrink-0" style={{ height: terminalDock.height }} />
                    )}
                    {/* Fuera de la columna derecha: moverla cambia su CSS, no su padre, y el PTY sigue. */}
                    {showCodeTools &&
                      Array.from(devProjectIds, (id) => {
                        if (!projects.some((project) => project.id === id)) return null
                        const selectedProject = id === currentProjectId
                        const visible = selectedProject && terminalVisible
                        return (
                          <div
                            key={id}
                            {...(!terminalBelow && {
                              role: 'tabpanel',
                              'aria-labelledby': selectedProject
                                ? 'dev-tool-tab-terminal'
                                : undefined,
                            })}
                            id={selectedProject ? 'dev-tool-panel-terminal' : undefined}
                            hidden={!visible}
                            data-dev-terminal={
                              selectedProject ? (terminalBelow ? 'bottom' : 'right') : undefined
                            }
                            className={`absolute right-0 bottom-0 ${terminalBelow ? 'left-0' : 'top-0 w-[var(--dev-right-width)]'}`}
                            style={terminalBelow ? { height: terminalDock.height } : undefined}
                          >
                            {visible && terminalBelow && (
                              <ResizeSeparator side="bottom" control={terminalDock.resize} />
                            )}
                            <ResizableAside
                              side="right"
                              width="100%"
                              resize={visible && !terminalBelow ? geometry.rightResize : undefined}
                              className="flex h-full flex-col bg-app-surface"
                            >
                              {terminalBelow && (
                                <div className="flex h-9 shrink-0 items-center justify-between pr-2 pl-4 text-xs text-app-muted">
                                  Terminal
                                  <Tooltip
                                    content={
                                      language === 'es' ? 'Pasar a la derecha' : 'Move to right'
                                    }
                                  >
                                    <button
                                      type="button"
                                      aria-label={
                                        language === 'es' ? 'Pasar a la derecha' : 'Move to right'
                                      }
                                      onClick={moveTerminalRight}
                                      className="grid size-[30px] shrink-0 place-items-center rounded-control hover:bg-app-hover hover:text-app"
                                    >
                                      <PanelRight aria-hidden size={17} />
                                    </button>
                                  </Tooltip>
                                </div>
                              )}
                              <div className="min-h-0 flex-1">
                                {(openTerminals.has(id) || visible) && (
                                  <OpenCodeTerminal
                                    projectId={id}
                                    kind="shell"
                                    focusOnMount={false}
                                    pendingInput={terminalInputs.filter(
                                      (input) => input.projectId === id,
                                    )}
                                    onInputConsumed={(inputId) =>
                                      setTerminalInputs((pending) =>
                                        pending.filter((input) => input.id !== inputId),
                                      )
                                    }
                                  />
                                )}
                              </div>
                            </ResizableAside>
                          </div>
                        )
                      })}
                  </div>
                )}

                {/* VIEW 3: SETTINGS (Full screen mode without sidebar, hosts project tasks, runs, specs, etc.) */}
                {mode === 'settings' && (
                  <OrchestSettingsView
                    key={`${settingsSection}:${settingsProjectTab}:${workRequest}`}
                    settingsSearchSignal={settingsSearchSignal}
                    onBackToApp={() => {
                      flushSync(() => {
                        if (settingsReturnProject.current)
                          handleSelectProject(settingsReturnProject.current)
                        settingsReturnProject.current = null
                        setMode(previousMode || 'dev')
                      })
                      if (previousMode === 'dev') {
                        const previous = settingsReturnFocus.current
                        if (settingsSection === 'browser') {
                          devBrowserPanel.current
                            ?.querySelector<HTMLButtonElement>('[aria-label="Browser options"]')
                            ?.focus()
                        } else if (previous?.isConnected) previous.focus()
                        else if (!focusDevEditor()) devWorkPanel.current?.focus()
                      }
                    }}
                    projects={projects}
                    onProjectUpdated={(updated) =>
                      setProjects((rows) =>
                        rows.map((project) =>
                          project.id === updated.id
                            ? { ...project, ...updated, agents: project.agents }
                            : project,
                        ),
                      )
                    }
                    activeProjectId={activeProjectId}
                    onSelectProject={(id) => {
                      if (id !== activeProjectId) settingsReturnProject.current = null
                      setEvidenceRunId(undefined)
                      handleSelectProject(id)
                    }}
                    onShowWork={setShownWork}
                    onSelectProjectTab={() => setEvidenceRunId(undefined)}
                    renderWork={(view, projectId) =>
                      currentProject?.id === projectId && (
                        <WorkView
                          key={projectId}
                          projectId={projectId}
                          view={view}
                          runId={evidenceRunId}
                          onViewRun={(runId) => openWork(projectId, 'runs', runId)}
                          tasks={tasks}
                          tasksLoading={attentionTasksProject !== projectId}
                          runsLoading={runsProject !== projectId}
                          taskError={taskRunError?.message || taskError}
                          onOpenTaskRouting={
                            taskRunError?.code === 'role_unassigned'
                              ? () => handleOpenSettings('model_routing')
                              : undefined
                          }
                          runs={runs}
                          runsError={runsError}
                          onRunTask={(id) => void handleRunTask(id)}
                          onExplainTask={handleExplainTask}
                          onRunNextTask={() => void handleRunNextTask()}
                          canRunNextTask={Boolean(getRunnableTask(tasks)) && !runningTaskId}
                          taskRunBusy={Boolean(runningTaskId)}
                        />
                      )
                    }
                    onAddProject={(action) => {
                      void handleNewProject(action)
                    }}
                    currentTheme={theme}
                    onSelectTheme={setTheme}
                    language={language}
                    onSelectLanguage={setLanguage}
                    initialSection={settingsSection}
                    initialProjectTab={settingsProjectTab}
                    projectContext={projectContext}
                    projectContextError={projectContextError}
                    skills={skills}
                    instincts={instincts}
                    onFindLibrarySkills={handleFindLibrarySkills}
                    onAddLibrarySkill={handleAddLibrarySkill}
                    onRemoveLibrarySkill={handleRemoveLibrarySkill}
                    onEnableSkill={handleEnableSkill}
                    onSetLibrarySkillPhases={handleSetLibrarySkillPhases}
                    onApproveInstinct={handleApproveInstinct}
                    onRejectInstinct={handleRejectInstinct}
                    onSetInstinctStatus={handleSetInstinctStatus}
                    onPreviewGraduation={handlePreviewGraduation}
                    onGraduateInstinct={handleGraduateInstinct}
                    onAddInstinct={handleAddInstinct}
                    onUpdateInstinct={handleUpdateInstinct}
                    projectTabsLoading={projectTabsLoading}
                    projectTabsError={projectTabsError}
                    onPurgeProjectData={handlePurgeProjectData}
                    onResetOrchestos={handleResetOrchestos}
                    onOpenChat={() => setMode('chat')}
                    onViewTasks={(projectId) => openWork(projectId, 'tasks')}
                    onViewRun={(projectId, runId) => openWork(projectId, 'runs', runId)}
                  />
                )}
              </div>
            </div>
          </div>
          <ShellStatusBar
            servers={
              mode === 'dev' && currentProjectId
                ? {
                    projectId: currentProjectId,
                    entries: allDevServers,
                    projects: projects.map(({ id, name }) => ({ id, name })),
                    onOpen: (server) => {
                      const projectId = server.project
                      if (!server.url || !projectId) return
                      if (projectId === currentProjectId && !rightWorkspaceOpen)
                        rememberRightPanelFocus()
                      showServerTab(projectId, server.url)
                      // Antes de guardar: después pisaría un cambio de proyecto posterior.
                      if (projectId !== currentProjectId) handleSelectProject(projectId)
                      void savePreviewUrl(projectId, server.url)
                        .then(() => {
                          setDevTools((selected) => ({ ...selected, [projectId]: 'browser' }))
                          setRightWorkspaces((opened) => ({ ...opened, [projectId]: true }))
                        })
                        .catch(() => {})
                    },
                    onLogs: handleServerLogs,
                  }
                : undefined
            }
            status={sessionStatus}
            refreshing={refreshingUsage}
            onRefresh={() => void refreshUsage()}
          />
          {showCloneProject && (
            <CloneProjectDialog
              projectPath={currentProject?.path}
              onClose={() => setShowCloneProject(false)}
              onCloned={async (project) => {
                setProjects(await listProjects())
                setActiveProjectId(project.id)
              }}
            />
          )}
          <DiscardChangesModal
            isOpen={!!discardTab}
            fileName={discardTab?.path.split('/').pop() ?? ''}
            onClose={() => setDiscardTab(null)}
            onConfirm={() => {
              if (!discardTab) return
              drop(discardTab.projectId, discardTab.path)
              updateDevTabs(discardTab.projectId, (tabs) =>
                closeSessionTab(tabs, `file:${discardTab.path}`),
              )
            }}
          />
          {showCodeTools && isGoToFileOpen && currentProject && (
            <GoToFileDialog
              projectId={currentProject.id}
              onClose={() => setIsGoToFileOpen(false)}
              onOpenFile={(path) => {
                // Entering Dev must not restore tabs over the selected file.
                handleModeChange('dev')
                handleOpenFile(path, { pin: true })
                setIsGoToFileOpen(false)
              }}
            />
          )}
          {/* Global Command Palette (⌘K) with fully functional handlers */}
          <CommandPalette
            isOpen={isCommandPaletteOpen}
            isSettings={mode === 'settings'}
            onClose={() => setIsCommandPaletteOpen(false)}
            onCommand={executeCommand}
            onSelectTab={handleCommandPaletteSelectTab}
            onRunNextTask={() => {
              if (currentProject) openWork(currentProject.id, 'tasks')
              void handleRunNextTask()
            }}
          />
        </TooltipProvider>
      </FileLinksContext.Provider>
    </div>
  )
}
