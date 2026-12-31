import { type ReactNode, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { msg, t } from '../../i18n'
import { clampWidth } from '../layout/dev-geometry'

type Side = 'left' | 'right'
type Edge = Side | 'bottom'

const edgeLabel: Record<Edge, string> = {
  left: msg('Resize navigation sidebar'),
  right: msg('Resize workspace inspector'),
  bottom: msg('Resize terminal'),
}

// The header and the panel below each render a separator for the same edge; they light up
// together so the edge reads as one line from top to bottom.
const hotCount: Record<Edge, number> = { left: 0, right: 0, bottom: 0 }
const listeners = new Set<() => void>()
function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
function useSideHot(side: Edge, hot: boolean): boolean {
  useEffect(() => {
    if (!hot) return
    hotCount[side] += 1
    for (const listener of listeners) listener()
    return () => {
      hotCount[side] -= 1
      for (const listener of listeners) listener()
    }
  }, [side, hot])
  return useSyncExternalStore(subscribe, () => hotCount[side] > 0)
}

export interface ResizeControl {
  value: number
  min: number
  max: number
  scale: number
  onDrag: (value: number) => void
  onCommit: (value: number) => void
  onCancel: () => void
  onReset: () => void
}

export function ResizeSeparator({
  side,
  control,
  className,
}: {
  side: Edge
  control: ResizeControl
  className?: string
}) {
  const [dragging, setDragging] = useState(false)
  const [hovered, setHovered] = useState(false)
  const [focused, setFocused] = useState(false)
  const active = useSideHot(side, dragging || hovered || focused)
  const drag = useRef<{ id: number; start: number; width: number } | null>(null)
  const direction = side === 'left' ? 1 : -1
  const horizontal = side === 'bottom'
  const [lessKey, moreKey] = horizontal ? ['ArrowUp', 'ArrowDown'] : ['ArrowLeft', 'ArrowRight']
  const pointer = (event: { clientX: number; clientY: number }) =>
    horizontal ? event.clientY : event.clientX
  const place = horizontal
    ? 'inset-x-0 -top-[5px] h-[10px] cursor-row-resize'
    : `inset-y-0 w-[10px] cursor-col-resize ${className ?? (side === 'left' ? '-right-[5px]' : '-left-[5px]')}`
  const line = horizontal
    ? `inset-x-0 top-1/2 -translate-y-1/2 transition-[height] ${active ? 'h-0.5' : 'h-px'}`
    : `inset-y-0 left-1/2 -translate-x-1/2 transition-[width] ${active ? 'w-0.5' : 'w-px'}`
  const widthAt = (width: number) => clampWidth(width, control.min, control.max)

  useEffect(() => {
    if (!dragging) return
    const { userSelect, cursor } = document.body.style
    document.body.style.userSelect = 'none'
    document.body.style.cursor = horizontal ? 'row-resize' : 'col-resize'
    return () => {
      document.body.style.userSelect = userSelect
      document.body.style.cursor = cursor
      control.onCancel()
    }
    // The gesture owns these styles until it ends or its separator disappears.
  }, [dragging, horizontal, control.onCancel])

  function finish(target: HTMLElement) {
    const gesture = drag.current
    if (!gesture) return
    drag.current = null
    setDragging(false)
    if (target.hasPointerCapture(gesture.id)) target.releasePointerCapture(gesture.id)
  }

  function pointerWidth(position: number) {
    const gesture = drag.current
    if (!gesture) return control.value
    return widthAt(gesture.width + ((position - gesture.start) / control.scale) * direction)
  }

  return (
    <div className={`group absolute z-30 touch-none ${place}`}>
      <hr
        className="absolute inset-0 m-0 h-full w-full border-0 outline-none"
        // biome-ignore lint/a11y/noRedundantRoles: el contrato pide el rol explícito y el gate busca hr.
        role="separator"
        tabIndex={0}
        aria-label={t(edgeLabel[side])}
        aria-orientation={horizontal ? 'horizontal' : 'vertical'}
        aria-valuenow={control.value}
        aria-valuemin={control.min}
        aria-valuemax={control.max}
        onDoubleClick={control.onReset}
        onPointerEnter={() => setHovered(true)}
        onPointerLeave={() => setHovered(false)}
        onFocus={(event) => setFocused(event.currentTarget.matches(':focus-visible'))}
        onBlur={() => setFocused(false)}
        onKeyDown={(event) => {
          if (event.key === 'Escape' && drag.current) {
            event.preventDefault()
            event.stopPropagation()
            finish(event.currentTarget)
            control.onCancel()
          } else if (!drag.current && (event.key === lessKey || event.key === moreKey)) {
            event.preventDefault()
            const step = (event.shiftKey ? 32 : 8) * (event.key === moreKey ? 1 : -1)
            const next = widthAt(control.value + step * direction)
            if (next !== control.value) control.onCommit(next)
          }
        }}
        onPointerDown={(event) => {
          if (event.button !== 0 || drag.current) return
          event.preventDefault()
          event.currentTarget.focus()
          event.currentTarget.setPointerCapture(event.pointerId)
          drag.current = { id: event.pointerId, start: pointer(event), width: control.value }
          setDragging(true)
        }}
        onPointerMove={(event) => {
          if (drag.current?.id === event.pointerId) control.onDrag(pointerWidth(pointer(event)))
        }}
        onPointerUp={(event) => {
          if (drag.current?.id !== event.pointerId) return
          const { width } = drag.current
          const next = pointerWidth(pointer(event))
          finish(event.currentTarget)
          if (next !== width) control.onCommit(next)
          else control.onCancel()
        }}
        onPointerCancel={(event) => {
          if (drag.current?.id !== event.pointerId) return
          finish(event.currentTarget)
          control.onCancel()
        }}
        onLostPointerCapture={(event) => {
          if (drag.current?.id !== event.pointerId) return
          finish(event.currentTarget)
          control.onCancel()
        }}
      />
      <span
        className={`pointer-events-none absolute bg-app-border duration-[120ms] motion-reduce:transition-none ${line}`}
      />
    </div>
  )
}

export function ResizableAside({
  side,
  className,
  children,
  width,
  resize,
}: {
  side: Side
  className: string
  children: ReactNode
  width: string
  resize?: ResizeControl
}) {
  return (
    <aside
      data-ff
      data-resizable-aside={side}
      className={`relative ${className}`}
      style={{ width }}
    >
      {resize && <ResizeSeparator side={side} control={resize} />}
      {children}
    </aside>
  )
}
