import { domToPng } from 'modern-screenshot'

export interface PickElement {
  id: string
  tagName: string
  classList: Iterable<string>
  parentElement: PickElement | null
  children: ArrayLike<PickElement>
  innerText?: string
  outerHTML: string
  getBoundingClientRect(): { x: number; y: number; width: number; height: number }
}

// CSSOM's identifier serialization also works in tests without a browser CSS global.
function escapeIdentifier(value: string): string {
  return Array.from(value, (char, index) => {
    const code = char.charCodeAt(0)
    if (code === 0) return '\uFFFD'
    if (
      (code >= 1 && code <= 31) ||
      code === 127 ||
      (index === 0 && code >= 48 && code <= 57) ||
      (index === 1 && code >= 48 && code <= 57 && value[0] === '-')
    )
      return `\\${code.toString(16)} `
    if (index === 0 && char === '-' && value.length === 1) return '\\-'
    return code >= 128 || /[\w-]/.test(char) ? char : `\\${char}`
  }).join('')
}

export function uniqueSelector(el: PickElement, isUnique: (selector: string) => boolean): string {
  const parts: string[] = []
  let current: PickElement | null = el
  while (current && parts.length < 5) {
    if (current.id) {
      parts.unshift(`#${escapeIdentifier(current.id)}`)
      break
    }
    let part = current.tagName.toLowerCase()
    part += Array.from(current.classList)
      .slice(0, 3)
      .map((name) => `.${escapeIdentifier(name)}`)
      .join('')
    const siblings = current.parentElement
      ? Array.from(current.parentElement.children).filter(
          (sibling) => sibling.tagName === current?.tagName,
        )
      : []
    if (siblings.length > 1) part += `:nth-of-type(${siblings.indexOf(current) + 1})`
    parts.unshift(part)
    if (isUnique(parts.join(' > '))) break
    current = current.parentElement
  }
  return parts.join(' > ')
}

const styleProperties = [
  'display',
  'position',
  'width',
  'height',
  'margin',
  'padding',
  'color',
  'background-color',
  'font-family',
  'font-size',
  'font-weight',
  'line-height',
  'border',
  'border-radius',
  'box-shadow',
  'gap',
] as const

export function elementPayload(
  el: PickElement,
  computed: { getPropertyValue(name: string): string },
  href: string,
) {
  const rect = el.getBoundingClientRect()
  const id: string = crypto.randomUUID()
  return {
    id,
    url: href,
    tag: el.tagName.toLowerCase(),
    selector: uniqueSelector(
      el,
      (selector) =>
        typeof document !== 'undefined' && document.querySelectorAll(selector).length === 1,
    ),
    text: (el.innerText ?? '').trim().slice(0, 200),
    html: el.outerHTML.length > 1500 ? `${el.outerHTML.slice(0, 1499)}…` : el.outerHTML,
    styles: Object.fromEntries(
      styleProperties.map((name) => [name, computed.getPropertyValue(name)]),
    ),
    rect: {
      x: Math.round(rect.x),
      y: Math.round(rect.y),
      width: Math.round(rect.width),
      height: Math.round(rect.height),
    },
  }
}

export type ElementPayload = ReturnType<typeof elementPayload>

// A transparent element (text on the page background) would come out as dark text on nothing.
export function backdropColor(
  el: Element | null,
  colorOf: (el: Element) => string = (node) => getComputedStyle(node).backgroundColor,
): string {
  for (let node = el; node; node = node.parentElement) {
    const color = colorOf(node)
    if (color && color !== 'transparent' && !/rgba\(.*,\s*0\)$/.test(color)) return color
  }
  return '#ffffff'
}

export async function captureElement(
  el: PickElement,
  pixelRatio: number,
  capture: (element: PickElement, options: { scale: number }) => Promise<string> = (
    element,
    options,
  ) =>
    domToPng(element as unknown as Element, {
      ...options,
      backgroundColor: backdropColor(element as unknown as Element),
      // The element's own margin would shift the clone inside its cropped canvas.
      style: { margin: '0' },
    }),
) {
  const rect = el.getBoundingClientRect()
  const scale = Math.min(pixelRatio, 2, 1600 / Math.max(rect.width, rect.height, 1))
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      capture(el, { scale }),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('Screenshot timed out')), 4000)
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
}

