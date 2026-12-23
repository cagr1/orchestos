import { expect, test } from 'bun:test'
import {
  addStroke,
  areaElements,
  clearStrokes,
  type Drawing,
  eraseStroke,
  isDrag,
  rectElement,
  type Stroke,
  strokeBox,
  strokeHit,
  strokePath,
  takesWheel,
  toPagePoint,
  undoDrawing,
} from './draw'

const stroke = (tool: Stroke['tool'], ...points: [number, number][]): Stroke => ({
  tool,
  color: '#ff3b30',
  points: points.map(([x, y]) => ({ x, y })) as Stroke['points'],
})

test('a client point lands on the same page point at every zoom and scroll', () => {
  for (const zoom of [0.5, 1, 2]) {
    // The layer's origin moves left and up as the page scrolls.
    const frame = { x: -30, y: -200, width: 100 * zoom }
    expect(toPagePoint({ x: 40 * zoom - 30, y: 250 * zoom - 200 }, frame, 100)).toEqual({
      x: 40,
      y: 250,
    })
  }
})

test('a click without a drag leaves no stroke', () => {
  expect(isDrag(stroke('pen', [10, 10], [11, 12]).points)).toBe(false)
  expect(isDrag(stroke('rect', [10, 10], [40, 10]).points)).toBe(true)
})

test('boxes and paths do not depend on the drag direction', () => {
  const back = stroke('rect', [50, 40], [10, 20])
  expect(strokeBox(back)).toEqual({ x: 10, y: 20, width: 40, height: 20 })
  expect(strokePath(back)).toBe('M10 20 h40 v20 h-40 Z')
  expect(strokePath(stroke('arrow', [0, 0], [100, 0]))).toStartWith('M0 0 L100 0 M')
})

test('the eraser touches lines, not the hollow inside a shape', () => {
  for (const tool of ['rect', 'ellipse'] as const) {
    const shape = stroke(tool, [0, 0], [100, 100])
    expect(strokeHit(shape, { x: 0, y: 50 })).toBe(true)
    expect(strokeHit(shape, { x: 50, y: 50 })).toBe(false)
  }
  expect(strokeHit(stroke('arrow', [0, 0], [100, 0]), { x: 50, y: 5 })).toBe(true)
  expect(strokeHit(stroke('pen', [0, 0], [10, 0], [10, 90]), { x: 14, y: 60 })).toBe(true)
  const text = { ...stroke('text', [20, 20]), size: { width: 60, height: 20 } }
  expect(strokeHit(text, { x: 50, y: 30 })).toBe(true)
  expect(strokeHit(text, { x: 150, y: 30 })).toBe(false)
})

test('undo reverses adding, erasing in place and clearing', () => {
  const a = stroke('pen', [0, 0], [9, 9])
  const b = stroke('rect', [0, 0], [9, 9])
  const two = addStroke(addStroke({ strokes: [], history: [] }, a), b)
  const erased = eraseStroke(two, a)
  expect(erased.strokes).toEqual([b])
  expect(undoDrawing(erased).strokes).toEqual([a, b])
  const cleared = clearStrokes(two)
  expect(cleared.strokes).toEqual([])
  expect(undoDrawing(cleared).strokes).toEqual([a, b])
  let drawing: Drawing = two
  drawing = undoDrawing(undoDrawing(drawing))
  expect(drawing).toEqual({ strokes: [], history: [] })
  expect(undoDrawing(drawing)).toBe(drawing)
  expect(clearStrokes(drawing)).toBe(drawing)
})

const rect = (x: number, y: number, width: number, height: number) => ({ x, y, width, height })

test('a circled area reports up to three visible leaves, largest first, without repeats', () => {
  const leaves = [
    { el: 'backdrop', rect: rect(0, 0, 1000, 1000) },
    { el: 'small', rect: rect(10, 10, 10, 10) },
    { el: 'big', rect: rect(20, 20, 50, 50) },
    { el: 'covered', rect: rect(10, 10, 80, 80) },
    { el: 'mid', rect: rect(30, 30, 20, 20) },
    { el: 'tiny', rect: rect(40, 40, 2, 2) },
    { el: 'big', rect: rect(20, 20, 50, 50) },
  ]
  expect(areaElements(leaves, rect(0, 0, 100, 100), (el) => el !== 'covered')).toEqual([
    'big',
    'mid',
    'small',
  ])
  expect(areaElements(leaves, rect(500, 500, 10, 10))).toEqual(['backdrop'])
  expect(areaElements(leaves, rect(2000, 0, 10, 10))).toEqual([])
})

test('outside the viewport the smallest rectangle under the point answers', () => {
  const candidates = [
    { el: 'body', rect: rect(0, 0, 500, 2000) },
    { el: 'button', rect: rect(10, 1500, 80, 30) },
  ]
  expect(rectElement(candidates, { x: 20, y: 1510 })).toBe('button')
  expect(rectElement(candidates, { x: 900, y: 10 })).toBeNull()
})

test('a part circled on something large is reported; something merely crossed is not', () => {
  const at = (x: number, y: number, width: number, height: number) => ({ x, y, width, height })
  const leaves = [
    { el: 'photo', rect: at(0, 0, 300, 300) },
    { el: 'button', rect: at(0, 100, 20, 20) },
    { el: 'strip', rect: at(80, 0, 900, 300) },
  ]
  expect(areaElements(leaves, at(0, 0, 100, 120))).toEqual(['button', 'photo'])
})

test('a wheel turn moves the inner scroller until its end, then the one around it', () => {
  const list = { overflow: 'auto', offset: 0, size: 900, view: 120 }
  expect(takesWheel(list, 40)).toBe(true)
  expect(takesWheel(list, -40)).toBe(false)
  expect(takesWheel({ ...list, offset: 780 }, 40)).toBe(false)
  expect(takesWheel({ ...list, offset: 780 }, -40)).toBe(true)
  expect(takesWheel({ ...list, overflow: 'hidden' }, 40)).toBe(false)
  expect(takesWheel(list, 0)).toBe(false)
})
