import type { Page } from 'playwright'
import { toolText } from '../prompts/tool-text.ts'
import scrollText from '../prompts/tools/preview_scroll.md' with { type: 'text' }

export async function scrollPreview(
  page: Page,
  points: number[],
  selector: string | undefined,
  assertAllowed: () => void,
) {
  const read = () =>
    page.evaluate((selector) => {
      const picked =
        selector === undefined ? document.documentElement : document.querySelector(selector)
      if (!picked) throw new Error(`No element matches ${selector}`)
      const scene =
        selector === undefined
          ? picked
          : (picked.closest('.pin-spacer') ??
            picked.querySelector(':scope > .pin-spacer') ??
            picked)
      const y = window.scrollY
      const max = Math.max(
        0,
        (document.scrollingElement ?? document.documentElement).scrollHeight - innerHeight,
      )
      const rect = scene.getBoundingClientRect()
      const start = selector === undefined ? 0 : Math.max(0, Math.min(max, y + rect.top))
      const end =
        selector === undefined ? max : Math.max(start, Math.min(max, y + rect.bottom - innerHeight))
      const transforms = Array.from([scene, ...scene.querySelectorAll('*')], (element) => {
        const style = getComputedStyle(element)
        return [style.transform, style.translate, style.rotate, style.scale].join(' ')
      })
      return { y, start, end, transforms, x: innerWidth / 2, centerY: innerHeight / 2 }
    }, selector)

  const content = []
  for (const progress of points) {
    assertAllowed()
    const { last, reached, settled } = await settleWheel(
      page,
      read,
      (state) => state.start + progress * (state.end - state.start),
      assertAllowed,
    )
    assertAllowed()
    const bytes = await page.screenshot({ type: 'jpeg', quality: 80, timeout: 2_000 })
    assertAllowed()
    const actual = last.end <= last.start ? 0 : (last.y - last.start) / (last.end - last.start)
    content.push(
      {
        type: 'text' as const,
        text: JSON.stringify({
          progress: Math.max(0, Math.min(1, actual)),
          ...(reached && settled
            ? {}
            : { warning: toolText(scrollText, reached ? 'unsettled' : 'not reached') }),
        }),
      },
      { type: 'image' as const, data: bytes.toString('base64'), mimeType: 'image/jpeg' },
    )
  }
  return { content, isError: false }
}

interface WheelState {
  y: number
  x: number
  centerY: number
  pixels?: number[]
  transforms: string[]
}

const NUMBER = /-?\d*\.?\d+(?:e[-+]?\d+)?/gi

/** Lenis tarda ~0,5 s en los últimos 2 px: se tolera 1 px de posición y 0,01 de escala u opacidad. */
function nearTransform(left: string, right: string): boolean {
  if (left === right) return true
  if (left.replace(NUMBER, '#') !== right.replace(NUMBER, '#')) return false
  const values = right.match(NUMBER) ?? []
  // matrix(a, b, c, d, x, y): solo x e y son píxeles; detrás pueden venir translate, rotate y scale.
  const matrix = left.startsWith('matrix(')
  return (left.match(NUMBER) ?? []).every(
    (value, index) =>
      Math.abs(Number(value) - Number(values[index])) <=
      (matrix && (index === 4 || index === 5) ? 1 : 0.01),
  )
}

export function nearlyStill(left: WheelState, right: WheelState): boolean {
  const leftPixels = [left.y, ...(left.pixels ?? [])]
  const rightPixels = [right.y, ...(right.pixels ?? [])]
  return (
    leftPixels.length === rightPixels.length &&
    leftPixels.every((value, index) => Math.abs(value - (rightPixels[index] ?? NaN)) <= 1) &&
    left.transforms.length === right.transforms.length &&
    left.transforms.every((value, index) => nearTransform(value, right.transforms[index] ?? ''))
  )
}

export async function settleWheel<T extends WheelState>(
  page: Page,
  read: () => Promise<T>,
  target: (state: T) => number,
  assertAllowed: () => void,
  ready: (state: T) => boolean = () => true,
) {
  const before = await read()
  assertAllowed()
  const delta = Math.round(target(before) - before.y)
  await page.mouse.move(before.x, before.centerY)
  if (delta) await page.mouse.wheel(0, delta)
  const limit = Promise.withResolvers<void>()
  const timer = setTimeout(limit.resolve, 3_000)
  let retries = 2
  let last = before
  // Se compara con el inicio del tramo quieto: una deriva lenta no se acumula sin verse.
  let anchor = before
  let settled = false
  let reached = false
  let still = 0
  try {
    while (!settled) {
      assertAllowed()
      const current = await Promise.race([Bun.sleep(100).then(read), limit.promise])
      if (!current) break
      if (nearlyStill(anchor, current)) still++
      else {
        still = 0
        anchor = current
      }
      last = current
      const missing = Math.round(target(current) - current.y)
      reached = Math.abs(missing) <= 2
      if (still >= 2 && reached && ready(current)) settled = true
      // Lenis can start late or smooth the wheel input.
      else if (still >= 4 && !reached) {
        if (retries === 0) settled = true
        else {
          retries--
          still = 0
          await page.mouse.wheel(0, missing)
        }
      }
    }
  } finally {
    clearTimeout(timer)
  }
  return { last, reached, settled }
}