export async function pickWithScreenshot(
  el: PickElement,
  computed: { getPropertyValue(name: string): string },
  href: string,
  post: (message: unknown) => void,
  capture?: Parameters<typeof captureElement>[2],
  pixelRatio = 1,
  hideHighlight: () => () => void = () => () => {},
) {
  const element = elementPayload(el, computed, href)
  post({ type: 'orchestos:pick', element })
  const restore = hideHighlight()
  try {
    const dataUrl = await captureElement(el, pixelRatio, capture)
    post({ type: 'orchestos:pick-shot', id: element.id, dataUrl })
  } catch {
    // The text selection remains usable when the page cannot be captured.
  } finally {
    restore()
  }
}

export async function captureSelectors(
  requestId: string,
  selectors: string[],
  post: (message: unknown) => void,
  pixelRatio: number,
  query: (selector: string) => PickElement | null = (selector) =>
    document.querySelector(selector) as unknown as PickElement | null,
  capture?: Parameters<typeof captureElement>[2],
) {
  await Promise.all(
    selectors.map(async (selector) => {
      let dataUrl: string | null = null
      try {
        const el = query(selector)
        if (el) dataUrl = await captureElement(el, pixelRatio, capture)
      } catch {
        // Missing, invalid and uncapturable selectors share the same response.
      }
      post({ type: 'orchestos:capture-shot', requestId, selector, dataUrl })
    }),
  )
}

if (typeof window !== 'undefined' && window.parent !== window) {
  let on = false
  let hovered: Element | null = null
  const box = document.createElement('div')
  const label = document.createElement('span')
  let captures = 0
  box.style.cssText =
    'position:fixed;pointer-events:none;border:2px solid #6366f1;z-index:2147483647;display:none;box-sizing:border-box'
  label.style.cssText =
    'position:absolute;left:0;top:0;background:#6366f1;color:white;font:11px sans-serif;padding:2px 4px;white-space:nowrap;pointer-events:none'
  box.append(label)
  const setOn = (value: boolean) => {
    on = value
    hovered = null
    box.style.display = 'none'
    if (on && !box.isConnected) document.documentElement.append(box)
  }
  window.addEventListener('message', (event) => {
    if (event.source !== window.parent) return
    if (
      event.data?.type === 'orchestos:capture' &&
      typeof event.data.requestId === 'string' &&
      Array.isArray(event.data.selectors) &&
      event.data.selectors.every((selector: unknown) => typeof selector === 'string')
    ) {
      captures++
      box.style.visibility = 'hidden'
      void captureSelectors(
        event.data.requestId,
        event.data.selectors,
        (message) => window.parent.postMessage(message, '*'),
        window.devicePixelRatio,
      ).finally(() => {
        if (--captures === 0) box.style.visibility = ''
      })
      return
    }
    if (
      event.source === window.parent &&
      event.data?.type === 'orchestos:picker' &&
      typeof event.data.on === 'boolean'
    ) {
      const { color, ink } = event.data
      if (typeof color === 'string' && CSS.supports('color', color)) {
        box.style.borderColor = color
        label.style.background = color
      }
      if (typeof ink === 'string' && CSS.supports('color', ink)) label.style.color = ink
      setOn(event.data.on)
    }
  })
  window.addEventListener(
    'mousemove',
    (event) => {
      if (!on || !(event.target instanceof Element)) return
      hovered = event.target
      const rect = hovered.getBoundingClientRect()
      Object.assign(box.style, {
        display: 'block',
        left: `${rect.x}px`,
        top: `${rect.y}px`,
        width: `${rect.width}px`,
        height: `${rect.height}px`,
      })
      label.textContent =
        hovered.tagName.toLowerCase() + (hovered.classList[0] ? `.${hovered.classList[0]}` : '')
    },
    true,
  )
  window.addEventListener(
    'click',
    (event) => {
      if (!on || !(event.target instanceof Element)) return
      event.preventDefault()
      event.stopPropagation()
      event.stopImmediatePropagation()
      void pickWithScreenshot(
        event.target as unknown as PickElement,
        getComputedStyle(event.target),
        window.location.href,
        (message) => window.parent.postMessage(message, '*'),
        undefined,
        window.devicePixelRatio,
        () => {
          captures++
          box.style.visibility = 'hidden'
          return () => {
            if (--captures === 0) box.style.visibility = ''
          }
        },
      )
    },
    true,
  )
  window.addEventListener(
    'keydown',
    (event) => {
      if (on && event.key === 'Escape') {
        setOn(false)
        window.parent.postMessage({ type: 'orchestos:picker-off' }, '*')
      }
    },
    true,
  )
}
