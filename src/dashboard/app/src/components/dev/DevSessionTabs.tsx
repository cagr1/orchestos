import {
  GitCompare,
  Globe,
  Maximize2,
  MessageSquare,
  PanelsLeftRight,
  Plus,
  SquareTerminal,
  X,
} from 'lucide-react'
import { motion, useReducedMotion } from 'motion/react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Tooltip } from '@/components/ui/tooltip'
import { getConfig } from '../../api/settings'
import type { AgentItem } from '../../types/orchestos'
import { AgentLauncher } from '../common/AgentLauncher'
import { AgentStatusIcon, type AgentStatusSets, agentIndicator } from '../common/AgentStatusIcon'
import type { LaunchOption } from '../common/agent-launcher'
import { ProviderLogo } from '../common/ProviderLogos'
import { FileIcon } from '../ui/file-icon'
import { type DevLayout, devWorkTabId } from './dev-browser'
import type { OpenPathRequest } from './file-tabs'
import { devSessionAction } from './new-session-agent'
import type { SessionTabs } from './session-tabs'

const layouts = [
  { id: 'chat', name: 'Chat layout', Icon: MessageSquare },
  { id: 'split', name: 'Split layout', Icon: PanelsLeftRight },
  { id: 'browser', name: 'Browser layout', Icon: Maximize2 },
] as const

function SelectedTabOutline({ active = false }: { active?: boolean }) {
  const reducedMotion = useReducedMotion()
  return (
    <span
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 [border-radius:inherit] inset-ring-1 inset-ring-app-accent/70"
      style={{ maskImage: 'linear-gradient(to top, #000, transparent 50%)' }}
    >
      {active && reducedMotion === false && (
        <motion.span
          className="absolute inset-0 [border-radius:inherit] inset-ring-1 inset-ring-app-accent motion-reduce:hidden"
          style={{
            maskImage: 'linear-gradient(to right, transparent 25%, #000 50%, transparent 75%)',
            maskSize: '50% 100%',
            maskRepeat: 'no-repeat',
          }}
          animate={{ maskPosition: ['-100% 0%', '200% 0%'] }}
          transition={{ duration: 2.4, ease: 'linear', repeat: Infinity }}
        />
      )}
    </span>
  )
}

