import type { ElementPayload, PickElement } from './picker.ts'
import { type PageSnapshot, snapshotPage } from './snapshot.ts'

export const drawTools = ['pen', 'arrow', 'rect', 'ellipse', 'text', 'eraser'] as const
export type DrawTool = (typeof drawTools)[number]
export const drawColors = ['#ff3b30', '#0d99ff', '#ffcc00'] as const
export type DrawColor = (typeof drawColors)[number]

export interface Point {
  x: number
  y: number
}
export interface Box {
  x: number
  y: number
  width: number
  height: number
}
/** Points are in page coordinates: the stroke scrolls with what it marks. */
export interface Stroke {
  tool: Exclude<DrawTool, 'eraser'>
  color: DrawColor
  points: [Point, ...Point[]]
  text?: string
  /** Measured size of a text stroke. */
  size?: { width: number; height: number }
}
export interface DrawMark {
  tool: Stroke['tool']
  color: DrawColor
  text?: string
  elements: ElementPayload[]
}
export interface DrawResult {
  requestId: string
  url: string
  snapshot: PageSnapshot
  marks: DrawMark[]
}

/** `frame` is the layer's client rect; its width over `cssWidth` is the zoom in effect. */
export function toPagePoint(
  client: Point,
  frame: { x: number; y: number; width: number },
  cssWidth: number,
): Point {
  const scale = frame.width / cssWidth || 1
  return { x: (client.x - frame.x) / scale, y: (client.y - frame.y) / scale }
}

export function isDrag(points: readonly Point[]): boolean {
  const [first] = points
  return !!first && points.some((p) => Math.hypot(p.x - first.x, p.y - first.y) > 3)
}

export function strokeBox({ points, size }: Stroke): Box {
  const xs = points.map((p) => p.x)
  const ys = points.map((p) => p.y)
  const x = Math.min(...xs)
  const y = Math.min(...ys)
  return {
    x,
    y,
    width: size?.width ?? Math.max(...xs) - x,
    height: size?.height ?? Math.max(...ys) - y,
  }
}

function arrowHead(from: Point, to: Point): [Point, Point] {
  const angle = Math.atan2(to.y - from.y, to.x - from.x)
  const wing = (turn: number) => ({
    x: to.x - 14 * Math.cos(angle + turn),
    y: to.y - 14 * Math.sin(angle + turn),
  })
  return [wing(Math.PI / 6), wing(-Math.PI / 6)]
}

export function strokePath(stroke: Stroke): string {
  const at = ({ x, y }: Point) => `${x} ${y}`
  const { points } = stroke
  if (stroke.tool === 'pen') return `M${points.map(at).join(' L')}`
  const [start, end = start] = points
  if (stroke.tool === 'arrow') {
    const [left, right] = arrowHead(start, end)
    return `M${at(start)} L${at(end)} M${at(left)} L${at(end)} L${at(right)}`
  }
  const { x, y, width, height } = strokeBox(stroke)
  if (stroke.tool === 'rect') return `M${x} ${y} h${width} v${height} h${-width} Z`
  const rx = width / 2
  const ry = height / 2
  return `M${x} ${y + ry} a${rx} ${ry} 0 1 0 ${width} 0 a${rx} ${ry} 0 1 0 ${-width} 0 Z`
}

function segmentDistance(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const length = dx * dx + dy * dy
  const t = length ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / length)) : 0
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy)
}

/** Whether the eraser at `point` touches the stroke's line (a text counts as its whole box). */
export function strokeHit(stroke: Stroke, point: Point, tolerance = 8): boolean {
  const { x, y, width, height } = strokeBox(stroke)
  if (stroke.tool === 'text')
    return (
      point.x >= x - tolerance &&
      point.x <= x + width + tolerance &&
      point.y >= y - tolerance &&
      point.y <= y + height + tolerance
    )
  let path: Point[] = stroke.points
  if (stroke.tool === 'rect')
    path = [
      { x, y },
      { x: x + width, y },
      { x: x + width, y: y + height },
      { x, y: y + height },
      { x, y },
    ]
  else if (stroke.tool === 'ellipse')
    path = Array.from({ length: 65 }, (_, i) => ({
      x: x + (width / 2) * (1 + Math.cos((i * Math.PI) / 32)),
      y: y + (height / 2) * (1 + Math.sin((i * Math.PI) / 32)),
    }))
  return path.some((a, i) => segmentDistance(point, a, path[i + 1] ?? a) <= tolerance)
}

