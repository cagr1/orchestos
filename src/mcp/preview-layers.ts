import type { Page } from 'playwright'

const MARK = 'data-preview-stretched'

/** Una capa fija a pantalla completa solo cubre la primera pantalla de una captura larga y deja un corte falso. */
export function stretchFixedLayers(page: Page) {
  return page.evaluate((mark) => {
    const height = (document.scrollingElement ?? document.documentElement).scrollHeight
    for (const element of document.querySelectorAll<HTMLElement>('body *')) {
      if (getComputedStyle(element).position !== 'fixed') continue
      const box = element.getBoundingClientRect()
      if (box.width < innerWidth || box.height < innerHeight) continue
      element.setAttribute(mark, element.getAttribute('style') ?? '')
      element.style.setProperty('bottom', 'auto', 'important')
      element.style.setProperty('height', `${height}px`, 'important')
      element.style.setProperty('max-height', 'none', 'important')
    }
  }, MARK)
}

export function restoreFixedLayers(page: Page) {
  return page.evaluate((mark) => {
    for (const element of document.querySelectorAll(`[${mark}]`)) {
      const style = element.getAttribute(mark)
      if (style) element.setAttribute('style', style)
      else element.removeAttribute('style')
      element.removeAttribute(mark)
    }
  }, MARK)
}
