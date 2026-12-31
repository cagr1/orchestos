import { localPreviewUrl } from '../../../../../preview/local-url'
import { msg } from '../../i18n'

export function normalizePreviewUrl(input: string): string | null {
  const value = input.trim()
  if (!value) return null
  const hasScheme = /^[a-z][a-z\d+.-]*:/i.test(value)
  const hostWithPort = /^[^\s/:?#]+:\d+(?:[/?#]|$)/.test(value)
  try {
    const explicit = hasScheme && !hostWithPort
    const url = new URL(explicit ? value : `http://${value}`)
    if (!explicit && !localPreviewUrl(url.href)) url.protocol = 'https:'
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : null
  } catch {
    return null
  }
}

export function previewUrlKey(projectId: string): string {
  return `orchestos-preview-url:${projectId}`
}

export function previewPickAllowed(event: MessageEvent, selecting: boolean): boolean {
  return selecting && event.data?.type === 'orchestos:pick'
}

export const previewZoomSteps = [50, 67, 75, 80, 90, 100, 110, 125, 150, 175, 200] as const

export function stepPreviewZoom(zoom: number, direction: -1 | 1): number {
  const index = previewZoomSteps.findIndex((step) => step === zoom)
  return previewZoomSteps[Math.max(0, Math.min(previewZoomSteps.length - 1, index + direction))]
}

export const previewViewports = [
  { name: msg('Default') },
  { name: 'Mobile S', width: 320, height: 568 },
  { name: 'Mobile M', width: 375, height: 667 },
  { name: 'Mobile L', width: 425, height: 812 },
  { name: msg('Tablet'), width: 768, height: 1024 },
  { name: msg('Laptop'), width: 1024, height: 768 },
  { name: 'Laptop L', width: 1440, height: 900 },
  { name: msg('Desktop'), width: 1920, height: 1080 },
] as const

export function previewOptionsKey(projectId: string): string {
  return `orchestos-preview-options:${projectId}`
}

export function readPreviewOptions(projectId: string): { zoom: number; viewport: string } {
  try {
    const saved = JSON.parse(localStorage.getItem(previewOptionsKey(projectId)) ?? '{}')
    return {
      zoom: previewZoomSteps.some((step) => step === saved?.zoom) ? saved.zoom : 100,
      viewport: previewViewports.some((preset) => preset.name === saved?.viewport)
        ? saved.viewport
        : msg('Default'),
    }
  } catch {
    return { zoom: 100, viewport: msg('Default') }
  }
}

export function previewLocation(
  event: MessageEvent,
  proxyUrl: string,
  realUrl: string,
  source: Window | null,
): string | null {
  try {
    const proxy = new URL(proxyUrl)
    if (
      !source ||
      event.source !== source ||
      event.origin !== proxy.origin ||
      event.data?.type !== 'orchestos:location' ||
      typeof event.data.href !== 'string'
    )
      return null
    const location = new URL(event.data.href)
    if (location.origin !== proxy.origin) return null
    const real = new URL(realUrl)
    location.protocol = real.protocol
    location.host = real.host
    location.port = real.port
    return location.href
  } catch {
    return null
  }
}

// A retarget arrives without a user gesture: it may not reach this machine or its network.
function privateHost(url: URL): boolean {
  if (localPreviewUrl(url.href)) return true
  const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase()
  if (host === '0.0.0.0' || host === '::' || host === '::1') return true
  if (/^(fc|fd|fe80:)/.test(host) && host.includes(':')) return true
  const ip = host.split('.').map(Number)
  if (ip.length !== 4 || ip.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return false
  const [a, b] = ip as [number, number, number, number]
  return (
    a === 10 ||
    a === 127 ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 169 && b === 254)
  )
}

export function previewRetarget(
  event: MessageEvent,
  proxyUrl: string,
  currentUrl: string,
  source: Window | null,
): string | null {
  try {
    if (
      !source ||
      event.source !== source ||
      event.origin !== new URL(proxyUrl).origin ||
      event.data?.type !== 'orchestos:retarget' ||
      typeof event.data.href !== 'string'
    )
      return null
    const next = new URL(event.data.href)
    if ((next.protocol !== 'http:' && next.protocol !== 'https:') || privateHost(next)) return null
    return next.href === currentUrl ? null : next.href
  } catch {
    return null
  }
}

/** A link or `window.open` of this page asking for a tab: only its own frame, only http(s). */
export function previewOpenTab(
  event: MessageEvent,
  proxyUrl: string,
  realUrl: string,
  source: Window | null,
): string | null {
  try {
    if (
      !source ||
      event.source !== source ||
      event.origin !== new URL(proxyUrl).origin ||
      event.data?.type !== 'orchestos:open-tab' ||
      typeof event.data.href !== 'string'
    )
      return null
    const next = new URL(event.data.href)
    if (next.protocol !== 'http:' && next.protocol !== 'https:') return null
    const real = new URL(realUrl)
    // A local page's link still carries the proxy's address.
    if (next.origin === event.origin) {
      next.protocol = real.protocol
      next.host = real.host
      next.port = real.port
    }
    // A public site may not open this machine or its network; a local app may.
    return privateHost(next) && !privateHost(real) ? null : next.href
  } catch {
    return null
  }
}
