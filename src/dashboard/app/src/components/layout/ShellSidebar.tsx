import {
  Archive,
  Briefcase,
  ChevronDown,
  ChevronRight,
  Code2,
  Ellipsis,
  MessageSquare,
  Plus,
  Search,
  Settings,
  Square,
  Trash2,
} from 'lucide-react'
import type React from 'react'
import { useEffect, useState } from 'react'
import { Tooltip } from '@/components/ui/tooltip'
import type { AppMode, ChatThread, ProjectItem } from '../../types/orchestos'
import { AgentLauncher } from '../common/AgentLauncher'
import {
  AgentStatusIcon,
  type AgentStatusSets,
  agentIndicator,
  projectIndicators,
} from '../common/AgentStatusIcon'
import { type ProjectAddAction, ProjectAddButton } from '../common/ProjectAddButton'
import { ProjectIcon } from '../common/ProjectIcon'
import { ProviderLogo } from '../common/ProviderLogos'
import { ResizableAside, type ResizeControl } from '../common/ResizableAside'
import { DeleteProjectModal } from './DeleteProjectModal'
import { NewAgentSelectorModal } from './NewAgentSelectorModal'

interface ShellSidebarProps {
  width: string
  resize?: ResizeControl
  newChatSignal: number
  mode: AppMode
  onChangeMode: (mode: AppMode) => void
  threads: ChatThread[]
  agentStatuses: AgentStatusSets
  sessionProjectIds: ReadonlyMap<string, string>
  activeThreadId: string
  onSelectThread: (id: string) => void
  onNewChat: (
    cliId?: string,
    model?: string,
    title?: string,
    projectId?: string | null,
    firstMessage?: string,
  ) => void
  onDeleteChat?: (id: string) => void
  projects: ProjectItem[]
  activeProjectId: string
  onSelectProject: (id: string) => void
  onNewProject?: (action: ProjectAddAction) => void
  onOpenAgentSettings: () => void
  onOpenSettings?: () => void
  onOpenProjectSettings?: (projectId: string) => void
  onOpenWork: (projectId: string) => void
  onDeleteProject?: (projectId: string) => void
  activeAgentId?: string | null
  onSelectAgent?: (agentId: string, projectId: string) => void
  onCloseAgent?: (agentId: string, projectId: string) => void
  onStopAgent?: (agentId: string, projectId: string) => Promise<boolean>
  onCreateAgentInProject?: (projectId: string, cliId: string, model: string, title: string) => void
}

