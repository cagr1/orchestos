import { afterEach, expect, test } from 'bun:test'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from 'playwright'
import { findDeadClicks, isClickShot } from './dead-clicks.ts'
import type { WebBrowser } from './web.ts'

const roots: string[] = []
afterEach(() => {
  for (const dir of roots.splice(0)) rmSync(dir, { recursive: true, force: true })
})
const out = () => {
  const dir = mkdtempSync(join(tmpdir(), 'dead-clicks-'))
  roots.push(dir)
  return dir
}

interface Button {
  label: string
  behavior?: 'change' | 'neighbor' | 'no-event'
  drifted?: boolean
}

function fakeBrowser(buttons: Button[], { rejectPage = false, hang = false } = {}) {
  let opened = 0
  const attempts: number[] = []
  const browser: WebBrowser = {
    async newPage() {
      if (rejectPage) throw new Error('page unavailable')
      opened++
      let neighborClicked = false
      let current = -1
      let signals = 0
      let event = false
      const page = {
        context: () => ({
          on() {},
          route: () => (hang ? new Promise(() => {}) : Promise.resolve()),
          async close() {
            opened--
          },
        }),
        on() {},
        async addInitScript() {},
        async goto() {
          return { status: () => 200 }
        },
        async waitForLoadState() {},
        async waitForTimeout(ms: number) {
          await Bun.sleep(Math.min(ms, 2))
        },
        async evaluate(work: unknown) {
          const source = String(work)
          if (source.includes('document.body?.innerText')) return { text: 'page', covered: false }
          if (source.includes('window.scrollY + window.innerHeight')) return true
          if (source.includes('location.href')) return JSON.stringify([neighborClicked])
          if (source.includes('canvas, iframe, video')) return []
          if (source.includes('querySelectorAll'))
            return buttons.map((button, index) => ({
              index,
              label: button.label,
              identity: button.label,
              siblings: index === 0 && buttons[1] ? [{ index: 1, identity: buttons[1].label }] : [],
            }))
          if (source.includes('__clickWatch') && source.includes('ambient')) return false
          if (source.includes('__clickWatch') && source.includes('signals.length')) return signals
          if (source.includes('__clickWatch') && source.includes('signals = []')) {
            signals = 0
            event = false
            return
          }
          return true
        },
        locator() {
          return {
            nth(index: number) {
              current = index
              return {
                async evaluate(work: unknown) {
                  const source = String(work)
                  if (source.includes('scrollIntoView')) return
                  if (source.includes('aria-label'))
                    return buttons[index]?.drifted ? 'otro' : buttons[index]?.label
                  if (source.includes("matches(':hover')")) return true
                  if (source.includes('clicked.includes')) return event
                  if (source.includes('document.activeElement')) return false
                  if (source.includes('ambient')) return false
                  return true
                },
                async hover() {},
              }
            },
            filter() {
              return this
            },
            async count() {
              return 0
            },
          }
        },
        mouse: {
          async down() {},
          async up() {
            attempts.push(current)
            const button = buttons[current]
            if (button?.behavior !== 'no-event') event = true
            if (
              button?.behavior === 'change' ||
              (button?.behavior === 'neighbor' && neighborClicked)
            )
              signals++
            if (current === 1) neighborClicked = true
          },
        },
        async screenshot() {
          return Buffer.from('shot')
        },
      }
      return page as unknown as Page
    },
    async close() {},
  }
  return { browser, attempts, open: () => opened }
}

const run = (buttons: Button[], options: { totalMs?: number; rejectPage?: boolean } = {}) => {
  const fake = fakeBrowser(buttons, options)
  return findDeadClicks('http://example.test', fake.browser, {
    outDir: out(),
    totalMs: options.totalMs,
    responseMs: 1,
  }).then((report) => ({ report, attempts: fake.attempts }))
}

test('findDeadClicks guarda un botón muerto con su captura', async () => {
  const dir = out()
  const fake = fakeBrowser([{ label: 'No-op' }])
  const report = await findDeadClicks('http://example.test', fake.browser, {
    outDir: dir,
    responseMs: 1,
  })
  expect(report.dead[0]).toMatchObject({
    label: 'No-op',
    page: '/',
    width: 390,
    shot: 'click-1.png',
  })
  expect(existsSync(join(dir, 'click-1.png'))).toBe(true)
})

test('reconoce respuestas del DOM y de un botón vecino', async () => {
  expect((await run([{ label: 'Changes', behavior: 'change' }])).report.dead).toEqual([])
  const neighbor = await run([{ label: 'Target', behavior: 'neighbor' }, { label: 'Filter' }])
  expect(neighbor.report.dead).toEqual([])
  expect(neighbor.attempts).toContain(1)
})

test('un clic que no llega al botón, o un botón que ya es otro, no se marca como muerto', async () => {
  for (const button of [
    { label: 'No event', behavior: 'no-event' as const },
    { label: 'Moved', drifted: true },
  ]) {
    const { report } = await run([button])
    expect(report.dead).toEqual([])
    expect(report.unknown).toBeGreaterThan(0)
  }
})

test('una página que se cuelga al abrir se cierra igual', async () => {
  const fake = fakeBrowser([{ label: 'Button' }], { hang: true })
  await findDeadClicks('http://example.test', fake.browser, { outDir: out(), totalMs: 20 })
  expect(fake.open()).toBe(0)
})

test('totalMs cero y newPage rechazado devuelven un informe vacío', async () => {
  expect((await run([{ label: 'Button' }], { totalMs: 0 })).report.dead).toEqual([])
  const failed = await run([{ label: 'Button' }], { rejectPage: true })
  expect(failed.report.dead).toEqual([])
})

test('isClickShot solo acepta nombres click-N.png', () => {
  expect(isClickShot('click-1.png')).toBe(true)
  expect(isClickShot('390-01.png')).toBe(false)
  expect(isClickShot('scenario-1-2.png')).toBe(false)
})
