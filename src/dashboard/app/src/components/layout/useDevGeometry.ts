import { type CSSProperties, useCallback, useEffect, useState } from 'react'
import type { ResizeControl } from '../common/ResizableAside'
import { computeDevLayout, type DevWidth, readDevWidths, writeDevWidths } from './dev-geometry'

type Options = Omit<Parameters<typeof computeDevLayout>[1], 'widths'>

function preferenceStorage() {
  try {
    return window.localStorage
  } catch {
    return undefined
  }
}

export function useDevGeometry(scale: number, options: Options) {
  const [windowWidth, setWindowWidth] = useState(() => window.innerWidth)
  const [widths, setWidths] = useState(() => readDevWidths(preferenceStorage()))
  const [draft, setDraft] = useState<{ key: DevWidth; width: number }>()
  const cancel = useCallback(() => setDraft(undefined), [])

  useEffect(() => {
    const measure = () => setWindowWidth(window.innerWidth)
    window.addEventListener('resize', measure)
    measure()
    return () => window.removeEventListener('resize', measure)
  }, [])

  const viewport = Math.floor(windowWidth / scale)
  const layout = computeDevLayout(viewport, {
    ...options,
    widths: draft ? { ...widths, [draft.key]: draft.width } : widths,
  })
  const save = (key: DevWidth, width?: number) => {
    const next = { ...widths }
    if (width === undefined) delete next[key]
    else next[key] = width
    setWidths(next)
    writeDevWidths(preferenceStorage(), next)
    cancel()
  }
  const control = (
    key: DevWidth,
    range: { min: number; max: number } | null,
    value: number,
  ): ResizeControl | undefined =>
    range
      ? {
          ...range,
          value,
          scale,
          onDrag: (width) => setDraft({ key, width }),
          onCommit: (width) => save(key, width),
          onCancel: cancel,
          onReset: () => save(key),
        }
      : undefined

  const variables = {
    '--nav-width': `${layout.nav}px`,
    '--nav-overlay-width': `${layout.navOverlay}px`,
    '--thread-width': `${layout.thread}px`,
    '--dev-right-width': `${layout.right}px`,
  } as CSSProperties

  return {
    ...layout,
    variables,
    navResize: control('nav', layout.navRange, layout.nav),
    rightResize: control(
      options.mode === 'inspector' ? 'inspector' : 'browser',
      layout.rightRange,
      layout.right,
    ),
  }
}
