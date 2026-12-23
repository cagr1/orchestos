import type { Page } from 'playwright'

/**
 * Un loader de entrada tapa la página varios segundos: capturarla antes le muestra al juez solo la animación.
 * Dos formas vistas (Exosat, 12-17): `visibility: hidden` en el contenido (`innerText` lo excluye) y una capa
 * `position: fixed` que cubre la vista. Se espera a texto visible estable y sin esa capa en el centro.
 */
export async function waitForVisibleContent(
  page: Pick<Page, 'evaluate' | 'waitForTimeout'>,
  {
    pollMs = 500,
    maxMs = 15_000,
    signal,
  }: { pollMs?: number; maxMs?: number; signal?: AbortSignal } = {},
): Promise<void> {
  let previous: string | null = null
  for (let waited = 0; waited <= maxMs; waited += pollMs) {
    signal?.throwIfAborted()
    // Una navegación del propio loader destruye el contexto: se vuelve a leer en la siguiente vuelta.
    const state = await page
      .evaluate(() => {
        let covered = false
        for (
          let node = document.elementFromPoint(innerWidth / 2, innerHeight / 2);
          node && node !== document.body;
          node = node.parentElement
        ) {
          const box = node.getBoundingClientRect()
          if (
            getComputedStyle(node).position === 'fixed' &&
            box.width >= innerWidth * 0.9 &&
            box.height >= innerHeight * 0.9
          )
            covered = true
        }
        return { text: document.body?.innerText.trim() ?? '', covered }
      })
      .catch(() => undefined)
    signal?.throwIfAborted()
    if (state !== undefined && typeof (state as { text?: unknown } | null)?.text !== 'string')
      return
    if (state) {
      const { text, covered } = state as { text: string; covered: boolean }
      if (!covered && text.length > 0 && text === previous) return
      previous = covered ? null : text
    }
    await page.waitForTimeout(pollMs)
  }
}

export async function walkPage(page: Page, height: number): Promise<void> {
  await page.waitForLoadState('networkidle', { timeout: 5_000 }).catch(() => {})
  for (let step = 0; step < 60; step++) {
    const end = await page.evaluate(
      () => window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 1,
    )
    if (end) break
    await page.evaluate((distance) => window.scrollBy(0, distance), height * 0.85)
    await page.waitForTimeout(350)
  }
  await page.waitForLoadState('networkidle', { timeout: 5_000 }).catch(() => {})
}
