import { afterEach, expect, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from 'playwright'
import { BROWSER_UNAVAILABLE_EXIT } from '../browser/launch.ts'
import { evaluateCriteria, verifyWeb, type WebBrowser, type WebCriterionInput } from './web.ts'

const roots: string[] = []
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})
function root() {
  const dir = mkdtempSync(join(tmpdir(), 'verify-web-criteria-'))
  roots.push(dir)
  return dir
}

// Navegador falso: cada selector/ruta declara cómo responde, por ancho de ventana.
function fakeSite(options: {
  visible?: Record<string, number[]>
  /** Visible solo tras esperar: una animación de entrada la oculta al cargar. */
  late?: string[]
  /** El selector no es CSS válido: Playwright lanza un error que no es de tiempo. */
  invalid?: string[]
  text?: Record<string, string>
  routes?: Record<string, { status: number; body: string }>
}) {
  const opened: Array<{ width: number; url: string }> = []
  const requested: string[] = []
  const waits: number[] = []
  let closed = 0
  const browser: WebBrowser = {
    async newPage(viewport) {
      const page = {
        on() {},
        async goto(target: string) {
          opened.push({ width: viewport.width, url: target })
        },
        async waitForLoadState() {},
        async waitForTimeout() {},
        async evaluate() {
          return true
        },
        async screenshot() {
          return Buffer.from('screenshot')
        },
        locator(selector: string) {
          const found = options.visible?.[selector]?.includes(viewport.width) ?? false
          const first = {
            async isVisible() {
              return found
            },
            async waitFor({ timeout }: { timeout: number }) {
              waits.push(timeout)
              if (options.invalid?.includes(selector))
                throw new Error(`Unexpected token in ${selector}`)
              if (!found && !options.late?.includes(selector))
                throw Object.assign(new Error('timeout'), { name: 'TimeoutError' })
            },
            async textContent() {
              return options.text?.[selector] ?? ''
            },
          }
          return { first: () => first }
        },
        request: {
          async get(target: string) {
            requested.push(target)
            const route = options.routes?.[new URL(target).pathname] ?? { status: 404, body: '' }
            return { status: () => route.status, text: async () => route.body, async dispose() {} }
          },
        },
        async close() {
          closed++
        },
      }
      return page as unknown as Page
    },
    async close() {},
  }
  return { browser, opened, requested, waits, closed: () => closed }
}

const input = (...list: WebCriterionInput['criterion'][]): WebCriterionInput[] =>
  list.map((criterion, i) => ({ index: i + 1, criterion }))

test('dom: ancho pedido, ruta propia y texto; el fallo dice el ancho', async () => {
  const site = fakeSite({
    visible: { '#contacto form': [1280], '#hero': [390, 1280] },
    text: { '#hero': 'Bienvenido' },
  })
  const result = await evaluateCriteria(
    'http://127.0.0.1:9',
    site.browser,
    input(
      { kind: 'dom', text: 'form móvil', selector: '#contacto form', width: 390 },
      { kind: 'dom', text: 'hero', selector: '#hero', path: '/es', contains: 'Bienvenido' },
      { kind: 'dom', text: 'hero texto', selector: '#hero', contains: 'Adiós' },
    ),
  )
  expect(result.failed).toBe(true)
  expect(result.lines).toEqual([
    'CRITERION 2 PASS dom "#hero"',
    'CRITERION 1 FAIL dom "#contacto form": not visible at 390px',
    'CRITERION 3 FAIL dom "#hero": text not found at 1280px: "Adiós"',
  ])
  expect(site.opened).toEqual([
    { width: 390, url: 'http://127.0.0.1:9/' },
    { width: 1280, url: 'http://127.0.0.1:9/es' },
    { width: 1280, url: 'http://127.0.0.1:9/' },
  ])
  expect(site.closed()).toBe(3)
})

test('http: estado por defecto 200, estado pedido y texto', async () => {
  const site = fakeSite({
    routes: {
      '/about': { status: 200, body: 'Sobre nosotros' },
      '/gone': { status: 410, body: '' },
    },
  })
  const result = await evaluateCriteria(
    'http://127.0.0.1:9',
    site.browser,
    input(
      { kind: 'http', text: 'about', path: '/about', contains: 'Sobre' },
      { kind: 'http', text: 'gone', path: 'gone', status: 410 },
      { kind: 'http', text: 'falta', path: '/falta' },
      { kind: 'http', text: 'texto', path: '/about', contains: 'Contacto' },
    ),
  )
  expect(result.lines).toEqual([
    'CRITERION 1 PASS http "/about"',
    'CRITERION 2 PASS http "gone"',
    'CRITERION 3 FAIL http "/falta": status 404, expected 200',
    'CRITERION 4 FAIL http "/about": text not found: "Contacto"',
  ])
  expect(site.requested[1]).toBe('http://127.0.0.1:9/gone')
})

