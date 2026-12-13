import { type ReactNode, useEffect, useRef, useState } from 'react'

const defaultLimits = {
  left: { min: 200, max: 420, initial: 256 },
  right: { min: 280, max: 640, initial: 300 },
}

export function ResizableAside({
  side,
  className,
  children,
  storageId,
  limits,
  widthVar,
  expanded = false,
}: {
  side: 'left' | 'right'
  className: string
  children: ReactNode
  storageId?: string
  limits?: { min: number; max: number; initial: number }
  /** Publishes the width as a CSS variable so the header can line up with this aside. */
  widthVar?: string
  expanded?: boolean
}) {
  const { min, max, initial } = limits ?? defaultLimits[side]
  // v2: until 2026-11-19 every first load saved the default, so a new `initial` never reached anyone.
  const storageKey = storageId ?? `orchestos-aside-${side}-width-v2`
  const [width, setWidth] = useState(() => {
    try {
      const saved = Number(localStorage.getItem(storageKey))
      return Number.isFinite(saved) && saved >= min ? Math.min(max, saved) : initial
    } catch {
      return initial
    }
  })
  const [availableMax, setAvailableMax] = useState(max)
  const [dragging, setDragging] = useState(false)
  const aside = useRef<HTMLElement>(null)
  const drag = useRef<{ x: number; width: number } | null>(null)
  const renderedWidth = Math.min(width, availableMax)
  const changeWidth = (next: number) => setWidth(Math.max(min, Math.min(availableMax, next)))

  useEffect(() => {
    try {
      if (width === initial) localStorage.removeItem(storageKey)
      else localStorage.setItem(storageKey, String(width))
    } catch {
      /* Storage may be disabled. */
    }
  }, [storageKey, width, initial])

  useEffect(() => {
    const workspace = aside.current?.closest('[data-dev-browser-workspace], [data-shell-workspace]')
    if (!workspace) return
    const measure = () => {
      if (!workspace.clientWidth) return
      const others = [...workspace.querySelectorAll<HTMLElement>('[data-resizable-aside]')]
        .filter((element) => element !== aside.current && !element.contains(aside.current))
        .reduce((width, element) => width + element.getBoundingClientRect().width, 0)
      const remaining = workspace.clientWidth - others - 360
      setAvailableMax(Math.max(min, Math.min(max, remaining)))
    }
    const observer = new ResizeObserver(measure)
    observer.observe(workspace)
    const observeAsides = () => {
      for (const element of workspace.querySelectorAll('[data-resizable-aside]'))
        observer.observe(element)
      measure()
    }
    const mutations = new MutationObserver(observeAsides)
    mutations.observe(workspace, { childList: true, subtree: true })
    observeAsides()
    return () => {
      observer.disconnect()
      mutations.disconnect()
    }
  }, [min, max])

  useEffect(() => {
    if (!dragging) return
    const { userSelect, cursor } = document.body.style
    document.body.style.userSelect = 'none'
    document.body.style.cursor = 'col-resize'
    return () => {
      document.body.style.userSelect = userSelect
      document.body.style.cursor = cursor
    }
  }, [dragging])

  const stopDragging = () => {
    drag.current = null
    setDragging(false)
  }
  useEffect(() => {
    if (!widthVar) return
    document.documentElement.style.setProperty(widthVar, `${renderedWidth}px`)
    return () => {
      document.documentElement.style.removeProperty(widthVar)
    }
  }, [widthVar, renderedWidth])
  return (
    <aside
      ref={aside}
      data-ff
      data-resizable-aside={side}
      className={`relative ${className}`}
      style={{ width: expanded ? '100%' : renderedWidth }}
    >
      <div
        hidden={expanded}
        className={`absolute top-0 bottom-0 w-1.5 z-30 cursor-col-resize touch-none outline-none group ${side === 'left' ? '-right-[3px]' : '-left-[3px]'}`}
      >
        <hr
          className="absolute inset-0 m-0 h-full w-full border-0 outline-none"
          tabIndex={0}
          aria-label={side === 'left' ? 'Resize navigation sidebar' : 'Resize workspace inspector'}
          aria-orientation="vertical"
          aria-valuenow={renderedWidth}
          aria-valuemin={min}
          aria-valuemax={availableMax}
          onDoubleClick={() => changeWidth(initial)}
          onKeyDown={(event) => {
            if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
            event.preventDefault()
            const direction = (event.key === 'ArrowRight' ? 1 : -1) * (side === 'left' ? 1 : -1)
            changeWidth(renderedWidth + direction * 16)
          }}
          onPointerDown={(event) => {
            if (event.button !== 0) return
            event.preventDefault()
            event.currentTarget.focus()
            event.currentTarget.setPointerCapture(event.pointerId)
            drag.current = { x: event.clientX, width: renderedWidth }
            setDragging(true)
          }}
          onPointerMove={(event) => {
            if (!drag.current) return
            changeWidth(
              drag.current.width + (event.clientX - drag.current.x) * (side === 'left' ? 1 : -1),
            )
          }}
          onPointerUp={(event) => {
            if (event.currentTarget.hasPointerCapture(event.pointerId))
              event.currentTarget.releasePointerCapture(event.pointerId)
            stopDragging()
          }}
          onPointerCancel={stopDragging}
          onLostPointerCapture={stopDragging}
        />
        <span
          className={`pointer-events-none absolute inset-y-0 left-1/2 w-px -translate-x-1/2 group-has-[:focus-visible]:bg-app-border ${dragging ? 'bg-app-border' : ''}`}
        />
      </div>
      {children}
    </aside>
  )
}