export type DrawChange =
  | { type: 'add'; stroke: Stroke }
  | { type: 'erase'; stroke: Stroke; index: number }
  | { type: 'clear'; strokes: Stroke[] }

export interface Drawing {
  strokes: Stroke[]
  history: DrawChange[]
}

export function addStroke({ strokes, history }: Drawing, stroke: Stroke): Drawing {
  return { strokes: [...strokes, stroke], history: [...history, { type: 'add', stroke }] }
}

export function eraseStroke(drawing: Drawing, stroke: Stroke): Drawing {
  const index = drawing.strokes.indexOf(stroke)
  if (index < 0) return drawing
  return {
    strokes: drawing.strokes.filter((other) => other !== stroke),
    history: [...drawing.history, { type: 'erase', stroke, index }],
  }
}

export function clearStrokes(drawing: Drawing): Drawing {
  if (!drawing.strokes.length) return drawing
  return {
    strokes: [],
    history: [...drawing.history, { type: 'clear', strokes: drawing.strokes }],
  }
}

export function undoDrawing(drawing: Drawing): Drawing {
  const change = drawing.history.at(-1)
  if (!change) return drawing
  const history = drawing.history.slice(0, -1)
  if (change.type === 'clear') return { strokes: change.strokes, history }
  if (change.type === 'add')
    return { strokes: drawing.strokes.filter((other) => other !== change.stroke), history }
  const strokes = [...drawing.strokes]
  strokes.splice(change.index, 0, change.stroke)
  return { strokes, history }
}

/** The leaves mostly inside `box`, largest first; then the larger surface it was drawn on, if visible. */
export function areaElements<T>(
  leaves: readonly { el: T; rect: Box }[],
  box: Box,
  visible: (el: T, centre: Point) => boolean = () => true,
  limit = 3,
): T[] {
  const inside = leaves.flatMap(({ el, rect }) => {
    const x = Math.max(rect.x, box.x)
    const y = Math.max(rect.y, box.y)
    const width = Math.min(rect.x + rect.width, box.x + box.width) - x
    const height = Math.min(rect.y + rect.height, box.y + box.height) - y
    if (width <= 0 || height <= 0) return []
    const area = width * height
    // Something large that only crosses the box is not what was circled.
    if (area * 2 < Math.min(rect.width * rect.height, box.width * box.height)) return []
    const whole = area * 2 >= rect.width * rect.height
    return [{ el, area, whole, centre: { x: x + width / 2, y: y + height / 2 } }]
  })
  const found: T[] = []
  for (const { el, centre } of inside.sort(
    (a, b) => Number(b.whole) - Number(a.whole) || b.area - a.area,
  )) {
    if (found.length === limit) break
    if (!found.includes(el) && visible(el, centre)) found.push(el)
  }
  return found
}

/** The smallest rectangle holding the point: stands in for hit testing outside the viewport. */
export function rectElement<T>(
  candidates: readonly { el: T; rect: Box }[],
  { x, y }: Point,
): T | null {
  let best: { el: T; area: number } | null = null
  for (const { el, rect } of candidates) {
    if (x < rect.x || y < rect.y || x > rect.x + rect.width || y > rect.y + rect.height) continue
    const area = rect.width * rect.height
    // Later in document order wins a tie: it is the deeper one.
    if (!best || area <= best.area) best = { el, area }
  }
  return best?.el ?? null
}

export interface Scroller {
  overflow: string
  offset: number
  size: number
  view: number
}

/** Whether a wheel turn of `delta` moves this container, or passes on to the one around it. */
export function takesWheel({ overflow, offset, size, view }: Scroller, delta: number): boolean {
  if (!delta || (overflow !== 'auto' && overflow !== 'scroll')) return false
  return delta < 0 ? offset > 0 : offset + view < size - 1
}

export interface DrawPage {
  post: (message: unknown) => void
  /** Elements at a client point, from the top layer down, including ones that ignore the mouse. */
  stackAt: (x: number, y: number) => Element[]
  pickLayer: (stack: Element[]) => Element | null
  isEmpty: (el: Element) => boolean
  payload: (el: PickElement, computed: CSSStyleDeclaration, href: string) => ElementPayload
  /** Drawing starts: element selection has to stop. */
  onStart: () => void
}

