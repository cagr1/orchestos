import { Globe, Search, SquareTerminal } from 'lucide-react'

import type React from 'react'
import { Tooltip } from '@/components/ui/tooltip'
import { type ResizeControl, ResizeSeparator } from '../common/ResizableAside'
import { BrandMark } from './BrandMark'

// Double-rail panel icon; the right toggle mirrors it so the rails sit on its own side.
function PanelToggleIcon({ side }: { side: 'left' | 'right' }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={`w-3.5 h-3.5${side === 'right' ? ' -scale-x-100' : ''}`}
      aria-hidden="true"
    >
      <path d="M5 3 L5 21" />
      <path d="M7 3 L7 21" />
      <rect x="3" y="3" width="18" height="18" rx="2" />
    </svg>
  )
}

interface ShellHeaderProps {
  onOpenCommandPalette: () => void
  onToggleLeftSidebar?: () => void
  onToggleRightInspector?: () => void
  isRightInspectorOpen?: boolean
  /** With the sidebar open, the brand block is as wide as it, so the tabs start over the panel. */
  navOpen?: boolean
  navAligned?: boolean
  navResize?: ResizeControl
  /** The panel's surface reaches the top: tabs and right controls sit on it, one body with the panel. */
  panelSurface?: boolean
  rightResize?: ResizeControl
  /** Presentes solo en Dev. */
  onTogglePreview?: () => void
  previewOpen?: boolean
  onToggleTerminal?: () => void
  terminalOpen?: boolean
}

const toggleClass = (pressed: boolean) =>
  `p-1.5 rounded-control transition-colors ${
    pressed ? 'bg-app-surface text-app' : 'text-app-muted hover:text-app hover:bg-app-surface'
  }`

export const ShellHeader: React.FC<ShellHeaderProps> = ({
  onOpenCommandPalette,
  onToggleLeftSidebar,
  onToggleRightInspector,
  isRightInspectorOpen = true,
  navOpen = false,
  navAligned = false,
  navResize,
  panelSurface = false,
  rightResize,
  onTogglePreview,
  previewOpen = false,
  onToggleTerminal,
  terminalOpen = false,
}) => {
  const toggles = (
    <div className="flex items-center gap-1">
      {onTogglePreview && (
        <Tooltip content="Browser">
          <button
            type="button"
            data-preview-toggle
            onClick={onTogglePreview}
            aria-pressed={previewOpen}
            aria-label="Browser"
            className={toggleClass(previewOpen)}
          >
            <Globe className="w-3.5 h-3.5" />
          </button>
        </Tooltip>
      )}
      {onToggleTerminal && (
        <Tooltip content="Terminal (Ctrl+`)">
          <button
            type="button"
            data-terminal-toggle
            onClick={onToggleTerminal}
            aria-pressed={terminalOpen}
            aria-label="Terminal"
            className={toggleClass(terminalOpen)}
          >
            <SquareTerminal className="w-3.5 h-3.5" />
          </button>
        </Tooltip>
      )}
      {onToggleRightInspector && (
        <Tooltip content="Toggle Right Workspace Panel">
          <button
            type="button"
            onClick={onToggleRightInspector}
            aria-pressed={isRightInspectorOpen}
            className="p-1.5 rounded-control text-app-muted hover:text-app hover:bg-app-surface transition-colors"
            aria-label="Toggle Right Workspace Panel"
          >
            <PanelToggleIcon side="right" />
          </button>
        </Tooltip>
      )}
    </div>
  )
  const navCollapsed = !!onToggleLeftSidebar && !navOpen
  return (
    <header
      data-shell-header
      className="relative h-11 bg-app-bg flex items-center select-none text-app flex-shrink-0 z-20"
    >
      {/* Left: Brand + Search + Sidebar Toggle */}
      <div
        className={`flex h-full shrink-0 items-center gap-3 pl-3.5 ${navCollapsed && panelSurface ? 'bg-app-surface pr-1' : ''}`}
        style={navAligned ? { width: 'var(--nav-width)' } : undefined}
      >
        {/* Collapsed, only the toggle stays: brand and search belong to the open sidebar (⌘K still searches). */}
        {!navCollapsed && (
          <div className="flex items-center gap-1.5 text-[13px] font-semibold tracking-tight text-app cursor-pointer select-none">
            <BrandMark className="h-[22px] w-[22px] text-app" />
            <span className="text-app">Orchest</span>
            <span className="text-app-accent">OS</span>
          </div>
        )}

        <div className={`flex items-center gap-1 ${navCollapsed ? '' : 'ml-1'}`}>
          {!navCollapsed && (
            <Tooltip content="Search tasks, runs, specs (⌘K)">
              <button
                type="button"
                onClick={onOpenCommandPalette}
                className="p-1.5 rounded-control text-app-muted hover:text-app hover:bg-app-surface transition-colors"
                aria-label="Open Command Palette"
              >
                <Search className="w-3.5 h-3.5" />
              </button>
            </Tooltip>
          )}

          {/* Toggle left sidebar button */}
          {onToggleLeftSidebar && (
            <Tooltip content="Toggle Navigation Sidebar">
              <button
                type="button"
                onClick={onToggleLeftSidebar}
                className="p-1.5 rounded-control text-app-muted hover:text-app hover:bg-app-surface transition-colors"
                aria-label="Toggle Navigation Sidebar"
                aria-expanded={navOpen}
              >
                <PanelToggleIcon side="left" />
              </button>
            </Tooltip>
          )}
        </div>
      </div>

      {/* Dev session tabs are portaled here: one strip with the panel below, like a browser. */}
      <div
        className={`flex h-full min-w-0 flex-1 items-center ${rightResize ? '' : 'pr-3.5'} ${panelSurface ? `bg-app-surface ${navCollapsed ? '' : 'rounded-tl-[10px]'}` : ''}`}
      >
        <div id="shell-header-tabs" className="flex h-full min-w-0 flex-1 items-center" />
        {!rightResize && toggles}
      </div>
      {navResize && (
        <ResizeSeparator
          side="left"
          control={navResize}
          className="left-[var(--nav-width)] -translate-x-1/2"
        />
      )}
      {rightResize && (
        <div
          className="relative flex h-full shrink-0 items-center justify-end bg-app-bg pr-3.5"
          style={{ width: 'var(--dev-right-width)' }}
        >
          <ResizeSeparator side="right" control={rightResize} />
          {toggles}
        </div>
      )}
    </header>
  )
}
