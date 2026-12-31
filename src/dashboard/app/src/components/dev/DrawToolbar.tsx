import { Circle, Eraser, MoveUpRight, Pencil, Square, Trash2, Type, Undo2 } from 'lucide-react'
import { Tooltip } from '@/components/ui/tooltip'
import { type DrawColor, type DrawTool, drawColors, drawTools } from '../../../../../preview/draw'
import { msg, t } from '../../i18n'

const tools = {
  pen: { label: msg('Pen'), Icon: Pencil },
  arrow: { label: msg('Arrow'), Icon: MoveUpRight },
  rect: { label: msg('Rectangle'), Icon: Square },
  ellipse: { label: msg('Ellipse'), Icon: Circle },
  text: { label: msg('Text'), Icon: Type },
  eraser: { label: msg('Eraser'), Icon: Eraser },
}
export const drawColorNames: Record<DrawColor, string> = {
  '#ff3b30': msg('red'),
  '#0d99ff': msg('blue'),
  '#ffcc00': msg('yellow'),
}

export function DrawToolbar({
  tool,
  color,
  count,
  canUndo,
  busy,
  canFinish,
  onTool,
  onColor,
  onUndo,
  onClear,
  onDone,
}: {
  tool: DrawTool
  color: DrawColor
  count: number
  canUndo: boolean
  busy: boolean
  /** Without a chat there is nowhere to put the note. */
  canFinish: boolean
  onTool: (tool: DrawTool) => void
  onColor: (color: DrawColor) => void
  onUndo: () => void
  onClear: () => void
  onDone: () => void
}) {
  return (
    <div
      role="toolbar"
      aria-label={t('Drawing')}
      className="flex flex-wrap items-center gap-1 rounded-control bg-app-surface border border-app shadow-2xl p-3"
    >
      {drawTools.map((name) => {
        const { label, Icon } = tools[name]
        return (
          <Tooltip key={name} content={t(label)}>
            <button
              type="button"
              aria-label={t(label)}
              aria-pressed={tool === name}
              disabled={busy}
              onClick={() => onTool(name)}
              className={`inline-flex items-center p-1 rounded-control hover:bg-app-elevated disabled:opacity-50 ${tool === name ? 'bg-app-elevated text-app-accent' : 'text-app-muted hover:text-app'}`}
            >
              <Icon className="w-3.5 h-3.5" />
            </button>
          </Tooltip>
        )
      })}
      <span className="mx-1 flex items-center gap-1">
        {drawColors.map((value) => (
          <button
            key={value}
            type="button"
            aria-label={t(drawColorNames[value])}
            aria-pressed={color === value}
            disabled={busy}
            onClick={() => onColor(value)}
            className={`size-4 rounded-full border-2 disabled:opacity-50 ${color === value ? 'border-app-accent ring-1 ring-app-accent' : 'border-app'}`}
            style={{ backgroundColor: value }}
          />
        ))}
      </span>
      <span className="ml-auto flex items-center">
        {[
          { label: t('Undo'), Icon: Undo2, off: !canUndo, act: onUndo },
          { label: t('Clear'), Icon: Trash2, off: !count, act: onClear },
        ].map(({ label, Icon, off, act }) => (
          <Tooltip key={label} content={label}>
            <button
              type="button"
              aria-label={label}
              disabled={busy || off}
              onClick={act}
              className="inline-flex items-center p-1 rounded-control text-app-muted hover:text-app hover:bg-app-elevated disabled:opacity-50"
            >
              <Icon className="w-3.5 h-3.5" />
            </button>
          </Tooltip>
        ))}
      </span>
      <Tooltip content={canFinish || !count ? t('Done') : t('Open a session')}>
        <button
          type="button"
          disabled={!canFinish || !count || busy}
          aria-busy={busy}
          onClick={onDone}
          className="rounded-control border border-app px-2 py-1 hover:bg-app-elevated disabled:opacity-50"
        >
          {t('Done')}
        </button>
      </Tooltip>
    </div>
  )
}
