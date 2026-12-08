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
  return {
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

if (typeof window !== 'undefined' && window.parent !== window) {
  let on = false
  let hovered: Element | null = null
  const box = document.createElement('div')
  const label = document.createElement('span')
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
      window.parent.postMessage(
        {
          type: 'orchestos:pick',
          element: elementPayload(
            event.target as unknown as PickElement,
            getComputedStyle(event.target),
            window.location.href,
          ),
        },
        '*',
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
