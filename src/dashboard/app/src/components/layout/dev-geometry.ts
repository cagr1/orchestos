export type DevWidths = Partial<Record<'nav' | 'browser' | 'inspector', number>>
export type DevWidth = keyof DevWidths
type WidthStorage = Pick<Storage, 'getItem' | 'setItem'>
type Mode = 'thread' | 'split' | 'browser' | 'inspector'

const storageKey = 'orchestos-dev-widths'
const legacyKeys = {
  nav: 'orchestos-aside-left-width-v2',
  browser: 'orchestos-dev-browser-width',
  inspector: 'orchestos-aside-right-width-v2',
}
const limits = {
  nav: { min: 220, max: 420, initial: 256 },
  browser: { min: 360, max: 1400 },
  // La fila de herramientas y acciones entra entera en el ancho mínimo.
  inspector: { min: 240, max: 640, initial: 300 },
}
const minThread = 420
const minSplit = minThread + limits.browser.min
const minNavViewport = minSplit + limits.nav.min

export function clampWidth(width: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Math.round(width)))
}

function validWidths(values: DevWidths): DevWidths {
  const widths: DevWidths = {}
  for (const key of Object.keys(limits) as DevWidth[]) {
    const width = values[key]
    if (typeof width === 'number' && Number.isFinite(width) && width >= limits[key].min)
      widths[key] = clampWidth(width, limits[key].min, limits[key].max)
  }
  return widths
}

export function writeDevWidths(storage: WidthStorage | undefined, widths: DevWidths): void {
  try {
    storage?.setItem(storageKey, JSON.stringify(widths))
  } catch {
    /* Storage may be disabled. */
  }
}

export function readDevWidths(storage: WidthStorage | undefined): DevWidths {
  if (!storage) return {}
  try {
    const saved = storage.getItem(storageKey)
    if (saved !== null) return validWidths(JSON.parse(saved) ?? {})
    const widths = validWidths({
      nav: Number(storage.getItem(legacyKeys.nav)),
      browser: Number(storage.getItem(legacyKeys.browser)),
      inspector: Number(storage.getItem(legacyKeys.inspector)),
    })
    writeDevWidths(storage, widths)
    return widths
  } catch {
    return {}
  }
}

export function computeDevLayout(
  viewport: number,
  {
    widths,
    mode,
    navOpen,
    dev = true,
    inspector = mode === 'inspector',
  }: {
    widths: DevWidths
    mode: Mode
    navOpen: boolean
    dev?: boolean
    /** Archivos, Diff o Historial a la vista: su ancho es el mismo se abran solos o tras el Browser. */
    inspector?: boolean
  },
) {
  const compact = dev && viewport < minSplit
  const autoCollapseNav = dev && viewport < minNavViewport
  const navLimits = {
    min: limits.nav.min,
    max: Math.min(limits.nav.max, dev ? viewport - minSplit : viewport - limits.nav.min),
  }
  const nav =
    navOpen && !autoCollapseNav && navLimits.max >= navLimits.min
      ? clampWidth(widths.nav ?? limits.nav.initial, navLimits.min, navLimits.max)
      : 0
  const available = viewport - nav
  const rightKey = inspector ? 'inspector' : 'browser'
  const rightRange =
    (mode === 'split' || mode === 'inspector') && !compact
      ? {
          min: limits[rightKey].min,
          max: Math.min(limits[rightKey].max, available - minThread),
        }
      : null
  const effectiveMode =
    compact && (mode === 'split' || mode === 'browser') ? 'compactBrowser' : mode
  let right = 0
  if (effectiveMode === 'compactBrowser') right = available
  else if (effectiveMode === 'browser') right = available - 52
  else if (rightRange) {
    const preferred = widths[rightKey] ?? (inspector ? limits.inspector.initial : available * 0.46)
    right = clampWidth(preferred, rightRange.min, rightRange.max)
  }

  return {
    mode: effectiveMode,
    compact,
    autoCollapseNav,
    nav,
    navOverlay: autoCollapseNav ? Math.min(viewport, widths.nav ?? limits.nav.initial) : 0,
    thread: available - right,
    right,
    navRange: nav > 0 ? navLimits : null,
    rightKey: rightKey as DevWidth,
    rightRange,
  }
}