const SVG = 'http://www.w3.org/2000/svg'
const PROBE = 100
const FONT_SIZE = 18
const pageEvents = [
  'pointerdown',
  'pointermove',
  'pointerup',
  'pointercancel',
  'mousedown',
  'mousemove',
  'mouseup',
  'click',
  'dblclick',
  'auxclick',
  'contextmenu',
  'touchstart',
  'touchmove',
  'touchend',
]

const important = (el: HTMLElement | SVGElement, styles: Record<string, string>) => {
  for (const [name, value] of Object.entries(styles)) el.style.setProperty(name, value, 'important')
}

/** Create before any other window listener of the runtime: it keeps the pointer from the page. */
export function createDrawing(page: DrawPage) {
  let on = false
  let tool: DrawTool = 'pen'
  let color: DrawColor = drawColors[0]
  let drawing: Drawing = { strokes: [], history: [] }
  let draft: Stroke | null = null
  let erasing = false
  let editor: { input: HTMLInputElement; at: Point; color: DrawColor } | null = null

  // The page may style `svg`, `div` or `input`: every property that matters is pinned inline.
  const layer = document.createElementNS(SVG, 'svg')
  important(layer, {
    position: 'absolute',
    left: '0',
    top: '0',
    margin: '0',
    padding: '0',
    // Strokes overflow the probe box, so the layer never adds scroll to the page.
    width: `${PROBE}px`,
    height: `${PROBE}px`,
    'max-width': 'none',
    'max-height': 'none',
    overflow: 'visible',
    display: 'block',
    visibility: 'visible',
    opacity: '1',
    transform: 'none',
    'z-index': '2147483647',
    'pointer-events': 'none',
  })
  const catcher = document.createElement('div')
  important(catcher, {
    position: 'fixed',
    inset: '0',
    margin: '0',
    display: 'block',
    background: 'transparent',
    cursor: 'crosshair',
    'touch-action': 'none',
    'z-index': '2147483647',
    'pointer-events': 'auto',
  })

  const owns = (el: unknown) =>
    el === catcher || el === editor?.input || (el instanceof Node && layer.contains(el))

  const shape = (name: string, attributes: Record<string, string>, styles: object) => {
    const node = document.createElementNS(SVG, name)
    for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value)
    important(node, { ...styles, 'pointer-events': 'none' })
    return node
  }

  const render = () => {
    const strokes = draft ? [...drawing.strokes, draft] : drawing.strokes
    if (!layer.isConnected) document.documentElement.append(layer)
    layer.replaceChildren()
    for (const stroke of strokes) {
      if (stroke.tool === 'text') {
        const [at] = stroke.points
        const node = shape(
          'text',
          { x: String(at.x), y: String(at.y) },
          {
            fill: stroke.color,
            stroke: '#fff',
            'stroke-width': '3px',
            'paint-order': 'stroke',
            font: `600 ${FONT_SIZE}px system-ui,sans-serif`,
            'dominant-baseline': 'text-before-edge',
            'white-space': 'pre',
          },
        )
        node.textContent = stroke.text ?? ''
        layer.append(node)
        const { width, height } = (node as SVGGraphicsElement).getBBox()
        stroke.size = { width, height }
        continue
      }
      const d = strokePath(stroke)
      for (const [paint, width] of [
        ['#fff', '5px'],
        [stroke.color, '3px'],
      ])
        layer.append(
          shape(
            'path',
            { d },
            {
              fill: 'none',
              stroke: paint,
              'stroke-width': width,
              'stroke-linecap': 'round',
              'stroke-linejoin': 'round',
            },
          ),
        )
    }
  }

  const report = () =>
    page.post({
      type: 'orchestos:draw-state',
      count: drawing.strokes.length,
      canUndo: drawing.history.length > 0,
    })

  const change = (next: Drawing) => {
    if (next === drawing) return
    drawing = next
    render()
    report()
  }

  const closeEditor = (keep: boolean) => {
    if (!editor) return
    const { input, at, color } = editor
    editor = null
    const text = input.value.trim()
    input.remove()
    if (keep && text) change(addStroke(drawing, { tool: 'text', color, points: [at], text }))
  }

  const toPage = (client: Point) => toPagePoint(client, layer.getBoundingClientRect(), PROBE)

  const openEditor = (client: Point, at: Point) => {
    const input = document.createElement('input')
    input.setAttribute('aria-label', 'Drawing text')
    important(input, {
      position: 'fixed',
      left: '0',
      top: '0',
      margin: '0',
      padding: '0 2px',
      width: '220px',
      height: 'auto',
      border: `1px dashed ${color}`,
      outline: 'none',
      background: '#fff',
      color: '#111',
      font: `600 ${FONT_SIZE}px system-ui,sans-serif`,
      'z-index': '2147483647',
      'pointer-events': 'auto',
    })
    document.documentElement.append(input)
    // Fixed offsets are zoomed with the page.
    const scale = layer.getBoundingClientRect().width / PROBE || 1
    important(input, { left: `${client.x / scale}px`, top: `${client.y / scale}px` })
    editor = { input, at, color }
    input.addEventListener('blur', () => {
      if (editor?.input === input) closeEditor(true)
    })
    input.focus()
  }

  const erase = (point: Point) => {
    const stroke = drawing.strokes.findLast((other) => strokeHit(other, point))
    if (stroke) change(eraseStroke(drawing, stroke))
  }

  const pointer = (event: PointerEvent) => {
    const client = { x: event.clientX, y: event.clientY }
    if (event.type === 'pointerdown') {
      if (event.button !== 0) return
      // A prevented press does not focus the frame, and Esc and undo need it.
      window.focus()
      if (editor) {
        closeEditor(true)
        return
      }
      if (!layer.isConnected) render()
      const at = toPage(client)
      if (tool === 'text') openEditor(client, at)
      else if (tool === 'eraser') {
        erasing = true
        erase(at)
      } else draft = { tool, color, points: [at] }
      catcher.setPointerCapture?.(event.pointerId)
    } else if (event.type === 'pointermove') {
      if (erasing) erase(toPage(client))
      else if (draft) {
        const at = toPage(client)
        draft.points = draft.tool === 'pen' ? [...draft.points, at] : [draft.points[0], at]
        render()
      }
    } else if (event.type === 'pointerup' || event.type === 'pointercancel') {
      erasing = false
      const stroke = draft
      draft = null
      if (stroke && isDrag(stroke.points)) change(addStroke(drawing, stroke))
      else if (stroke) render()
    }
  }

  for (const type of pageEvents)
    window.addEventListener(
      type,
      (event) => {
        if (!on || !(event.target === catcher || event.target === editor?.input)) return
        event.stopImmediatePropagation()
        // Inside the editor the browser places the caret.
        if (event.target !== catcher) return
        if (event.cancelable) event.preventDefault()
        if (type.startsWith('pointer')) pointer(event as PointerEvent)
      },
      { capture: true, passive: false },
    )

  // The catcher sits outside the page's own scrollers, so the browser would only scroll the document.
  window.addEventListener(
    'wheel',
    (event) => {
      if (!on || event.target !== catcher || event.ctrlKey) return
      event.stopImmediatePropagation()
      const under = page.stackAt(event.clientX, event.clientY).find((el) => !owns(el))
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? window.innerHeight : 1
      for (let el = under; el && el !== document.body; el = el.parentElement ?? undefined) {
        const style = getComputedStyle(el)
        const x = takesWheel(
          {
            overflow: style.overflowX,
            offset: el.scrollLeft,
            size: el.scrollWidth,
            view: el.clientWidth,
          },
          event.deltaX,
        )
        const y = takesWheel(
          {
            overflow: style.overflowY,
            offset: el.scrollTop,
            size: el.scrollHeight,
            view: el.clientHeight,
          },
          event.deltaY,
        )
        if (!x && !y) continue
        event.preventDefault()
        el.scrollBy({
          left: x ? event.deltaX * unit : 0,
          top: y ? event.deltaY * unit : 0,
          behavior: 'instant',
        })
        return
      }
    },
    { capture: true, passive: false },
  )

  const stop = () => {
    if (!on) return
    closeEditor(true)
    on = false
    erasing = false
    draft = null
    catcher.remove()
    render()
  }

  for (const type of ['keydown', 'keypress', 'keyup'] as const)
    window.addEventListener(
      type,
      (event) => {
        if (!on) return
        const down = type === 'keydown'
        if (editor) {
          event.stopImmediatePropagation()
          if (!down || event.isComposing) return
          if (event.key === 'Enter' || event.key === 'Escape') {
            event.preventDefault()
            closeEditor(event.key === 'Enter')
          }
          return
        }
        const undo = (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'z'
        if (!undo && event.key !== 'Escape') return
        event.preventDefault()
        event.stopImmediatePropagation()
        if (!down) return
        if (undo) change(undoDrawing(drawing))
        else {
          stop()
          page.post({ type: 'orchestos:draw-off' })
        }
      },
      true,
    )

  const marksOf = (): DrawMark[] => {
    const frame = layer.getBoundingClientRect()
    const scale = frame.width / PROBE || 1
    const toClient = ({ x, y }: Point) => ({ x: frame.x + x * scale, y: frame.y + y * scale })
    const painted = Array.from(document.body?.querySelectorAll('*') ?? []).flatMap((el) => {
      // An icon is one element: its paths are no use to whoever edits the source.
      if (owns(el) || el.parentElement?.closest('svg')) return []
      const rect = el.getBoundingClientRect()
      if (!rect.width || !rect.height) return []
      if (el.checkVisibility?.({ visibilityProperty: true, opacityProperty: true }) === false)
        return []
      return page.isEmpty(el) ? [] : [{ el, rect }]
    })
    const leaves = painted.filter(
      ({ el }) => el.tagName.toLowerCase() === 'svg' || !el.firstElementChild,
    )
    const inView = ({ x, y }: Point) =>
      x >= 0 && y >= 0 && x < window.innerWidth && y < window.innerHeight
    const stackAt = ({ x, y }: Point) => page.stackAt(x, y).filter((el) => !owns(el))
    const under = (point: Point) =>
      inView(point) ? page.pickLayer(stackAt(point)) : rectElement(painted, point)
    // A menu over the content must not report what it covers.
    const onTop = (el: Element, centre: Point) => {
      if (!inView(centre)) return true
      const top = page.pickLayer(stackAt(centre))
      return !top || el.contains(top) || top.contains(el)
    }
    return drawing.strokes.map((stroke) => {
      let found: (Element | null)[]
      if (stroke.tool === 'arrow') found = [under(toClient(stroke.points[1] ?? stroke.points[0]))]
      else if (stroke.tool === 'text') found = [under(toClient(stroke.points[0]))]
      else {
        const box = strokeBox(stroke)
        const corner = toClient(box)
        found = areaElements(
          leaves,
          { ...corner, width: box.width * scale, height: box.height * scale },
          onTop,
        )
        if (!found.length)
          found = [under(toClient({ x: box.x + box.width / 2, y: box.y + box.height / 2 }))]
      }
      return {
        tool: stroke.tool,
        color: stroke.color,
        ...(stroke.text && { text: stroke.text }),
        elements: found.flatMap((el) =>
          el
            ? [page.payload(el as unknown as PickElement, getComputedStyle(el), location.href)]
            : [],
        ),
      }
    })
  }

  const finish = (requestId: string) => {
    closeEditor(true)
    if (!layer.isConnected) render()
    catcher.remove()
    try {
      const marks = marksOf()
      page.post({
        type: 'orchestos:draw-result',
        requestId,
        url: location.href,
        snapshot: snapshotPage(),
        marks,
      })
    } finally {
      if (on) document.documentElement.append(catcher)
    }
  }

  return {
    stop,
    /** Another page in the same document: nothing drawn belongs to it, not even as undo. */
    reset() {
      if (!on && !editor && !drawing.history.length) return
      closeEditor(false)
      const wasOn = on
      stop()
      drawing = { strokes: [], history: [] }
      render()
      report()
      if (wasOn) page.post({ type: 'orchestos:draw-off' })
    },
    /** Handles a message from the parent; false when it is not about drawing. */
    receive(data: Record<string, unknown> | null | undefined): boolean {
      switch (data?.type) {
        case 'orchestos:draw': {
          if (typeof data.on !== 'boolean') return true
          closeEditor(true)
          if (drawTools.includes(data.tool as DrawTool)) tool = data.tool as DrawTool
          if (drawColors.includes(data.color as DrawColor)) color = data.color as DrawColor
          if (!data.on) stop()
          else {
            page.onStart()
            on = true
            render()
            document.documentElement.append(catcher)
          }
          return true
        }
        case 'orchestos:draw-undo':
          closeEditor(true)
          change(undoDrawing(drawing))
          return true
        case 'orchestos:draw-clear':
          closeEditor(false)
          change(clearStrokes(drawing))
          return true
        case 'orchestos:draw-finish':
          if (typeof data.requestId === 'string') finish(data.requestId)
          return true
        default:
          return false
      }
    },
  }
}
