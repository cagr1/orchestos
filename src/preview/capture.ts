import type { Browser } from 'playwright'
import { launchBrowser } from '../browser/launch.ts'
import { type PageSnapshot, SCROLL_ATTRIBUTE } from './snapshot.ts'

export type SnapshotCapture = (url: string, snapshot: PageSnapshot) => Promise<Uint8Array>

/** Paints the snapshot at its own address, so its styles, fonts and images resolve as in the page. */
export async function captureSnapshot(
  url: string,
  snapshot: PageSnapshot,
  launch: () => Promise<{ browser: Browser }> = launchBrowser,
): Promise<Uint8Array> {
  const { browser } = await launch()
  try {
    const context = await browser.newContext({
      viewport: { width: snapshot.width, height: snapshot.height },
      deviceScaleFactor: snapshot.scale,
      serviceWorkers: 'block',
      acceptDownloads: false,
    })
    const page = await context.newPage()
    let served = false
    await page.route('**/*', (route) => {
      if (served || !route.request().isNavigationRequest()) return route.continue()
      served = true
      return route.fulfill({
        contentType: 'text/html; charset=utf-8',
        // The snapshot is already the result of its scripts; running them again would change it.
        headers: { 'content-security-policy': "script-src 'none'" },
        body: snapshot.html,
      })
    })
    await page.goto(url, { waitUntil: 'commit', timeout: 10_000 })
    // A resource that never answers leaves its gap, not the whole image.
    await page.waitForLoadState('load', { timeout: 8_000 }).catch(() => {})
    await page.evaluate(
      async ({ attribute, x, y }) => {
        await Promise.race([
          document.fonts.ready,
          new Promise((resolve) => setTimeout(resolve, 2_000)),
        ])
        for (const el of document.querySelectorAll(`[${attribute}]`)) {
          const [left, top] = (el.getAttribute(attribute) ?? '').split(',').map(Number)
          el.scrollTo({ left, top, behavior: 'instant' })
        }
        window.scrollTo({ left: x, top: y, behavior: 'instant' })
      },
      { attribute: SCROLL_ATTRIBUTE, ...snapshot.scroll },
    )
    return await page.screenshot({ type: 'png', timeout: 8_000 })
  } finally {
    await browser.close().catch(() => {})
  }
}
