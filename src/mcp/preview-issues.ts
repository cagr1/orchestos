import type { Page } from 'playwright'

const MAX_ISSUES = 12
const TIMEOUT_MS = 3_000

/** Fallos medibles de una página cargada. Lo dudoso se calla: una falsa alarma cuesta otra vuelta del modelo. */
function measure() {
  const issues = new Set<string>()
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 1
  const context = canvas.getContext('2d', { willReadFrequently: true })
  const colors = new Map<string, number[]>()
  // El lienzo resuelve cualquier formato de color: oklch, color-mix, etc.
  const rgba = (color: string) => {
    const known = colors.get(color)
    if (known) return known
    let value = [0, 0, 0, 0]
    if (context) {
      context.clearRect(0, 0, 1, 1)
      context.fillStyle = color
      context.fillRect(0, 0, 1, 1)
      value = [...context.getImageData(0, 0, 1, 1).data]
    }
    colors.set(color, value)
    return value
  }
  const luminance = (color: number[]) => {
    const [r = 0, g = 0, b = 0] = color.map((channel) => {
      const value = channel / 255
      return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
    })
    return 0.2126 * r + 0.7152 * g + 0.0722 * b
  }
  const name = (element: Element) => {
    const text = (element.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 40)
    const id = element.id ? `#${element.id}` : ''
    const className = element.classList[0] ? `.${element.classList[0]}` : ''
    return `${element.tagName.toLowerCase()}${id || className}${text ? ` "${text}"` : ''}`
  }

  for (const element of document.querySelectorAll('body *')) {
    if (element.closest('[aria-hidden="true"], [inert], svg')) continue
    const style = getComputedStyle(element)
    if (style.visibility !== 'visible') continue

    let opaque = true
    let clipped = false
    let floating = false
    let background: number[] | null = null
    let known = true
    for (let node: Element | null = element; node; node = node.parentElement) {
      const current = getComputedStyle(node)
      if (Number(current.opacity) < 1) opaque = false
      if (
        node !== element &&
        node !== document.body &&
        node !== document.documentElement &&
        current.overflowX !== 'visible'
      )
        clipped = true
      if (background || !known) continue
      const color = rgba(current.backgroundColor)
      if (
        current.backgroundImage !== 'none' ||
        current.filter !== 'none' ||
        current.mixBlendMode !== 'normal' ||
        (color[3] !== 0 && color[3] !== 255)
      )
        known = false
      else if (color[3] === 255) background = floating ? null : color
      // Un elemento posicionado puede estar encima de una imagen que no es su ancestro.
      if (color[3] === 255 && floating) known = false
      if (current.position !== 'static' && current.position !== 'relative') floating = true
    }
    if (!opaque) continue

    if (
      element instanceof HTMLImageElement &&
      element.currentSrc &&
      element.complete &&
      !element.naturalWidth
    )
      issues.add(`Broken image: ${element.getAttribute('src')}`)

    const box = element.getBoundingClientRect()
    if (
      element.matches('a[href], button:not(:disabled)') &&
      element.getAttribute('aria-disabled') !== 'true' &&
      style.pointerEvents === 'none' &&
      ![...element.querySelectorAll('*')].some(
        (child) => getComputedStyle(child).pointerEvents !== 'none',
      ) &&
      box.width &&
      box.height
    )
      issues.add(`Cannot be clicked (pointer-events: none): ${name(element)}`)

    const texts = [...element.childNodes].filter(
      (node) => node.nodeType === Node.TEXT_NODE && node.textContent?.trim(),
    )
    if (!texts.length || box.width <= 1 || box.height <= 1) continue
    const range = document.createRange()
    let left = Number.POSITIVE_INFINITY
    let right = Number.NEGATIVE_INFINITY
    for (const text of texts) {
      range.selectNodeContents(text)
      const rect = range.getBoundingClientRect()
      if (!rect.width) continue
      left = Math.min(left, rect.left)
      right = Math.max(right, rect.right)
    }
    // Un recorte propio (puntos suspensivos) deja el texto dentro de la caja.
    if (style.overflowX !== 'visible') {
      left = Math.max(left, box.left)
      right = Math.min(right, box.right)
    }
    if (right <= left) continue
    if (!clipped && ((right > innerWidth + 1 && left < innerWidth) || (left < -1 && right > 0)))
      issues.add(`Text runs off the screen: ${name(element)}`)

    const color = rgba(style.webkitTextFillColor || style.color)
    const outlined = Number.parseFloat(style.webkitTextStrokeWidth) > 0
    if (background && known && color[3] === 255 && !outlined && style.textShadow === 'none') {
      const [light = 0, dark = 0] = [luminance(color), luminance(background)].sort((a, b) => b - a)
      const ratio = (light + 0.05) / (dark + 0.05)
      if (ratio < 3) issues.add(`Hard to read (contrast ${ratio.toFixed(1)}:1): ${name(element)}`)
    }
  }
  const links = [...document.links]
    .filter((link) => link.origin === location.origin && !link.hasAttribute('download'))
    .map((link) => `${link.origin}${link.pathname}${link.search}`)
  return { issues: [...issues], links: [...new Set(links)].slice(0, 30) }
}

/** `staticOrigin`: solo ahí se siguen enlaces; en un servidor de la app, pedir /logout tendría efecto. */
export async function previewIssues(
  page: Page,
  staticOrigin: string | undefined,
  signal: AbortSignal,
): Promise<string[]> {
  const timeout = AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)])
  const expired = Promise.withResolvers<never>()
  const expire = () => expired.reject(new Error('expired'))
  timeout.addEventListener('abort', expire, { once: true })
  try {
    return await Promise.race([
      (async () => {
        await page.evaluate(() => document.fonts.ready.then(() => undefined))
        timeout.throwIfAborted()
        const { issues, links } = await page.evaluate(measure)
        if (staticOrigin && new URL(page.url()).origin === staticOrigin)
          await Promise.all(
            links.map(async (link) => {
              const response = await fetch(link, { method: 'HEAD', signal: timeout })
              if (response.status === 404) issues.push(`Broken link: ${new URL(link).pathname}`)
            }),
          )
        return issues.length > MAX_ISSUES
          ? [...issues.slice(0, MAX_ISSUES), `…and ${issues.length - MAX_ISSUES} more`]
          : issues
      })(),
      expired.promise,
    ])
  } catch {
    signal.throwIfAborted()
    return ['The layout check did not finish: check the images instead']
  } finally {
    timeout.removeEventListener('abort', expire)
  }
}
