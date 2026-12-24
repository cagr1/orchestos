import { domToPng } from 'modern-screenshot'
import { createDrawing } from './draw.ts'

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
      ? new URL(proxyOrigin + url.pathname + url.search + url.hash).href
      : null
  } catch {
    return null
  }
}

export function previewLocationMessage(
  href: string,
  status: unknown,
  title?: string,
  icon?: string,
) {
  return {
    type: 'orchestos:location',
    href,
    ok: typeof status === 'number' && status < 400,
    ...(title && { title }),
    ...(icon && { icon }),
  }
}

/** The address a new tab should show: a link into the proxy is given back as the real site. */
export function openTabMessage(
  href: string,
  upstream: unknown,
  proxyOrigin: string,
  gesture: boolean,
) {
  if (!gesture) return null
  try {
    let url = new URL(href, proxyOrigin)
    if (url.origin === proxyOrigin && typeof upstream === 'string')
      url = new URL(new URL(upstream).origin + url.pathname + url.search + url.hash)
    return url.protocol === 'http:' || url.protocol === 'https:'
      ? { type: 'orchestos:open-tab', href: url.href }
      : null
  } catch {
    return null
  }
}

/** `window.open` with window features is a sign-in popup: it has to stay a real window. */
export function opensAsTab(url: unknown, target: unknown, features: unknown): boolean {
  return (
    !!url &&
    (!target || target === '_blank') &&
    String(features ?? '')
      .split(',')
      .every((feature) => /^\s*(noopener|noreferrer)?(=\w+)?\s*$/.test(feature))
  )
}

export interface LayerShape {
  rect: { x: number; y: number; width: number; height: number }
  position: string
  backgroundImage: string
  text: string
  /** The element is, or contains, an image, video, control or link. */
  hasContent: boolean
}

/** A full-screen overlay with nothing in it (grain, tint, an SVG hit outside its strokes) hides what the user points at. */
export function isEmptyLayer(
  { rect, position, backgroundImage, text, hasContent }: LayerShape,
  view: { width: number; height: number },
): boolean {
  if (position !== 'fixed' && position !== 'absolute') return false
  // An absolute photo is the hero's background; a fixed one is a texture over the whole page.
  if (position === 'absolute' && backgroundImage.includes('url(')) return false
  const covers =
    rect.x <= 0 &&
    rect.y <= 0 &&
    rect.x + rect.width >= view.width &&
    rect.y + rect.height >= view.height
  return covers && !hasContent && !text.trim()
}

/** A page that draws its own cursor keeps it under the pointer: it would be picked every time. */
export function isPageCursor(
  fixedRect: { width: number; height: number } | null,
  ignoresMouse: () => boolean,
  followsPointer: () => boolean,
): boolean {
  return (
    !!fixedRect &&
    fixedRect.width <= 160 &&
    fixedRect.height <= 160 &&
    ignoresMouse() &&
    followsPointer()
  )
}

export type Sighting = { left: number; top: number; x: number; y: number; follows?: boolean }

/** Unknown counts as following; standing still while the pointer travels proves it does not. */
export function sightLayer(before: Sighting | undefined, now: Omit<Sighting, 'follows'>): Sighting {
  if (!before) return now
  if (before.follows || before.left !== now.left || before.top !== now.top)
    return { ...now, follows: true }
  if (Math.hypot(now.x - before.x, now.y - before.y) > 8) return { ...before, follows: false }
  return before
}

export type LayerChoice<T> = { base: T; chosen: T }

/** `stack` goes from the top layer down. A layer chosen with the arrows survives small mouse moves. */
export function chooseLayer<T>(
  stack: readonly T[],
  isEmpty: (el: T) => boolean,
  previous: LayerChoice<T> | null = null,
): LayerChoice<T> | null {
  const base = stack.find((el) => !isEmpty(el)) ?? stack[0]
  if (base === undefined) return null
  return previous?.base === base && stack.includes(previous.chosen)
    ? previous
    : { base, chosen: base }
}

export function stepLayer<T>(
  stack: readonly T[],
  choice: LayerChoice<T>,
  step: 1 | -1,
): LayerChoice<T> {
  const chosen = stack[stack.indexOf(choice.chosen) + step]
  return chosen === undefined ? choice : { ...choice, chosen }
}

