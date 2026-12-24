import {
  Folder,
  GitCompare,
  Globe,
  History,
  Maximize2,
  PanelBottom,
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
  terminalBelow,
  tabsSlotRef,
  onSelect,
  onActivate,
  onLayoutChange,
  onToggleSide,
  onTerminalBelow,
}: {
  language: 'en' | 'es'
  selected: DevToolItem | null
  codeTools: boolean
  layout: DevLayout
  compact: boolean
  /** `null` a la derecha; abajo, si está a la vista. */
  terminalBelow: boolean | null
  /** Las pestañas del Browser se pintan aquí, en la misma fila que las herramientas. */
  tabsSlotRef?: Ref<HTMLDivElement>
  onSelect: (tool: DevToolItem) => void
  onActivate: (tool: DevToolItem) => void
  onLayoutChange: (layout: Exclude<DevLayout, 'chat'>) => void
  /** Oculta todo el lado derecho o vuelve a mostrar lo último que había. */
  onToggleSide: () => void
  onTerminalBelow: () => void
}) {
  const tabs = codeTools ? tools : tools.slice(0, 1)
  // Abajo, Terminal no reemplaza a las demás: su icono es un interruptor, no una pestaña.
  const isSwitch = (id: DevToolItem) => id === 'terminal' && terminalBelow !== null
  const navigate = (event: KeyboardEvent<HTMLButtonElement>, current: DevToolItem) => {
    if (isSwitch(current)) return
    const reachable = tabs.filter(({ id }) => !isSwitch(id))
    const index = reachable.findIndex(({ id }) => id === current)
    const next = new Map([
      ['ArrowLeft', (index + reachable.length - 1) % reachable.length],
      ['ArrowRight', (index + 1) % reachable.length],
      ['Home', 0],
      ['End', reachable.length - 1],
    ]).get(event.key)
    if (next === undefined) return
    event.preventDefault()
    document.getElementById(`dev-tool-tab-${reachable[next].id}`)?.focus()
    onSelect(reachable[next].id)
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
  const belowLabel = language === 'es' ? 'Pasar abajo' : 'Move to bottom'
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
          {tabs.map(({ id, Icon, en, es }) => (
            <Tooltip key={id} content={language === 'es' ? es : en} delayDuration={400}>
              <button
                id={`dev-tool-tab-${id}`}
                type="button"
                {...(isSwitch(id)
                  ? { 'aria-pressed': !!terminalBelow }
                  : { role: 'tab', 'aria-selected': selected === id })}
                aria-label={language === 'es' ? es : en}
                aria-controls={`dev-tool-panel-${isInspectorSection(id) ? 'files' : id}`}
                tabIndex={isSwitch(id) || id === (selected ?? 'browser') ? 0 : -1}
                data-preview-toggle={id === 'browser' ? '' : undefined}
                data-terminal-toggle={id === 'terminal' ? '' : undefined}
                onMouseDown={(event) => {
                  if (id === 'browser' || id === 'terminal') event.preventDefault()
                }}
                onClick={() => onActivate(id)}
                onKeyDown={(event) => navigate(event, id)}
                className={`${actionClass} aria-selected:bg-app-elevated aria-selected:text-app aria-pressed:bg-app-elevated aria-pressed:text-app`}
              >
                <Icon aria-hidden size={17} />
              </button>
            </Tooltip>
          ))}
        </div>
        <div className="flex shrink-0 items-center">
          {selected === 'terminal' && (
            <Tooltip content={belowLabel}>
              <button
                type="button"
                aria-label={belowLabel}
                onClick={onTerminalBelow}
                className={actionClass}
              >
                <PanelBottom aria-hidden size={17} />
              </button>
            </Tooltip>
          )}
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
