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

export function validPreviewZoom(factor: unknown): factor is number {
  return typeof factor === 'number' && Number.isFinite(factor) && factor >= 0.25 && factor <= 3
}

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

/** Where a click on an absolute link of the proxied upstream should go inside the proxy, if anywhere. */
export function upstreamLinkTarget(
  link: { href: string; target: string } | null,
  upstream: unknown,
  proxyOrigin: string,
  selecting: boolean,
): string | null {
  if (selecting || !link || typeof upstream !== 'string' || link.target === '_blank') return null
  try {
    const url = new URL(link.href)
    return url.origin === upstream
      ? new URL(url.pathname + url.search + url.hash, proxyOrigin).href
      : null
  } catch {
    return null
  }
}

export function previewLocationMessage(href: string, status: unknown) {
  return { type: 'orchestos:location', href, ok: typeof status === 'number' && status < 400 }
}

if (typeof window !== 'undefined' && window.parent !== window) {
  const reportLocation = () =>
    window.parent.postMessage(
      previewLocationMessage(
        location.href,
        (window as { __orchestosStatus?: unknown }).__orchestosStatus,
      ),
      '*',
    )
  for (const method of ['pushState', 'replaceState'] as const) {
    const original = history[method]
    history[method] = function (...args: Parameters<History[typeof method]>) {
      original.apply(this, args)
      reportLocation()
    }
  }
  window.addEventListener('popstate', reportLocation)
  window.addEventListener('hashchange', reportLocation)
  window.addEventListener('load', reportLocation)
  reportLocation()
  let on = false
  let hovered: Element | null = null
  const box = document.createElement('div')
  const label = document.createElement('span')
  let captures = 0
  // Like Figma: hover is a blue outline, a picked element keeps a blue tint until it is sent or removed.
  const blue = '#0d99ff'
  box.style.cssText = `position:fixed;pointer-events:none;border:1.5px solid ${blue};z-index:2147483647;display:none;box-sizing:border-box`
  label.style.cssText = `position:absolute;left:-1.5px;bottom:100%;margin-bottom:2px;background:${blue};color:white;font:500 11px/16px system-ui,sans-serif;padding:0 5px;border-radius:3px;white-space:nowrap;pointer-events:none`
  box.append(label)
  const marks = new Map<string, { el: Element; mark: HTMLDivElement }>()
  const observeMarks = new MutationObserver(() => {
    for (const [id, { el, mark }] of marks) {
      if (el.isConnected) continue
      marks.delete(id)
      mark.remove()
      window.parent.postMessage({ type: 'orchestos:pick-missing', id }, '*')
    }
    if (!marks.size) observeMarks.disconnect()
  })
  const place = (target: HTMLElement, el: Element) => {
    const rect = el.getBoundingClientRect()
    Object.assign(target.style, {
      left: `${rect.x}px`,
      top: `${rect.y}px`,
      width: `${rect.width}px`,
      height: `${rect.height}px`,
    })
    return rect
  }
  const placeMarks = () => {
    for (const { el, mark } of marks.values()) place(mark, el)
  }
  const markPicked = (id: string, el: Element) => {
    if (!marks.size)
      observeMarks.observe(document.documentElement, { childList: true, subtree: true })
    const mark = document.createElement('div')
    mark.style.cssText = `position:fixed;pointer-events:none;border:2px solid ${blue};background:rgba(13,153,255,0.14);z-index:2147483646;box-sizing:border-box`
    place(mark, el)
    document.documentElement.append(mark)
    marks.get(id)?.mark.remove()
    marks.set(id, { el, mark })
  }
  window.addEventListener('scroll', placeMarks, true)
  window.addEventListener('resize', placeMarks)
  const setOn = (value: boolean) => {
    on = value
    hovered = null
    box.style.display = 'none'
    if (on && !box.isConnected) document.documentElement.append(box)
  }
  window.addEventListener('message', (event) => {
    if (event.source !== window.parent) return
    if (event.data?.type === 'orchestos:zoom' && validPreviewZoom(event.data.factor)) {
      document.documentElement.style.zoom = String(event.data.factor)
      placeMarks()
      if (hovered) place(box, hovered)
      return
    }
    if (event.data?.type === 'orchestos:hard-reload') {
      void (async () => {
        await Promise.allSettled([
          (async () => {
            if ('caches' in window)
              await Promise.all((await caches.keys()).map((key) => caches.delete(key)))
          })(),
          (async () => {
            if (navigator.serviceWorker)
              await Promise.all(
                (await navigator.serviceWorker.getRegistrations()).map((worker) =>
                  worker.unregister(),
                ),
              )
          })(),
        ])
        location.reload()
      })()
      return
    }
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
    if (event.data?.type === 'orchestos:picker-selected' && Array.isArray(event.data.ids)) {
      for (const [id, { mark }] of marks)
        if (!event.data.ids.includes(id)) {
          mark.remove()
          marks.delete(id)
        }
      if (!marks.size) observeMarks.disconnect()
      return
    }
    if (event.data?.type === 'orchestos:picker-reveal' && typeof event.data.id === 'string') {
      marks.get(event.data.id)?.el.scrollIntoView({ block: 'nearest', inline: 'nearest' })
      return
    }
    // The page is cross-origin to the dashboard: only it can move through its own history.
    if (event.data?.type === 'orchestos:nav' && (event.data.step === -1 || event.data.step === 1)) {
      history.go(event.data.step)
      return
    }
    if (event.data?.type === 'orchestos:picker' && typeof event.data.on === 'boolean')
      setOn(event.data.on)
  })
  window.addEventListener(
    'mousemove',
    (event) => {
      if (!on || !(event.target instanceof Element)) return
      hovered = event.target
      box.style.display = 'block'
      const rect = place(box, hovered)
      // Near the top edge the label goes below the element instead of being cut off.
      label.style.bottom = rect.y < 20 ? 'auto' : '100%'
      label.style.top = rect.y < 20 ? '100%' : 'auto'
      label.style.marginTop = rect.y < 20 ? '2px' : '0'
      label.textContent =
        hovered.tagName.toLowerCase() + (hovered.classList[0] ? `.${hovered.classList[0]}` : '')
    },
    true,
  )
  window.addEventListener(
    'click',
    (event) => {
      if (!on && event.target instanceof Element) {
        const link = event.target.closest('a[href]') as HTMLAnchorElement | null
        const next = upstreamLinkTarget(
          link,
          (window as { __orchestosUpstream?: unknown }).__orchestosUpstream,
          location.origin,
          on,
        )
        if (next) {
          event.preventDefault()
          location.assign(next)
        }
        return
      }
      if (!on || !(event.target instanceof Element)) return
      event.preventDefault()
      event.stopPropagation()
      event.stopImmediatePropagation()
      const target = event.target
      void pickWithScreenshot(
        target as unknown as PickElement,
        getComputedStyle(target),
        window.location.href,
        (message) => {
          const { type, element } = message as { type?: string; element?: { id: string } }
          if (type === 'orchestos:pick' && element) markPicked(element.id, target)
          window.parent.postMessage(message, '*')
        },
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