export const ShellSidebar: React.FC<ShellSidebarProps> = ({
  width,
  resize,
  newChatSignal,
  mode,
  onChangeMode,
  threads,
  agentStatuses,
  sessionProjectIds,
  activeThreadId,
  onSelectThread,
  onNewChat,
  onDeleteChat,
  projects,
  activeProjectId,
  onSelectProject,
  onNewProject,
  onOpenSettings,
  onOpenAgentSettings,
  onOpenProjectSettings,
  onOpenWork,
  onDeleteProject,
  activeAgentId,
  onSelectAgent,
  onCloseAgent,
  onStopAgent,
  onCreateAgentInProject,
}) => {
  const [chatSearch, setChatSearch] = useState('')
  const [expandedProjects, setExpandedProjects] = useState<Record<string, boolean>>({
    orchestos: true,
    notes: true,
    sala_despecho: true,
  })

  // Modals state
  const [launcher, setLauncher] = useState<{
    project: ProjectItem
    anchor: { left: number; top: number }
    lastAgent: string
  } | null>(null)
  const [projectToDelete, setProjectToDelete] = useState<ProjectItem | null>(null)
  const [activeMenuProjectId, setActiveMenuProjectId] = useState<string | null>(null)
  const [isNewChatAgentModalOpen, setIsNewChatAgentModalOpen] = useState(false)
  const [activeMenuAgentId, setActiveMenuAgentId] = useState<string | null>(null)
  const [stoppingAgentIds, setStoppingAgentIds] = useState<ReadonlySet<string>>(() => new Set())

  useEffect(() => {
    if (newChatSignal > 0) setIsNewChatAgentModalOpen(true)
  }, [newChatSignal])

  const toggleProjectExpand = (id: string) => {
    setExpandedProjects((prev) => ({ ...prev, [id]: !prev[id] }))
  }

  const stopAgent = async (agentId: string, projectId: string) => {
    setStoppingAgentIds((prev) => new Set(prev).add(agentId))
    if (await onStopAgent?.(agentId, projectId)) return
    setStoppingAgentIds((prev) => new Set([...prev].filter((id) => id !== agentId)))
  }

  // Accepting the request does not end the turn: stay blocked until the session stops running.
  useEffect(() => {
    setStoppingAgentIds((prev) => {
      const next = [...prev].filter((id) => agentStatuses.runningSessionIds.has(id))
      return next.length === prev.size ? prev : new Set(next)
    })
  }, [agentStatuses.runningSessionIds])

  const filteredThreads = threads.filter(
    (t) => !t.projectId && t.title.toLowerCase().includes(chatSearch.toLowerCase()),
  )
  const indicators = projectIndicators(projects, sessionProjectIds, agentStatuses)

  return (
    <ResizableAside
      side="left"
      width={width}
      resize={resize}
      className="flex-shrink-0 bg-app-bg flex flex-col justify-between select-none text-app z-10"
    >
      {/* Top Segmented Controls: [ Chat ] vs [ </> Dev ] */}
      <div className="p-3">
        <div className="grid grid-cols-2 gap-0.5 rounded-control bg-app-surface p-0.5">
          <button
            type="button"
            onClick={() => onChangeMode('chat')}
            className={`flex items-center justify-center gap-2 rounded-control px-3 py-1 text-xs font-medium outline-none transition-colors ${
              mode === 'chat'
                ? 'bg-app-elevated text-app [[data-theme=light]_&]:bg-app-card'
                : 'text-app-muted hover:text-app'
            }`}
          >
            <MessageSquare className="w-4 h-4 text-app-muted" />
            <span>Chat</span>
          </button>

          <button
            type="button"
            onClick={() => onChangeMode('dev')}
            className={`flex items-center justify-center gap-2 rounded-control px-3 py-1 text-xs font-medium outline-none transition-colors ${
              mode === 'dev'
                ? 'bg-app-elevated text-app [[data-theme=light]_&]:bg-app-card'
                : 'text-app-muted hover:text-app'
            }`}
          >
            <Code2 className="w-4 h-4 text-app-muted" />
            <span>Dev</span>
          </button>
        </div>
      </div>

      {/* MODE 1: CHAT MODE SIDEBAR */}
      {mode === 'chat' && (
        <div className="flex-1 flex flex-col overflow-hidden">
          {/* New Chat Button */}
          <div className="p-3 pb-2">
            <button
              type="button"
              onClick={() => setIsNewChatAgentModalOpen(true)}
              className="w-full flex h-7 items-center gap-2 px-2 rounded-control text-[12.5px] font-medium text-app-muted hover:bg-app-surface hover:text-app transition-colors"
            >
              <Plus className="w-4 h-4 text-app-muted" />
              <span>New chat</span>
            </button>
          </div>

          {/* CHATS Header + Search Input */}
          <div className="px-3 pt-2 pb-1.5">
            <div className="px-2 text-[11px] font-semibold text-app-muted mb-2">Chats</div>
            <div className="relative">
              <Search className="w-4 h-4 text-app-muted absolute left-2 top-1.5" />
              <input
                type="text"
                value={chatSearch}
                onChange={(e) => setChatSearch(e.target.value)}
                placeholder="Search chats"
                className="h-7 w-full rounded-control bg-app-surface pl-8 pr-2.5 text-[12.5px] text-app outline-none placeholder:text-app-muted"
              />
            </div>
          </div>

          {/* Chat List */}
          <div className="flex-1 overflow-y-auto px-2 py-1 space-y-0.5">
            {filteredThreads.length === 0 ? (
              <div className="px-3 py-6 text-center text-xs text-app-muted">
                No conversations yet
              </div>
            ) : (
              filteredThreads.map((thread) => {
                const isActive = thread.id === activeThreadId
                const indicator = agentIndicator(thread.id, thread.status, agentStatuses)
                const title = (
                  <span className={indicator === 'done' ? 'truncate font-semibold' : 'truncate'}>
                    {thread.title}
                  </span>
                )
                return (
                  // biome-ignore lint/a11y/useSemanticElements: La fila contiene el botón de borrar; un button crearía botones anidados.
                  <div
                    key={thread.id}
                    data-thread-id={thread.id}
                    role="button"
                    tabIndex={0}
                    onClick={() => onSelectThread(thread.id)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault()
                        onSelectThread(thread.id)
                      }
                    }}
                    className={`w-full group relative flex h-7 items-center justify-between gap-2 px-2 rounded-control text-[12.5px] font-medium text-left cursor-pointer transition-colors ${
                      isActive
                        ? 'bg-app-surface text-app'
                        : 'text-app-muted hover:text-app hover:bg-app-surface'
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0 pr-2">
                      <AgentStatusIcon
                        icon={<ProviderLogo id={thread.agent} />}
                        indicator={indicator}
                      />
                      {thread.title ? (
                        <Tooltip content={thread.title} side="right">
                          {title}
                        </Tooltip>
                      ) : (
                        title
                      )}
                    </div>

                    {onDeleteChat && (
                      <Tooltip content="Delete chat" side="right">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation()
                            onDeleteChat(thread.id)
                          }}
                          className="opacity-0 group-hover:opacity-100 text-app-muted hover:text-app-error p-0.5 transition-opacity"
                          aria-label="Delete chat"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </Tooltip>
                    )}
                  </div>
                )
              })
            )}
          </div>
        </div>
      )}

      {/* MODE 2: DEV MODE SIDEBAR */}
      {mode === 'dev' && (
        <div className="flex-1 flex flex-col overflow-hidden">
          <div className="px-3 pt-3 pb-2 flex items-center justify-between">
            <span className="px-2 text-[11px] font-semibold text-app-muted">Projects</span>
            <ProjectAddButton
              label="Add or Upload Project"
              onSelect={(action) => onNewProject?.(action)}
            />
          </div>

          <div className="flex-1 overflow-y-auto px-2 py-1 space-y-1">
            {projects.map((proj) => {
              const isExpanded = !!expandedProjects[proj.id]
              const isMenuOpen = activeMenuProjectId === proj.id

              return (
                <div key={proj.id} className="space-y-0.5 relative">
                  {/* Project Row Button: Click only toggles expand/collapse */}
                  <div
                    data-active-project={proj.id === activeProjectId ? '' : undefined}
                    className={`group relative flex h-7 items-center justify-between px-2 rounded-control text-[12.5px] font-medium transition-colors hover:bg-app-surface hover:text-app ${
                      proj.id === activeProjectId ? 'bg-app-surface/60 text-app' : 'text-app-muted'
                    }`}
                  >
                    <Tooltip content={`Toggle ${proj.name} agents`} side="right">
                      <button
                        type="button"
                        onClick={() => {
                          onSelectProject(proj.id)
                          toggleProjectExpand(proj.id)
                        }}
                        className="flex items-center gap-2 min-w-0 flex-1 text-left"
                      >
                        <AgentStatusIcon
                          project
                          indicator={indicators.get(proj.id) ?? 'idle'}
                          icon={
                            <ProjectIcon
                              name={proj.icon}
                              open={isExpanded}
                              className={`w-4 h-4 flex-shrink-0 ${proj.id === activeProjectId ? 'text-app' : 'text-app-muted'}`}
                            />
                          }
                        />
                        {proj.name ? (
                          <Tooltip content={proj.name} side="right">
                            <span className="truncate">{proj.name}</span>
                          </Tooltip>
                        ) : (
                          <span className="truncate">{proj.name}</span>
                        )}
                      </button>
                    </Tooltip>

                    {/* Right side: Chip on normal, Action icons on hover */}
                    <div className="flex items-center relative ml-2">
                      {/* Chip with agent count (visible without hover) */}
                      <span className="text-[11px] tabular-nums text-app-muted flex items-center justify-center group-hover:hidden">
                        {proj.agents.length}
                      </span>

                      {/* 3 icons on hover: Chevron, Ellipsis, Plus */}
                      <div className="hidden group-hover:flex items-center gap-0.5">
                        {/* Chevron expand toggle */}
                        <Tooltip
                          content={isExpanded ? 'Collapse agents' : 'Expand agents'}
                          side="right"
                        >
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation()
                              toggleProjectExpand(proj.id)
                            }}
                            className="p-1 rounded-control text-app-muted hover:text-app hover:bg-app-elevated transition-colors"
                            aria-label={isExpanded ? 'Collapse agents' : 'Expand agents'}
                          >
                            {isExpanded ? (
                              <ChevronDown className="w-3 h-3" />
                            ) : (
                              <ChevronRight className="w-3 h-3" />
                            )}
                          </button>
                        </Tooltip>

                        {/* Ellipsis menu button */}
                        <Tooltip content="Project actions" side="right">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation()
                              setActiveMenuProjectId(isMenuOpen ? null : proj.id)
                            }}
                            className="p-1 rounded-control text-app-muted hover:text-app hover:bg-app-elevated transition-colors"
                            aria-label="Project actions"
                          >
                            <Ellipsis className="w-3 h-3" />
                          </button>
                        </Tooltip>

                        {/* Plus button to create new agent in this project */}
                        <Tooltip content="Launch new agent" side="right">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation()
                              const rect = e.currentTarget.getBoundingClientRect()
                              setLauncher({
                                project: proj,
                                anchor: { left: rect.left, top: rect.bottom + 4 },
                                lastAgent:
                                  localStorage.getItem(`orchestos-dev-agent:${proj.id}`) ?? '',
                              })
                            }}
                            className="p-1 rounded-control text-app-muted hover:text-app hover:bg-app-elevated transition-colors"
                            aria-label="Launch new agent"
                            aria-haspopup="dialog"
                            aria-expanded={launcher?.project.id === proj.id}
                          >
                            <Plus className="w-3 h-3" />
                          </button>
                        </Tooltip>
                      </div>
                    </div>
                  </div>

                  {/* Ellipsis Menu Dropdown: only Project Settings & Delete Project */}
                  {isMenuOpen && (
                    <>
                      <button
                        type="button"
                        aria-label="Close menu"
                        className="fixed inset-0 z-30"
                        onClick={() => setActiveMenuProjectId(null)}
                      />
                      <div className="absolute right-2 top-8 z-40 w-44 rounded-card bg-app-elevated shadow-xl p-1 text-xs space-y-0.5">
                        <button
                          type="button"
                          onClick={() => {
                            setActiveMenuProjectId(null)
                            onOpenWork(proj.id)
                          }}
                          className="w-full text-left px-2.5 py-1.5 rounded-control text-app hover:bg-app-elevated flex items-center gap-2"
                        >
                          <Briefcase className="w-4 h-4 text-app-muted" />
                          <span>Work</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            setActiveMenuProjectId(null)
                            if (onOpenProjectSettings) {
                              onOpenProjectSettings(proj.id)
                            }
                          }}
                          className="w-full text-left px-2.5 py-1.5 rounded-control text-app hover:bg-app-elevated flex items-center gap-2"
                        >
                          <Settings className="w-4 h-4 text-app-muted" />
                          <span>Project settings</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            setActiveMenuProjectId(null)
                            setProjectToDelete(proj)
                          }}
                          className="w-full text-left px-2.5 py-1.5 rounded-control text-app-error hover:bg-app-surface flex items-center gap-2"
                        >
                          <Trash2 className="w-4 h-4 text-app-error" />
                          <span>Delete project</span>
                        </button>
                      </div>
                    </>
                  )}

                  {/* Sub-agents if expanded: nested list with vertical line on the left */}
                  {isExpanded && proj.agents.length > 0 && (
                    <div className="ml-3 pl-3 py-0.5 space-y-0.5">
                      {proj.agents.map((ag) => {
                        const isAgentActive = activeAgentId === ag.id
                        const indicator = agentIndicator(ag.id, ag.status, agentStatuses)
                        const isAgentRunning = agentStatuses.runningSessionIds.has(ag.id)
                        const isAgentMenuOpen = activeMenuAgentId === ag.id
                        const name = (
                          <span
                            className={indicator === 'done' ? 'truncate font-semibold' : 'truncate'}
                          >
                            {ag.name}
                          </span>
                        )

                        return (
                          <div
                            key={ag.id}
                            className={`group relative flex h-7 items-center justify-between gap-2 px-2 rounded-control text-[12.5px] font-medium cursor-pointer transition-colors ${
                              isAgentActive
                                ? 'bg-app-surface text-app'
                                : 'text-app-muted hover:text-app hover:bg-app-surface'
                            }`}
                          >
                            <button
                              type="button"
                              data-thread-id={ag.id}
                              onClick={() => {
                                if (onSelectAgent) {
                                  onSelectAgent(ag.id, proj.id)
                                }
                              }}
                              className="flex items-center gap-2 min-w-0 flex-1 text-left"
                            >
                              <AgentStatusIcon
                                icon={<ProviderLogo id={ag.model || 'claude'} />}
                                indicator={indicator}
                              />
                              {ag.name ? (
                                <Tooltip content={ag.name} side="right">
                                  {name}
                                </Tooltip>
                              ) : (
                                name
                              )}
                            </button>

                            {/* Stop, then relative time sharing its slot with the actions menu */}
                            <div className="flex items-center gap-1 ml-1 flex-shrink-0">
                              {isAgentRunning && onStopAgent && (
                                <Tooltip content="Stop" side="right">
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation()
                                      void stopAgent(ag.id, proj.id)
                                    }}
                                    disabled={stoppingAgentIds.has(ag.id)}
                                    className="p-1 rounded-control text-app-muted hover:text-app hover:bg-app-elevated transition-colors disabled:opacity-50"
                                    aria-label="Stop agent"
                                  >
                                    <Square className="w-3 h-3 fill-current" />
                                  </button>
                                </Tooltip>
                              )}

                              <div className="grid items-center justify-items-end">
                                <span
                                  className={`col-start-1 row-start-1 text-[11px] tabular-nums text-app-muted group-hover:invisible group-focus-within:invisible ${isAgentMenuOpen ? 'invisible' : ''}`}
                                >
                                  {ag.duration}
                                </span>
                                <div
                                  className={`col-start-1 row-start-1 group-hover:opacity-100 group-focus-within:opacity-100 ${isAgentMenuOpen ? 'opacity-100' : 'opacity-0'}`}
                                >
                                  <Tooltip content="Agent actions" side="right">
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation()
                                        setActiveMenuAgentId(isAgentMenuOpen ? null : ag.id)
                                      }}
                                      className="flex p-1 rounded-control text-app-muted hover:text-app hover:bg-app-elevated transition-colors"
                                      aria-label="Agent actions"
                                      aria-haspopup="menu"
                                      aria-expanded={isAgentMenuOpen}
                                      data-agent-actions={ag.id}
                                    >
                                      <Ellipsis className="w-3 h-3" />
                                    </button>
                                  </Tooltip>
                                </div>
                              </div>
                            </div>

                            {isAgentMenuOpen && (
                              <>
                                <button
                                  type="button"
                                  aria-label="Close menu"
                                  tabIndex={-1}
                                  className="fixed inset-0 z-30"
                                  onClick={() => setActiveMenuAgentId(null)}
                                />
                                <div
                                  role="menu"
                                  className="absolute right-2 top-7 z-40 w-44 rounded-card bg-app-elevated shadow-xl p-1 text-xs"
                                >
                                  <button
                                    type="button"
                                    role="menuitem"
                                    ref={(node) => node?.focus()}
                                    onKeyDown={(e) => {
                                      if (e.key !== 'Escape' && e.key !== 'Tab') return
                                      if (e.key === 'Escape') e.preventDefault()
                                      document
                                        .querySelector<HTMLElement>(
                                          `[data-agent-actions="${ag.id}"]`,
                                        )
                                        ?.focus()
                                      setActiveMenuAgentId(null)
                                    }}
                                    onClick={() => {
                                      setActiveMenuAgentId(null)
                                      onCloseAgent?.(ag.id, proj.id)
                                    }}
                                    className="w-full text-left px-2.5 py-1.5 rounded-control text-app hover:bg-app-surface flex items-center gap-2"
                                  >
                                    <Archive className="w-4 h-4 text-app-muted" />
                                    <span>Archive</span>
                                  </button>
                                </div>
                              </>
                            )}
                          </div>
                        )
                      })}
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        </div>
      )}

      {/* Bottom Footer: Just Settings */}
      <div className="p-3 flex-shrink-0">
        {/* Settings button */}
        <button
          type="button"
          onClick={onOpenSettings}
          className="flex h-7 w-full items-center gap-2 px-2 rounded-control text-[12.5px] font-medium text-app-muted hover:bg-app-surface hover:text-app transition-colors"
        >
          <Settings className="w-4 h-4 text-app-muted" />
          <span>Settings</span>
        </button>
      </div>

      {/* New Chat Agent Selector Modal */}
      {isNewChatAgentModalOpen && (
        <NewAgentSelectorModal
          isOpen={isNewChatAgentModalOpen}
          isChatMode={true}
          onClose={() => setIsNewChatAgentModalOpen(false)}
          onCreateAgent={(cliId, model, title, projectId, firstMessage) => {
            onNewChat(cliId, model, title, projectId, firstMessage)
            setIsNewChatAgentModalOpen(false)
          }}
        />
      )}

      {launcher && (
        <AgentLauncher
          anchor={launcher.anchor}
          lastAgent={launcher.lastAgent}
          onClose={() => setLauncher(null)}
          onOpenSettings={onOpenAgentSettings}
          onChoose={(option) => {
            localStorage.setItem(`orchestos-dev-agent:${launcher.project.id}`, option.id)
            onCreateAgentInProject?.(
              launcher.project.id,
              option.id,
              '',
              `Agent: ${option.label} on ${launcher.project.name}`,
            )
            setLauncher(null)
          }}
        />
      )}

      {/* Delete Project Confirmation Modal */}
      {projectToDelete && (
        <DeleteProjectModal
          isOpen={!!projectToDelete}
          projectName={projectToDelete.name}
          onClose={() => setProjectToDelete(null)}
          onConfirm={() => {
            if (onDeleteProject) {
              onDeleteProject(projectToDelete.id)
            }
          }}
        />
      )}
    </ResizableAside>
  )
}
