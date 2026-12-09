export function normalizePreviewUrl(input: string): string | null {
  const value = input.trim()
  if (!value) return null
  const hasScheme = /^[a-z][a-z\d+.-]*:/i.test(value)
  const hostWithPort = /^[^\s/:?#]+:\d+(?:[/?#]|$)/.test(value)
  try {
    const url = new URL(hasScheme && !hostWithPort ? value : `http://${value}`)
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : null
  } catch {
    return null
  }
}

export function previewUrlKey(projectId: string): string {
  return `orchestos-preview-url:${projectId}`
}

export const previewZoomSteps = [50, 67, 75, 80, 90, 100, 110, 125, 150, 175, 200] as const

export function stepPreviewZoom(zoom: number, direction: -1 | 1): number {
  const index = previewZoomSteps.findIndex((step) => step === zoom)
  return previewZoomSteps[Math.max(0, Math.min(previewZoomSteps.length - 1, index + direction))]
}

export const previewViewports = [
  { name: 'Default' },
  { name: 'Mobile S', width: 320, height: 568 },
  { name: 'Mobile M', width: 375, height: 667 },
  { name: 'Mobile L', width: 425, height: 812 },
  { name: 'Tablet', width: 768, height: 1024 },
  { name: 'Laptop', width: 1024, height: 768 },
  { name: 'Laptop L', width: 1440, height: 900 },
  { name: 'Desktop', width: 1920, height: 1080 },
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
        : 'Default',
    }
  } catch {
    return { zoom: 100, viewport: 'Default' }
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
    return location.href
  } catch {
    return null
  }
}
