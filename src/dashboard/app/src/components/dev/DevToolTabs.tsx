import {
  Folder,
  GitCompare,
  Globe,
  History,
  Maximize2,
  PanelsLeftRight,
  SquareTerminal,
} from 'lucide-react'
import type { KeyboardEvent, Ref } from 'react'
import { Tooltip, TooltipProvider } from '@/components/ui/tooltip'
import { PanelToggleIcon } from '../layout/ShellHeader'
import { type DevLayout, type DevToolItem, isInspectorSection } from './dev-browser'

const tools = [
  { id: 'browser', Icon: Globe, en: 'Browser', es: 'Navegador' },
  { id: 'terminal', Icon: SquareTerminal, en: 'Terminal', es: 'Terminal' },
  { id: 'files', Icon: Folder, en: 'Files', es: 'Archivos' },
  { id: 'diff', Icon: GitCompare, en: 'Diff', es: 'Diff' },
  { id: 'history', Icon: History, en: 'History', es: 'Historial' },
] as const

export function DevToolTabs({
  language,
  selected,
  codeTools,
  layout,
  compact,
  tabsSlotRef,
  onSelect,
  onActivate,
  onLayoutChange,
  onToggleSide,
}: {
  language: 'en' | 'es'
  selected: DevToolItem | null
  codeTools: boolean
  layout: DevLayout
  compact: boolean
  /** Las pestañas del Browser se pintan aquí, en la misma fila que las herramientas. */
  tabsSlotRef?: Ref<HTMLDivElement>
  onSelect: (tool: DevToolItem) => void
  onActivate: (tool: DevToolItem) => void
  onLayoutChange: (layout: Exclude<DevLayout, 'chat'>) => void
  /** Oculta todo el lado derecho o vuelve a mostrar lo último que había. */
  onToggleSide: () => void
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
  const sideLabel = language === 'es' ? 'Mostrar u ocultar panel derecho' : 'Toggle right panel'
  const actionClass =
    'grid size-[30px] shrink-0 place-items-center rounded-control text-app-muted hover:bg-app-hover hover:text-app'

  return (
    <TooltipProvider delayDuration={400} skipDelayDuration={0}>
      <div
        className="flex h-full min-w-0 flex-1 items-center justify-end gap-2"
        data-dev-layout={layout}
      >
        {selected === 'browser' && (
          <div ref={tabsSlotRef} className="flex h-full min-w-0 flex-1 items-center" />
        )}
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
                aria-controls={`dev-tool-panel-${isInspectorSection(id) ? 'files' : id}`}
                aria-selected={selected === id}
                tabIndex={id === (selected ?? 'browser') ? 0 : -1}
                data-preview-toggle={id === 'browser' ? '' : undefined}
                data-terminal-toggle={id === 'terminal' ? '' : undefined}
                onMouseDown={(event) => {
                  if (id === 'browser' || id === 'terminal') event.preventDefault()
                }}
                onClick={() => onActivate(id)}
                onKeyDown={(event) => navigate(event, index)}
                className={`${actionClass} aria-selected:bg-app-elevated aria-selected:text-app`}
              >
                <Icon aria-hidden size={17} />
              </button>
            </Tooltip>
          ))}
        </div>
        <div className="flex shrink-0 items-center">
          {selected && !compact && (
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
          <Tooltip content={sideLabel}>
            <button
              type="button"
              aria-label={sideLabel}
              aria-pressed={!!selected}
              onClick={onToggleSide}
              className={actionClass}
            >
              <PanelToggleIcon side="right" size={17} />
            </button>
          </Tooltip>
        </div>
      </div>
    </TooltipProvider>
  )
}
