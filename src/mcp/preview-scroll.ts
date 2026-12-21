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
    const before = await read()
    const delta = Math.round(before.start + progress * (before.end - before.start) - before.y)
    await page.mouse.move(before.x, before.centerY)
    if (delta) await page.mouse.wheel(0, delta)
    const limit = Promise.withResolvers<void>()
    const timer = setTimeout(limit.resolve, 3_000)
    let retries = 2
    let last = before
    let settled = false
    let reached = false
    let still = 0
    try {
      while (!settled) {
        const current = await Promise.race([Bun.sleep(100).then(read), limit.promise])
        if (!current) break
        const same =
          current.y === last.y &&
          current.transforms.length === last.transforms.length &&
          current.transforms.every((transform, index) => transform === last.transforms[index])
        still = same ? still + 1 : 0
        last = current
        const target = current.start + progress * (current.end - current.start)
        const missing = Math.round(target - current.y)
        // Lenis puede tardar en arrancar o repartir la rueda: quieto lejos del punto no es haber llegado.
        reached = Math.abs(missing) <= 2
        if (still >= 2 && reached) settled = true
        else if (still >= 4) {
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
    assertAllowed()
    const bytes = await page.screenshot({ type: 'png', timeout: 2_000 })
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
      { type: 'image' as const, data: bytes.toString('base64'), mimeType: 'image/png' },
    )
  }
  return { content, isError: false }
}
