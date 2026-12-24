import { expect, test } from 'bun:test'
import { computeDevLayout, readDevWidths, writeDevWidths } from './dev-geometry'

const widths = { nav: 256, browser: 672, inspector: 400 }

test('split clamps the effective widths and restores preferences after growing', () => {
  const cases = [
    [1440, 256, 512, 672],
    [1280, 256, 420, 604],
    [1024, 244, 420, 360],
    [979, 0, 420, 559],
    [780, 0, 420, 360],
    [779, 0, 0, 779],
    [1440, 256, 512, 672],
  ]
  for (const [viewport, nav, thread, right] of cases) {
    const layout = computeDevLayout(viewport, { widths, mode: 'split', navOpen: true })
    expect([layout.nav, layout.thread, layout.right]).toEqual([nav, thread, right])
    expect(layout.mode).toBe(viewport < 780 ? 'compactBrowser' : 'split')
  }
  expect(widths).toEqual({ nav: 256, browser: 672, inspector: 400 })
})

test('first split uses 46% after nav, within both limits', () => {
  const cases = [
    [1440, 545],
    [1280, 471],
    [1024, 360],
    [979, 450],
    [780, 360],
    [779, 779],
    [1440, 545],
    [4000, 1400],
  ]
  for (const [viewport, right] of cases) {
    const layout = computeDevLayout(viewport, { widths: {}, mode: 'split', navOpen: true })
    expect(layout.right).toBe(right)
  }
})

test('manual nav collapse, expanded Browser and return to Split preserve the split setting', () => {
  const collapsed = computeDevLayout(1440, { widths, mode: 'split', navOpen: false })
  expect([collapsed.nav, collapsed.thread, collapsed.right]).toEqual([0, 768, 672])
  const expanded = computeDevLayout(1440, { widths, mode: 'browser', navOpen: false })
  expect(expanded.right + expanded.thread).toBe(1440)
  expect(expanded.rightRange).toBeNull()
  const split = computeDevLayout(1440, { widths, mode: 'split', navOpen: true })
  expect(split.right).toBe(672)
  expect(split.rightRange).toEqual({ min: 360, max: 764 })
})

test('migration reads all three old widths once and writes only the new preference', () => {
  const legacy = [
    'orchestos-aside-left-width-v2',
    'orchestos-dev-browser-width',
    'orchestos-aside-right-width-v2',
  ]
  const values = new Map(legacy.map((key, index) => [key, String(Object.values(widths)[index])]))
  const reads: string[] = []
  const writes: string[] = []
  const storage = {
    getItem(key: string) {
      reads.push(key)
      return values.get(key) ?? null
    },
    setItem(key: string, value: string) {
      writes.push(key)
      values.set(key, value)
    },
  }

  expect(readDevWidths(storage)).toEqual(widths)
  expect(reads).toEqual(['orchestos-dev-widths', ...legacy])
  expect(writes).toEqual(['orchestos-dev-widths'])
  values.set(legacy[0], '300')
  reads.length = 0
  writeDevWidths(storage, { inspector: 320 })
  expect(readDevWidths(storage)).toEqual({ inspector: 320 })
  expect(reads).toEqual(['orchestos-dev-widths'])
  expect(writes).toEqual(['orchestos-dev-widths', 'orchestos-dev-widths'])
  expect(values.get(legacy[0])).toBe('300')
  expect(values.get(legacy[1])).toBe('672')
  expect(values.get(legacy[2])).toBe('400')
})

test('Files keeps its own width and minimum whether or not the Browser was opened first', () => {
  const saved = { nav: 256, browser: 900, inspector: 240 }
  const alone = computeDevLayout(1440, { widths: saved, mode: 'inspector', navOpen: true })
  const afterBrowser = computeDevLayout(1440, {
    widths: saved,
    mode: 'split',
    inspector: true,
    navOpen: true,
  })
  expect(afterBrowser.right).toBe(240)
  expect([afterBrowser.right, afterBrowser.rightRange, afterBrowser.rightKey]).toEqual([
    alone.right,
    alone.rightRange,
    alone.rightKey,
  ])
  const browser = computeDevLayout(1440, { widths: saved, mode: 'split', navOpen: true })
  expect([browser.rightKey, browser.rightRange?.min]).toEqual(['browser', 360])
})
