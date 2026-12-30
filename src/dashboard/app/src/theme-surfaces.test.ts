import { describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const css = readFileSync(join(import.meta.dir, 'index.css'), 'utf8')

function tokens(theme: string): Record<string, string> {
  const block = css.match(new RegExp(`\\[data-theme="${theme}"\\] \\{\\s*--app-bg[^}]*\\}`))?.[0]
  if (!block) throw new Error(`missing theme block: ${theme}`)
  return Object.fromEntries(
    [...block.matchAll(/--app-([\w-]+):\s*(#[0-9a-f]{6});/gi)].map((m) => [m[1], m[2]]),
  )
}

function luminance(hex: string): number {
  const [r = 0, g = 0, b = 0] = [1, 3, 5]
    .map((i) => Number.parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

function lightness(hex: string): number {
  const y = luminance(hex)
  return y > 216 / 24389 ? 116 * Math.cbrt(y) - 16 : (y * 24389) / 27
}

function contrast(a: string, b: string): number {
  const [hi = 0, lo = 0] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

describe.each(['orchestos', 'graphite', 'carbon', 'light'])('theme %s', (theme) => {
  const t = tokens(theme)
  const get = (name: string) => {
    const value = t[name]
    if (!value) throw new Error(`${theme}: missing --app-${name}`)
    return value
  }
  const delta = (a: string, b: string) => Math.abs(lightness(get(a)) - lightness(get(b)))

  it('separates neighbouring surfaces', () => {
    expect(delta('bg', 'surface')).toBeGreaterThanOrEqual(3)
    // Blanco es el tope: en claro la tarjeta no puede alejarse más de un panel apto para leer.
    expect(delta('surface', 'card')).toBeGreaterThanOrEqual(theme === 'light' ? 2 : 3)
    expect(delta('card', 'surface-elevated')).toBeGreaterThanOrEqual(3)
    expect(delta('border', 'card')).toBeGreaterThanOrEqual(6)
  })

  it('keeps text readable on cards, elevated surfaces and primary actions', () => {
    for (const surface of ['card', 'surface-elevated']) {
      expect(contrast(get('text'), get(surface))).toBeGreaterThanOrEqual(4.5)
      expect(contrast(get('text-muted'), get(surface))).toBeGreaterThanOrEqual(4.5)
    }
    expect(contrast(get('on-primary'), get('primary'))).toBeGreaterThanOrEqual(4.5)
  })
})