test('dom: espera a que una animación de entrada termine antes de dar el elemento por oculto', async () => {
  const site = fakeSite({ late: ['.faq button[aria-expanded]'] })
  const result = await evaluateCriteria(
    'http://127.0.0.1:9',
    site.browser,
    input({ kind: 'dom', text: 'acordeón', selector: '.faq button[aria-expanded]' }),
  )
  expect(result.lines).toEqual(['CRITERION 1 PASS dom ".faq button[aria-expanded]"'])
})

test('dom: un selector inválido dice su error, no "not visible"', async () => {
  const site = fakeSite({ invalid: ['css=['] })
  const result = await evaluateCriteria(
    'http://127.0.0.1:9',
    site.browser,
    input({ kind: 'dom', text: 'roto', selector: 'css=[' }),
  )
  expect(result.lines).toEqual(['CRITERION 1 FAIL dom "css=[": Unexpected token in css=['])
})

test('dom: la espera total por visibilidad queda acotada aunque fallen muchos criterios', async () => {
  const site = fakeSite({})
  const missing = Array.from({ length: 41 }, (_, i) => ({
    kind: 'dom' as const,
    text: `falta ${i}`,
    selector: `#ausente-${i}`,
  }))
  const originalNow = Date.now
  let now = 0
  // Cada espera consume su plazo entero, como un selector que nunca aparece.
  Date.now = () => now
  try {
    const waits = site.waits
    const push = waits.push.bind(waits)
    waits.push = (...items: number[]) => {
      now += items.reduce((a, b) => a + b, 0)
      return push(...items)
    }
    await evaluateCriteria('http://127.0.0.1:9', site.browser, input(...missing))
  } finally {
    Date.now = originalNow
  }
  expect(site.waits.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(120_000 + 41)
})

test('verifyWeb evalúa los criterios sobre la página servida y falla si uno falla', async () => {
  const dir = root()
  writeFileSync(join(dir, 'index.html'), '<h1>hola</h1>')
  const site = fakeSite({ visible: { h1: [1280] } })
  const result = await verifyWeb({
    root: dir,
    outDir: root(),
    build: false,
    browser: site.browser,
    criteria: input(
      { kind: 'dom', text: 'titulo', selector: 'h1' },
      { kind: 'dom', text: 'pie', selector: 'footer', width: 390 },
    ),
  })
  expect(result.exitCode).toBe(1)
  expect(result.text).toContain('CRITERION 1 PASS dom "h1"')
  expect(result.text).toContain('CRITERION 2 FAIL dom "footer": not visible at 390px')
})

test('proyecto no web con criterios: fallan con motivo; sin criterios sigue omitiendo', async () => {
  const dir = root()
  const criteria = input({ kind: 'dom', text: 'titulo', selector: 'h1' })
  const failed = await verifyWeb({ root: dir, outDir: root(), build: false, criteria })
  expect(failed.exitCode).toBe(1)
  expect(failed.text).toContain('CRITERION 1 FAIL dom "h1": not a web project: cannot check')
  const skipped = await verifyWeb({ root: dir, outDir: root(), build: false })
  expect(skipped.exitCode).toBe(0)
})

test('navegador que no arranca con criterios: error de sistema, no CRITERION FAIL', async () => {
  const dir = root()
  writeFileSync(join(dir, 'index.html'), 'hola')
  const browser: WebBrowser = {
    async newPage() {
      throw new Error('no chromium')
    },
    async close() {},
  }
  const result = await verifyWeb({
    root: dir,
    outDir: root(),
    build: false,
    browser,
    criteria: input({ kind: 'http', text: 'raíz', path: '/' }),
  })
  expect(result.exitCode).toBe(BROWSER_UNAVAILABLE_EXIT)
  expect(result.text).toContain('browser unavailable: no chromium')
  expect(result.text).not.toContain('CRITERION')
})
