import { Folder, Globe, Maximize2, PanelsLeftRight, SquareTerminal, X } from 'lucide-react'
import type { KeyboardEvent } from 'react'
import { Tooltip, TooltipProvider } from '@/components/ui/tooltip'
import type { DevLayout, DevTool } from './dev-browser'

const tools = [
  { id: 'browser', Icon: Globe, en: 'Browser', es: 'Navegador' },
  { id: 'terminal', Icon: SquareTerminal, en: 'Terminal', es: 'Terminal' },
  { id: 'files', Icon: Folder, en: 'Files', es: 'Archivos' },
] as const

export function DevToolTabs({
  language,
  selected,
  codeTools,
  layout,
  compact,
  onSelect,
  onActivate,
  onLayoutChange,
  onClose,
}: {
  language: 'en' | 'es'
  selected: DevTool | null
  codeTools: boolean
  layout: DevLayout
  compact: boolean
  onSelect: (tool: DevTool) => void
  onActivate: (tool: DevTool) => void
  onLayoutChange: (layout: Exclude<DevLayout, 'chat'>) => void
  onClose: () => void
}) {
  const tabs = codeTools ? tools : tools.slice(0, 1)
  const navigate = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const next = new Map([
      ['ArrowLeft', (index + tabs.length - 1) % tabs.length],
      ['ArrowRight', (index + 1) % tabs.length],
      ['Home', 0],
      ['End', tabs.length - 1],
    ]).get(event.key)
    if (next === undefined) return
    event.preventDefault()
    event.currentTarget.parentElement?.querySelectorAll('button')[next]?.focus()
    onSelect(tabs[next].id)
  }
  const expanded = layout === 'browser'
  const LayoutIcon = expanded ? PanelsLeftRight : Maximize2
  const layoutLabel = expanded
    ? language === 'es'
      ? 'Vista dividida'
      : 'Split layout'
    : language === 'es'
      ? 'Ampliar'
      : 'Expand'
  const closeLabel = language === 'es' ? 'Cerrar panel derecho' : 'Close right panel'
  const actionClass =
    'grid size-[34px] shrink-0 place-items-center rounded-control text-app-muted hover:bg-app-hover hover:text-app'

  return (
    <TooltipProvider delayDuration={400} skipDelayDuration={0}>
      <div
        className="flex w-full shrink-0 items-center justify-between gap-1"
        data-dev-layout={layout}
      >
        <div
          role="tablist"
          aria-label={language === 'es' ? 'Herramientas de Dev' : 'Dev tools'}
          className="flex shrink-0 items-center"
        >
          {tabs.map(({ id, Icon, en, es }, index) => (
            <Tooltip key={id} content={language === 'es' ? es : en} delayDuration={400}>
              <button
                id={`dev-tool-tab-${id}`}
                type="button"
                role="tab"
                aria-label={language === 'es' ? es : en}
                aria-controls={`dev-tool-panel-${id}`}
                aria-selected={selected === id}
                tabIndex={id === (selected ?? 'browser') ? 0 : -1}
                data-preview-toggle={id === 'browser' ? '' : undefined}
                data-terminal-toggle={id === 'terminal' ? '' : undefined}
                onMouseDown={(event) => {
                  if (id === 'browser' || id === 'terminal') event.preventDefault()
                }}
                onClick={() => onActivate(id)}
                onKeyDown={(event) => navigate(event, index)}
                className={`${actionClass} relative after:absolute after:inset-x-0 after:bottom-0 after:h-0.5 after:bg-app-accent after:opacity-0 after:transition-opacity after:duration-150 motion-reduce:after:transition-none aria-selected:bg-app-elevated aria-selected:text-app aria-selected:after:opacity-100`}
              >
                <Icon aria-hidden size={17} />
              </button>
            </Tooltip>
          ))}
        </div>
        {selected && (
          <div className="flex shrink-0 items-center">
            {!compact && (
              <Tooltip content={layoutLabel}>
                <button
                  type="button"
                  aria-label={layoutLabel}
                  onClick={() => onLayoutChange(expanded ? 'split' : 'browser')}
                  className={actionClass}
                >
                  <LayoutIcon aria-hidden size={17} />
                </button>
              </Tooltip>
            )}
            <Tooltip content={closeLabel}>
              <button
                type="button"
                aria-label={closeLabel}
                onClick={onClose}
                className={actionClass}
              >
                <X aria-hidden size={17} />
              </button>
            </Tooltip>
          </div>
        )}
      </div>
    </TooltipProvider>
  )
}
