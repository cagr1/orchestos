import type { Page } from 'playwright'
import { settleWheel } from './preview-scroll.ts'

export async function framePreviewSelector(
  page: Page,
  selector: string,
  assertAllowed: () => void,
) {
  const read = () =>
    page.evaluate((selector) => {
      const elements = document.querySelectorAll(selector)
      const element = elements[0]
      if (!element) throw new Error(`No element matches ${selector}`)
      const scene = element.closest('.pin-spacer')
      const rect = element.getBoundingClientRect()
      const y = window.scrollY
      const max = Math.max(
        0,
        (document.scrollingElement ?? document.documentElement).scrollHeight - innerHeight,
      )
      const clamp = (point: number) => Math.max(0, Math.min(max, point))
      const sceneRect = scene?.getBoundingClientRect()
      const center = clamp(y + rect.top - Math.max(0, (innerHeight - rect.height) / 2))
      const start = sceneRect ? clamp(y + sceneRect.top) : center
      const end = sceneRect ? Math.max(start, clamp(y + sceneRect.bottom - innerHeight)) : center

      let left = Math.max(0, rect.left)
      let top = Math.max(0, rect.top)
      let right = Math.min(innerWidth, rect.right)
      let bottom = Math.min(innerHeight, rect.bottom)
      let opacity = 1
      const style = getComputedStyle(element)
      for (let ancestor: Element | null = element; ancestor; ancestor = ancestor.parentElement) {
        const style = getComputedStyle(ancestor)
        opacity *= Number(style.opacity)
        if (ancestor === element || ancestor === document.documentElement) continue
        const bounds = ancestor.getBoundingClientRect()
        if (style.overflowX !== 'visible') {
          left = Math.max(left, bounds.left + ancestor.clientLeft)
          right = Math.min(right, bounds.left + ancestor.clientLeft + ancestor.clientWidth)
        }
        if (style.overflowY !== 'visible') {
          top = Math.max(top, bounds.top + ancestor.clientTop)
          bottom = Math.min(bottom, bounds.top + ancestor.clientTop + ancestor.clientHeight)
        }
      }

      const area = rect.width * rect.height
      const intersection = Math.max(0, right - left) * Math.max(0, bottom - top)
      const coverage = area ? intersection / area : 0
      let clear = 0
      if (coverage && opacity > 0 && style.visibility === 'visible') {
        // Mid-edges, not corners: rounded elements have empty corners. 2 px in, hit testing rounds to pixels.
        const insetX = Math.min((right - left) / 2, Math.max(2, (right - left) * 0.05))
        const insetY = Math.min((bottom - top) / 2, Math.max(2, (bottom - top) * 0.05))
        const middleX = (left + right) / 2
        const middleY = (top + bottom) / 2
        for (const [x, y] of [
          [middleX, middleY],
          [middleX, top + insetY],
          [middleX, bottom - insetY],
          [left + insetX, middleY],
          [right - insetX, middleY],
        ] as const) {
          const stack = document.elementsFromPoint(x, y)
          const hit = stack[0]
          if (
            element.contains(hit ?? null) ||
            (hit?.contains(element) && style.pointerEvents === 'none')
          )
            clear++
        }
      }
      const visible = clear > 0
      const clipped = coverage < 0.999 || clear < 5
      return {
        y,
        x: innerWidth / 2,
        centerY: innerHeight / 2,
        start,
        end,
        pinned: !!scene,
        visible,
        clipped,
        opacity,
        coverage,
        clear,
        score: coverage * opacity * (clear / 5),
        matches: elements.length,
        pixels: [rect.x, rect.y, rect.width, rect.height],
        transforms: [String(opacity), style.transform, String(clear)],
      }
    }, selector)

  assertAllowed()
  const initial = await read()
  const points = initial.pinned && initial.end > initial.start ? [0, 0.2, 0.4, 0.6, 0.8, 1] : [0]
  const target = (point: number) => initial.start + point * (initial.end - initial.start)
  const inspect = (point: number) =>
    settleWheel(
      page,
      read,
      () => target(point),
      assertAllowed,
      (state) =>
        initial.pinned
          ? state.coverage < 0.999 || state.opacity < 0.999 || state.clear === 5
          : state.visible && state.clear === 5 && state.opacity >= 0.999,
    )
  let best = { point: 0, state: initial }
  let sampled = false
  let complete = false
  let lastPoint = 0
  for (const point of points) {
    const { last, settled, reached } = await inspect(point)
    lastPoint = point
    complete = settled && reached && last.visible && !last.clipped && last.opacity >= 0.999
    if (complete || !sampled || last.score > best.state.score) best = { point, state: last }
    sampled = true
    if (complete) break
  }
  if (best.point !== lastPoint) best.state = (await inspect(best.point)).last
  const state = best.state
  const progress = state.end > state.start ? (state.y - state.start) / (state.end - state.start) : 0
  return {
    visible: state.visible,
    clipped: state.clipped,
    ...(initial.pinned ? { progress: Math.max(0, Math.min(1, progress)) } : {}),
    matches: state.matches,
    ...(complete
      ? {}
      : {
          warning:
            'The element did not fully settle into view. Use preview_scroll to inspect other positions.',
        }),
  }
}
