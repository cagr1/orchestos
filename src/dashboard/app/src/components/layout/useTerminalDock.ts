import { useCallback, useEffect, useState } from 'react'
import type { ResizeControl } from '../common/ResizableAside'
import {
  dockHeight,
  dockRange,
  initialDockHeight,
  readTerminalDock,
  type TerminalDockState,
  writeTerminalDock,
} from './terminal-dock'

function preferenceStorage() {
  try {
    return window.localStorage
  } catch {
    return undefined
  }
}

export function useTerminalDock(scale: number) {
  const [state, setState] = useState(() => readTerminalDock(preferenceStorage()))
  const [draft, setDraft] = useState<number>()
  const [windowHeight, setWindowHeight] = useState(() => window.innerHeight)
  const cancel = useCallback(() => setDraft(undefined), [])

  useEffect(() => writeTerminalDock(preferenceStorage(), state), [state])
  useEffect(() => {
    const measure = () => setWindowHeight(window.innerHeight)
    window.addEventListener('resize', measure)
    return () => window.removeEventListener('resize', measure)
  }, [])

  const viewport = windowHeight / scale
  const height = dockHeight(draft ?? state.height, viewport)
  const update = (patch: Partial<TerminalDockState>) =>
    setState((current) => ({ ...current, ...patch }))
  const saveHeight = (next: number) => {
    update({ height: next })
    cancel()
  }
  const resize: ResizeControl = {
    ...dockRange(viewport),
    value: height,
    scale,
    onDrag: setDraft,
    onCommit: saveHeight,
    onCancel: cancel,
    onReset: () => saveHeight(initialDockHeight),
  }

  return {
    below: state.below,
    open: state.open,
    height,
    resize,
    moveBelow: (open: Record<string, boolean>) => update({ below: true, open }),
    moveRight: () => update({ below: false }),
    setOpen: (projectId: string, open: boolean) =>
      setState((current) => ({ ...current, open: { ...current.open, [projectId]: open } })),
  }
}
