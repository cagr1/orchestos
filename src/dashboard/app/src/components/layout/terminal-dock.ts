import { clampWidth } from './dev-geometry'

export interface TerminalDockState {
  below: boolean
  height: number
  /** Solo cuenta abajo: a la derecha manda la herramienta elegida. */
  open: Record<string, boolean>
}
type DockStorage = Pick<Storage, 'getItem' | 'setItem'>

const storageKey = 'orchestos-terminal-dock'
export const initialDockHeight = 260
const minHeight = 120
/** Cabecera de la app más lo mínimo para leer el chat y escribir encima. */
const reserved = 280

export function dockRange(viewportHeight: number) {
  return { min: minHeight, max: Math.max(minHeight, Math.round(viewportHeight) - reserved) }
}

export function dockHeight(height: number, viewportHeight: number): number {
  const { min, max } = dockRange(viewportHeight)
  return clampWidth(height, min, max)
}

/** El sitio es uno para todos los proyectos: al bajar, la terminal a la vista en otro no se pierde. */
export function openWhenBelow(
  activeId: string,
  rightOpen: Record<string, boolean>,
  tools: Record<string, string>,
): Record<string, boolean> {
  const others = Object.keys(tools).filter((id) => rightOpen[id] && tools[id] === 'terminal')
  return Object.fromEntries([...others, activeId].map((id) => [id, true]))
}

export function readTerminalDock(storage: DockStorage | undefined): TerminalDockState {
  const initial = { below: false, height: initialDockHeight, open: {} }
  try {
    const saved = JSON.parse(storage?.getItem(storageKey) ?? 'null')
    if (!saved || typeof saved !== 'object') return initial
    return {
      below: saved.below === true,
      height:
        typeof saved.height === 'number' && saved.height >= minHeight
          ? saved.height
          : initialDockHeight,
      open: Object.fromEntries(
        Object.entries(saved.open ?? {}).filter(([, open]) => open === true),
      ) as Record<string, boolean>,
    }
  } catch {
    return initial
  }
}

export function writeTerminalDock(storage: DockStorage | undefined, state: TerminalDockState) {
  try {
    storage?.setItem(storageKey, JSON.stringify(state))
  } catch {
    /* Storage may be disabled. */
  }
}