export function DevSessionTabs({
  agents,
  state,
  projectId,
  onSelect,
  onClose,
  onNew,
  onOpenSettings,
  onOpenTerminal,
  onOpenBrowser,
  browserOpen,
  browserSelected,
  onFocusBrowser,
  onCloseBrowser,
  onPin,
  agentStatuses,
  dirtyFileTabs,
  layout,
  splitAvailable = true,
  onLayoutChange,
  visible = true,
}: {
  agents: AgentItem[]
  state: SessionTabs
  projectId: string
  onSelect: (id: string) => void
  onClose: (id: string) => void
  onNew: (action: ReturnType<typeof devSessionAction>) => void
  onOpenTerminal?: () => void
  onOpenBrowser?: () => void
  browserOpen: boolean
  browserSelected: boolean
  onFocusBrowser: () => void
  onCloseBrowser: () => void
  onOpenSettings: () => void
  onPin: (request: OpenPathRequest) => void
  agentStatuses: AgentStatusSets
  dirtyFileTabs: Set<string>
  layout: DevLayout
  splitAvailable?: boolean
  onLayoutChange: (layout: DevLayout) => void
  visible?: boolean
}) {
  const [agent, setAgent] = useState('')
  useEffect(() => {
    let disposed = false
    setAgent('')
    void getConfig(projectId)
      .then((config) => {
        if (!disposed) setAgent(config.roleAssignments?.orchestrator?.agent ?? '')
      })
      .catch(() => {})
    return () => {
      disposed = true
    }
  }, [projectId])
  const [lastAgent, setLastAgent] = useState('')
  const [anchor, setAnchor] = useState<{ left: number; top: number } | null>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const tablistRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    setAnchor(null)
    setLastAgent(localStorage.getItem(`orchestos-dev-agent:${projectId}`) ?? '')
  }, [projectId])
  useEffect(() => {
    const active = state.tabs.find((tab) => tab.id === state.activeId)
    const used =
      active?.type === 'new'
        ? active.agent
        : active?.type === 'session'
          ? agents.find((agent) => agent.id === active.id)?.agent
          : undefined
    if (used) {
      setLastAgent(used)
      localStorage.setItem(`orchestos-dev-agent:${projectId}`, used)
    }
  }, [state.activeId, state.tabs, agents, projectId])
  const [hidden, setHidden] = useState({ left: false, right: false })
  const measure = useCallback(() => {
    const list = tablistRef.current
    if (!list) return
    const left = list.scrollLeft > 1
    const right = list.scrollLeft + list.clientWidth < list.scrollWidth - 1
    setHidden((prev) => (prev.left === left && prev.right === right ? prev : { left, right }))
  }, [])
  useEffect(() => {
    const list = tablistRef.current
    if (!list) return
    const resize = new ResizeObserver(measure)
    resize.observe(list)
    const children = new MutationObserver(measure)
    children.observe(list, { childList: true })
    measure()
    return () => {
      resize.disconnect()
      children.disconnect()
    }
  }, [measure])
  const selectedTabId = browserSelected
    ? 'dev-browser-tab'
    : state.activeId && devWorkTabId(state.activeId)
  useEffect(() => {
    if (selectedTabId)
      document
        .getElementById(selectedTabId)
        ?.scrollIntoView({ inline: 'nearest', block: 'nearest' })
  }, [selectedTabId])
  const [headerSlot, setHeaderSlot] = useState<HTMLElement | null>(null)
  useEffect(() => setHeaderSlot(document.getElementById('shell-header-tabs')), [])
  const selectedStyle = headerSlot
    ? 'bg-app-elevated text-app shadow-xs'
    : 'bg-app-surface text-app'
  const inactiveStyle = `text-app-muted hover:text-app ${headerSlot ? 'hover:bg-app-elevated/60' : 'hover:bg-app-hover'}`
  const fade = `linear-gradient(to right, ${hidden.left ? 'transparent' : '#000'}, #000 24px, #000 calc(100% - 24px), ${hidden.right ? 'transparent' : '#000'})`
  const choose = (option: LaunchOption) => {
    setAnchor(null)
    setLastAgent(option.id)
    localStorage.setItem(`orchestos-dev-agent:${projectId}`, option.id)
    onNew(
      devSessionAction({
        id: option.id,
        terminal: option.mode.session === 'terminal',
        chat: option.mode.session === 'chat',
      }),
    )
  }
  const strip = (
    <div
      data-dev-session-tabs
      hidden={!visible}
      className={
        headerSlot
          ? 'flex h-full min-w-0 flex-1 items-center gap-1 pl-2'
          : 'flex h-10 min-w-0 shrink-0 items-center gap-1 bg-app-bg px-2 py-1'
      }
    >
      <div
        role="tablist"
        aria-label="Open Dev tabs"
        ref={tablistRef}
        onWheel={(event) => {
          if (Math.abs(event.deltaY) > Math.abs(event.deltaX))
            event.currentTarget.scrollLeft += event.deltaY
        }}
        onScroll={measure}
        style={{ maskImage: fade, WebkitMaskImage: fade }}
        className={`flex min-w-0 gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden items-center`}
      >
        {state.tabs.map((tab) => {
          const active = state.activeId === tab.id
          const selected = active && !browserSelected
          const recipient =
            browserSelected && active && (tab.type === 'new' || tab.type === 'session')
          const session =
            tab.type === 'session' ? agents.find((agent) => agent.id === tab.id) : null
          const title =
            tab.type === 'file' || tab.type === 'diff'
              ? `${tab.path.split('/').pop()}${tab.type === 'diff' ? ' (diff)' : ''}`
              : tab.type === 'process'
                ? tab.command.slice(0, 40)
                : tab.type === 'terminal'
                  ? 'Terminal'
                  : tab.type === 'new'
                    ? 'New session'
                    : (session?.name ?? 'Session')
          const indicator =
            tab.type === 'session' ? agentIndicator(tab.id, session?.status, agentStatuses) : 'idle'
          const tooltip = tab.type === 'file' || tab.type === 'diff' ? tab.path : title
          const label = (
            <span
              className={`min-w-0 flex-1 truncate ${indicator === 'done' ? 'font-medium' : ''}`}
            >
              {title}
            </span>
          )
          const button = (
            <button
              type="button"
              role="tab"
              id={devWorkTabId(tab.id)}
              aria-controls="dev-work-panel"
              aria-selected={selected}
              data-session-tab={tab.type === 'session' ? tab.id : undefined}
              data-dirty={tab.type === 'file' && dirtyFileTabs.has(tab.id) ? '' : undefined}
              data-file-tab={tab.type === 'file' ? tab.path : undefined}
              data-diff-tab={tab.type === 'diff' ? tab.path : undefined}
              data-process-tab={tab.type === 'process' ? tab.id : undefined}
              data-terminal-tab={tab.type === 'terminal' ? tab.id : undefined}
              data-new-session-tab={tab.type === 'new' ? tab.id : undefined}
              onClick={() => onSelect(tab.id)}
              onDoubleClick={() => {
                if (tab.type === 'file' || tab.type === 'diff')
                  onPin({ kind: tab.type, path: tab.path, pin: true })
              }}
              className={`flex min-w-0 flex-1 items-center gap-2 px-3 py-1.5 pr-8 text-left text-xs whitespace-nowrap ${(tab.type === 'file' || tab.type === 'diff') && !tab.pinned ? 'italic' : ''}`}
            >
              {tab.type === 'terminal' || tab.type === 'process' ? (
                <SquareTerminal size={14} />
              ) : tab.type === 'diff' ? (
                <GitCompare size={14} className="text-app-accent" />
              ) : tab.type === 'file' ? (
                <FileIcon
                  name={tab.path.split('/').pop() ?? tab.path}
                  kind="file"
                  className="w-3.5 h-3.5 shrink-0"
                />
              ) : (
                <AgentStatusIcon
                  indicator={indicator}
                  icon={
                    <ProviderLogo
                      id={session?.agent || (tab.type === 'new' ? tab.agent : '') || agent}
                      size={14}
                    />
                  }
                />
              )}
              {tooltip && indicator !== 'idle' ? (
                <Tooltip content={tooltip}>{label}</Tooltip>
              ) : (
                label
              )}
            </button>
          )
          return (
            <div
              key={tab.id}
              className={`group relative flex w-56 min-w-32 shrink items-center rounded-lg ${headerSlot ? 'h-8' : ''} ${selected ? selectedStyle : indicator === 'done' ? 'bg-app-accent/10 text-app hover:bg-app-accent/20' : inactiveStyle} ${recipient ? 'ring-1 ring-inset ring-app-border' : ''}`}
            >
              {tooltip && indicator === 'idle' ? (
                <Tooltip content={tooltip}>{button}</Tooltip>
              ) : (
                button
              )}
              {selected && (
                <SelectedTabOutline
                  active={indicator === 'working' || indicator === 'delegating'}
                />
              )}
              {tab.type === 'file' && dirtyFileTabs.has(tab.id) && (
                <span
                  aria-hidden="true"
                  className="absolute right-2 text-app-muted group-hover:hidden group-focus-within:hidden"
                >
                  ●
                </span>
              )}
              <button
                type="button"
                aria-label={
                  tab.type === 'diff'
                    ? `Close diff tab ${tab.path}`
                    : tab.type === 'file'
                      ? `Close file tab ${tab.path}`
                      : `Close tab ${title}`
                }
                onClick={() => onClose(tab.id)}
                className="absolute right-1 rounded-control p-1 text-app-muted opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 hover:bg-app-hover hover:text-app focus:opacity-100"
              >
                <X size={12} />
              </button>
            </div>
          )
        })}
        {browserOpen && (
          <div
            className={`group relative flex w-56 min-w-32 shrink items-center rounded-lg ${headerSlot ? 'h-8' : ''} ${browserSelected ? selectedStyle : inactiveStyle}`}
          >
            <button
              type="button"
              role="tab"
              id="dev-browser-tab"
              aria-controls="dev-browser-panel"
              aria-selected={browserSelected}
              onClick={onFocusBrowser}
              className="flex min-w-0 flex-1 items-center gap-2 px-3 py-1.5 pr-8 text-left text-xs whitespace-nowrap"
            >
              <Globe size={14} />
              <span className="min-w-0 flex-1 truncate">Browser</span>
            </button>
            {browserSelected && <SelectedTabOutline />}
            <button
              type="button"
              aria-label="Close tab Browser"
              onClick={onCloseBrowser}
              className="absolute right-1 rounded-control p-1 text-app-muted opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 hover:bg-app-hover hover:text-app focus:opacity-100"
            >
              <X size={12} />
            </button>
          </div>
        )}
      </div>
      <button
        type="button"
        ref={buttonRef}
        aria-label="New tab"
        aria-haspopup="dialog"
        aria-expanded={!!anchor}
        onClick={(event) => {
          const rect = event.currentTarget.getBoundingClientRect()
          setAnchor(anchor ? null : { left: rect.left, top: rect.bottom + 4 })
        }}
        className={`shrink-0 rounded-lg p-2 text-app-muted hover:bg-app-hover hover:text-app`}
      >
        <Plus size={16} />
      </button>
      <fieldset className="ml-auto flex shrink-0 items-center gap-1" aria-label="Dev layout">
        {layouts.map(({ id, name, Icon }) => (
          <Tooltip key={id} content={name}>
            <button
              type="button"
              aria-label={name}
              aria-pressed={layout === id}
              disabled={id === 'split' && !splitAvailable}
              onClick={() => onLayoutChange(id)}
              className="grid size-7 place-items-center rounded-control text-app-muted hover:bg-app-hover hover:text-app aria-pressed:bg-app-elevated aria-pressed:text-app disabled:opacity-50"
            >
              <Icon aria-hidden size={15} />
            </button>
          </Tooltip>
        ))}
      </fieldset>
      {anchor && (
        <AgentLauncher
          anchor={anchor}
          lastAgent={lastAgent}
          onChoose={choose}
          onClose={() => setAnchor(null)}
          onOpenSettings={onOpenSettings}
          onOpenTerminal={onOpenTerminal}
          onOpenBrowser={onOpenBrowser}
        />
      )}
    </div>
  )
  return headerSlot ? createPortal(strip, headerSlot) : strip
}