if (typeof window !== 'undefined' && window.parent !== window) {
  let resetDrawing = () => {}
  let drawnPath = location.pathname + location.search
  const pageIcon = () => {
    const link = document.querySelector<HTMLLinkElement>('link[rel~="icon"]')
    const href = link?.href || `${location.origin}/favicon.ico`
    return /^https?:/.test(href) || (href.startsWith('data:image/') && href.length <= 8192)
      ? href
      : undefined
  }
  const reportLocation = () => {
    // An anchor keeps the page; another path or query does not.
    const path = location.pathname + location.search
    if (path !== drawnPath) {
      drawnPath = path
      resetDrawing()
    }
    window.parent.postMessage(
      previewLocationMessage(
        location.href,
        (window as { __orchestosStatus?: unknown }).__orchestosStatus,
        document.title,
        pageIcon(),
      ),
      '*',
    )
  }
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
  // A single-page app renames the page after it moved.
  window.addEventListener('load', () => {
    let title = document.title
    new MutationObserver(() => {
      if (document.title === title) return
      title = document.title
      reportLocation()
    }).observe(document.head, { childList: true, subtree: true, characterData: true })
  })
  const openInTab = (href: string) => {
    const message = openTabMessage(
      href,
      (window as { __orchestosUpstream?: unknown }).__orchestosUpstream,
      location.origin,
      !!navigator.userActivation?.isActive,
    )
    if (message) window.parent.postMessage(message, '*')
    return !!message
  }
  const nativeOpen = window.open
  window.open = (...args: Parameters<Window['open']>) => {
    const [url, target, features] = args
    if (opensAsTab(url, target, features) && openInTab(new URL(String(url), document.baseURI).href))
      return null
    return nativeOpen.apply(window, args)
  }
  let on = false
  let layer: LayerChoice<Element> | null = null
  let pointer: { x: number; y: number } | null = null
  // Decorative layers opt out of the mouse; while selecting, every painted element answers.
  const reachAll = document.createElement('style')
  // The unused ids only add specificity, to win over the page's own !important.
  reachAll.textContent = '*:not(#o#o#o){pointer-events:auto!important}'
  const box = document.createElement('div')
  const label = document.createElement('span')
  let captures = 0
  // Like Figma: hover is a blue outline, a picked element keeps a blue tint until it is sent or removed.
  const blue = '#0d99ff'
  box.style.cssText = `position:fixed;pointer-events:none!important;border:1.5px solid ${blue};z-index:2147483647;display:none;box-sizing:border-box`
  label.style.cssText = `position:absolute;left:-1.5px;bottom:100%;margin-bottom:2px;background:${blue};color:white;font:500 11px/16px system-ui,sans-serif;padding:0 5px;border-radius:3px;white-space:nowrap;pointer-events:none!important`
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
    mark.style.cssText = `position:fixed;pointer-events:none!important;border:2px solid ${blue};background:rgba(13,153,255,0.14);z-index:2147483646;box-sizing:border-box`
    place(mark, el)
    document.documentElement.append(mark)
    marks.get(id)?.mark.remove()
    marks.set(id, { el, mark })
  }
  window.addEventListener('scroll', placeMarks, true)
  window.addEventListener('resize', placeMarks)
  const setOn = (value: boolean) => {
    on = value
    layer = null
    pointer = null
    box.style.display = 'none'
    if (on) {
      drawing.stop()
      document.documentElement.append(reachAll, box)
    } else reachAll.remove()
  }
  const ignoresMouse = (el: Element) => {
    reachAll.disabled = true
    try {
      return getComputedStyle(el).pointerEvents === 'none'
    } finally {
      reachAll.disabled = false
    }
  }
  const fixedAncestor = (el: Element) => {
    for (let node: Element | null = el; node; node = node.parentElement)
      if (getComputedStyle(node).position === 'fixed') return node
    return null
  }
  const sightings = new WeakMap<Element, Sighting>()
  const followsPointer = (el: Element) => {
    if (!pointer) return false
    const { left, top } = el.getBoundingClientRect()
    const sighting = sightLayer(sightings.get(el), { left, top, ...pointer })
    sightings.set(el, sighting)
    return sighting.follows !== false
  }
  const isEmpty = (el: Element) => {
    const fixed = fixedAncestor(el)
    if (
      fixed &&
      isPageCursor(
        fixed.getBoundingClientRect(),
        () => ignoresMouse(el),
        () => followsPointer(fixed),
      )
    )
      return true
    const style = getComputedStyle(el)
    const content = 'img,picture,video,canvas,iframe,object,embed,input,textarea,select,button,a'
    return isEmptyLayer(
      {
        rect: el.getBoundingClientRect(),
        position: style.position,
        backgroundImage: style.backgroundImage,
        text: el.textContent ?? '',
        hasContent: el.matches(content) || el.querySelector(content) !== null,
      },
      {
        width: document.documentElement.clientWidth,
        height: document.documentElement.clientHeight,
      },
    )
  }
  const showLayer = (stack: Element[]) => {
    if (!layer) {
      box.style.display = 'none'
      return
    }
    const el = layer.chosen
    box.style.display = 'block'
    const rect = place(box, el)
    // Near the top edge the label goes below the element instead of being cut off.
    const below = rect.y < 20
    // A layer as tall as the page has no room on either side: the label goes inside it.
    const inside = below && rect.y + rect.height > window.innerHeight - 20
    label.style.bottom = below ? 'auto' : '100%'
    label.style.top = inside ? `${Math.max(0, -rect.y)}px` : below ? '100%' : 'auto'
    label.style.left = inside ? `${Math.max(0, -rect.x)}px` : '-1.5px'
    label.style.marginTop = below && !inside ? '2px' : '0'
    const name = el.tagName.toLowerCase() + (el.classList[0] ? `.${el.classList[0]}` : '')
    label.textContent =
      stack.length > 1 ? `${name} ↑↓ ${stack.indexOf(el) + 1}/${stack.length}` : name
  }
  const pointAt = (x: number, y: number) => {
    pointer = { x, y }
    const stack = document.elementsFromPoint(x, y)
    layer = chooseLayer(stack, isEmpty, layer)
    showLayer(stack)
    return layer?.chosen ?? null
  }
  // Its listeners go first: while drawing, the pointer and Esc reach neither the page nor the picker.
  const drawing = createDrawing({
    post: (message) => window.parent.postMessage(message, '*'),
    stackAt: (x, y) => {
      const attached = reachAll.isConnected
      if (!attached) document.documentElement.append(reachAll)
      try {
        return document.elementsFromPoint(x, y)
      } finally {
        if (!attached) reachAll.remove()
      }
    },
    pickLayer: (stack) => chooseLayer(stack, isEmpty)?.base ?? null,
    isEmpty: (el) => isEmpty(el),
    payload: elementPayload,
    onStart: () => setOn(false),
  })
  resetDrawing = drawing.reset
  window.addEventListener('message', (event) => {
    if (event.source !== window.parent) return
    if (drawing.receive(event.data)) return
    if (event.data?.type === 'orchestos:zoom' && validPreviewZoom(event.data.factor)) {
      document.documentElement.style.zoom = String(event.data.factor)
      placeMarks()
      if (layer) place(box, layer.chosen)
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
    if (event.data?.type === 'orchestos:nav' && [-1, 0, 1].includes(event.data.step)) {
      history.go(event.data.step)
      return
    }
    if (event.data?.type === 'orchestos:picker' && typeof event.data.on === 'boolean')
      setOn(event.data.on)
  })
  window.addEventListener(
    'mousemove',
    (event) => {
      if (on) pointAt(event.clientX, event.clientY)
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
      if (!on) return
      event.preventDefault()
      event.stopPropagation()
      event.stopImmediatePropagation()
      // Enter on a focused control also clicks, without coordinates.
      const target =
        event.detail === 0 && event.target instanceof Element
          ? event.target
          : pointAt(event.clientX, event.clientY)
      if (!target) return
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
  // The dashboard never sees keys pressed inside the page.
  window.addEventListener(
    'keydown',
    (event) => {
      const primary = /Mac/.test(navigator.platform) ? event.metaKey : event.ctrlKey
      if (!primary || !event.shiftKey || event.altKey || event.code !== 'KeyS') return
      event.preventDefault()
      event.stopImmediatePropagation()
      if (!event.repeat) window.parent.postMessage({ type: 'orchestos:picker-toggle' }, '*')
    },
    true,
  )
  // In the bubble phase: a page that handles the click itself has already cancelled it.
  window.addEventListener('click', (event) => {
    if (on || event.defaultPrevented || event.button !== 0) return
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    const link = (event.target as Element | null)?.closest?.(
      'a[href][target="_blank"]:not([download])',
    ) as HTMLAnchorElement | null
    if (link && openInTab(link.href)) event.preventDefault()
  })
  window.addEventListener(
    'keydown',
    (event) => {
      if (!on) return
      if (event.key === 'Escape') {
        setOn(false)
        window.parent.postMessage({ type: 'orchestos:picker-off' }, '*')
      } else if ((event.key === 'ArrowUp' || event.key === 'ArrowDown') && pointer) {
        event.preventDefault()
        event.stopImmediatePropagation()
        const stack = document.elementsFromPoint(pointer.x, pointer.y)
        // The page may have scrolled under a still pointer.
        layer = chooseLayer(stack, isEmpty, layer)
        if (layer) layer = stepLayer(stack, layer, event.key === 'ArrowDown' ? 1 : -1)
        showLayer(stack)
      }
    },
    true,
  )
}
