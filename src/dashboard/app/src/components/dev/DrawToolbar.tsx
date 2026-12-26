import { Circle, Eraser, MoveUpRight, Pencil, Square, Trash2, Type, Undo2 } from 'lucide-react'
import { Tooltip } from '@/components/ui/tooltip'
import { type DrawColor, type DrawTool, drawColors, drawTools } from '../../../../../preview/draw'

const tools = {
  pen: { label: 'Pen', Icon: Pencil },
  arrow: { label: 'Arrow', Icon: MoveUpRight },
  rect: { label: 'Rectangle', Icon: Square },
  ellipse: { label: 'Ellipse', Icon: Circle },
  text: { label: 'Text', Icon: Type },
  eraser: { label: 'Eraser', Icon: Eraser },
}
export const drawColorNames: Record<DrawColor, string> = {
  '#ff3b30': 'red',
  '#0d99ff': 'blue',
  '#ffcc00': 'yellow',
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
      aria-label="Drawing"
      className="flex flex-wrap items-center gap-1 rounded-control bg-app-surface border border-app shadow-2xl p-3"
    >
      {drawTools.map((name) => {
        const { label, Icon } = tools[name]
        return (
          <Tooltip key={name} content={label}>
            <button
              type="button"
              aria-label={label}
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
            aria-label={drawColorNames[value]}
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
          { label: 'Undo', Icon: Undo2, off: !canUndo, act: onUndo },
          { label: 'Clear', Icon: Trash2, off: !count, act: onClear },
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
      <Tooltip content={canFinish || !count ? 'Done' : 'Open a session'}>
        <button
          type="button"
          disabled={!canFinish || !count || busy}
          aria-busy={busy}
          onClick={onDone}
          className="rounded-control border border-app px-2 py-1 hover:bg-app-elevated disabled:opacity-50"
        >
          Done
        </button>
      </Tooltip>
    </div>
  )
}
