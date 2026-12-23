/** Marks an inner scroller's offset in the snapshot: HTML has no attribute for it. */
export const SCROLL_ATTRIBUTE = 'data-orchestos-scroll'

export interface PageSnapshot {
  html: string
  width: number
  height: number
  scale: number
  scroll: { x: number; y: number }
}

const cssOf = (sheet: CSSStyleSheet) => {
  try {
    return Array.from(sheet.cssRules, (rule) => rule.cssText).join('\n')
  } catch {
    return null
  }
}

function drawn(source: HTMLCanvasElement | HTMLVideoElement | HTMLImageElement): string | null {
  try {
    if (source instanceof HTMLCanvasElement) return source.toDataURL()
    const canvas = document.createElement('canvas')
    canvas.width = source instanceof HTMLVideoElement ? source.videoWidth : source.naturalWidth
    canvas.height = source instanceof HTMLVideoElement ? source.videoHeight : source.naturalHeight
    if (!canvas.width || !canvas.height) return null
    canvas.getContext('2d')?.drawImage(source, 0, 0)
    return canvas.toDataURL()
  } catch {
    // A cross-origin source taints the canvas.
    return null
  }
}

function asImage(el: Element, copy: Element, src: string) {
  const image = document.createElement('img')
  for (const { name, value } of Array.from(copy.attributes))
    if (name !== 'src') image.setAttribute(name, value)
  const { width, height, display } = getComputedStyle(el)
  image.style.width = width
  image.style.height = height
  image.style.display = display
  image.src = src
  copy.replaceWith(image)
}

function keepState(el: Element, copy: Element) {
  if (el.scrollTop || el.scrollLeft)
    copy.setAttribute(SCROLL_ATTRIBUTE, `${el.scrollLeft},${el.scrollTop}`)
  if (el instanceof HTMLInputElement) {
    // A password never leaves the page.
    if (el.type === 'password') copy.setAttribute('value', '•'.repeat(el.value.length))
    else if (el.type !== 'file') copy.setAttribute('value', el.value)
    copy.toggleAttribute('checked', el.checked)
  } else if (el instanceof HTMLTextAreaElement) copy.textContent = el.value
  else if (el instanceof HTMLOptionElement) copy.toggleAttribute('selected', el.selected)
  else if (el instanceof HTMLStyleElement) {
    // Rules inserted by script are not in the element's text.
    const css = el.sheet && cssOf(el.sheet)
    if (css) copy.textContent = css
  } else if (el instanceof HTMLImageElement) {
    copy.removeAttribute('loading')
    if (el.currentSrc) {
      copy.removeAttribute('srcset')
      copy.setAttribute(
        'src',
        el.currentSrc.startsWith('blob:') ? (drawn(el) ?? el.currentSrc) : el.currentSrc,
      )
    }
  } else if (el instanceof HTMLCanvasElement || el instanceof HTMLVideoElement) {
    const src = drawn(el)
    if (src) asImage(el, copy, src)
  }
}

const dropped = 'script,noscript,base,picture > source,meta[http-equiv]'

function copyTree(root: Element | ShadowRoot, copy: Element | DocumentFragment) {
  const originals = root.querySelectorAll('*')
  const copies = copy.querySelectorAll('*')
  originals.forEach((el, index) => {
    const twin = copies[index]
    if (!twin) return
    if (el.shadowRoot) {
      const template = document.createElement('template')
      template.setAttribute('shadowrootmode', 'open')
      for (const child of el.shadowRoot.childNodes) template.content.append(child.cloneNode(true))
      copyTree(el.shadowRoot, template.content)
      twin.prepend(template)
    }
    keepState(el, twin)
  })
  const adopted = root instanceof ShadowRoot ? root : document
  for (const sheet of adopted.adoptedStyleSheets) {
    const css = cssOf(sheet)
    if (!css) continue
    const style = document.createElement('style')
    style.textContent = css
    copy.append(style)
  }
  for (const el of copy.querySelectorAll(dropped)) el.remove()
}

/** Animations restart in the copy: each one is pinned at the value it shows now. */
function pinAnimations(copyOf: (el: Element) => Element | undefined) {
  for (const animation of document.getAnimations()) {
    const effect = animation.effect
    if (!(effect instanceof KeyframeEffect) || !effect.target || effect.pseudoElement) continue
    const twin = copyOf(effect.target)
    if (!(twin instanceof HTMLElement || twin instanceof SVGElement)) continue
    const computed = getComputedStyle(effect.target)
    for (const frame of effect.getKeyframes())
      for (const name of Object.keys(frame)) {
        if (['offset', 'easing', 'composite', 'computedOffset'].includes(name)) continue
        const property = name.startsWith('--')
          ? name
          : name.replace(/[A-Z]/g, (char) => `-${char.toLowerCase()}`)
        twin.style.setProperty(property, computed.getPropertyValue(property), 'important')
      }
    twin.style.setProperty('animation', 'none', 'important')
  }
}

/** The page as the user sees it now, without its scripts: loading it again would lose an open menu or a half-played scene. */
export function snapshotPage(): PageSnapshot {
  const root = document.documentElement
  const copy = root.cloneNode(true) as HTMLElement
  const originals = [root, ...root.querySelectorAll('*')]
  const copies = [copy, ...copy.querySelectorAll('*')]
  const twins = new Map(originals.map((el, index) => [el, copies[index]]))
  pinAnimations((el) => twins.get(el))
  copyTree(root, copy)
  return {
    html: `<!doctype html>${copy.outerHTML}`,
    width: window.innerWidth,
    height: window.innerHeight,
    scale: Math.min(window.devicePixelRatio || 1, 2),
    scroll: { x: window.scrollX, y: window.scrollY },
  }
}
