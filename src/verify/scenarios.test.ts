import { afterEach, expect, test } from 'bun:test'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from 'playwright'
import {
  parseScenarios,
  runScenarios,
  type Scenario,
  type Step,
  scenarioListSchema,
} from './scenarios.ts'
import { verifyWeb, type WebBrowser } from './web.ts'

const roots: string[] = []
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})
function root() {
  const dir = mkdtempSync(join(tmpdir(), 'verify-scenarios-'))
  roots.push(dir)
  return dir
}

interface Site {
  /** Texto visible (o nombre de rol) y cuántas veces aparece. */
  seen: Record<string, number>
  /** Lo que un clic cambia. */
  onClick?: Record<string, (site: Site, emit: Emit) => void>
  /** Clic tapado: Playwright agota el plazo. */
  covered?: string[]
  broken?: boolean
  status?: number
  hang?: boolean
  url?: string
  /** Aparece solo tras esperar a que la página nueva quede visible. */
  afterSettle?: string
  noShot?: boolean
}
type Emit = (method: string, url: string, type?: string) => Promise<void>

function fakeSite(site: Site) {
  let closed = 0
  const aborted: string[] = []
  const browser: WebBrowser = {
    async newPage() {
      let handler: (route: unknown) => Promise<unknown> = async () => {}
      let url = 'http://127.0.0.1:9/'
      const emit: Emit = async (method, target, type = 'fetch') => {
        await handler({
          request: () => ({ method: () => method, url: () => target, resourceType: () => type }),
          continue: async () => {},
          abort: async () => {
            aborted.push(target)
          },
        })
      }
      const locator = (key: string) => {
        const self = {
          filter: () => self,
          first: () => self,
          or: () => self,
          async count() {
            if (site.broken) throw new Error('Target crashed')
            return site.seen[key] ?? 0
          },
          async click() {
            if (site.covered?.includes(key)) throw new Error('Timeout 10ms exceeded')
            site.onClick?.[key]?.(site, emit)
            url = site.url ?? url
          },
          async fill() {},
        }
        return self
      }
      const page = {
        on() {},
        context: () => ({
          on() {},
          async route(_: string, next: typeof handler) {
            handler = next
          },
          async close() {
            closed++
          },
        }),
        async goto(target: string) {
          url = target
          if (site.hang) await new Promise(() => {})
          return { status: () => site.status ?? 200 }
        },
        url: () => url,
        isClosed: () => false,
        async waitForLoadState() {},
        async waitForTimeout(ms: number) {
          // La navegación llega después de la espera fija que sigue al clic.
          if (site.afterSettle && ms === 100) url = 'http://127.0.0.1:9/late'
          await Bun.sleep(1)
        },
        async evaluate(work: unknown) {
          if (
            site.afterSettle &&
            url.endsWith('/late') &&
            String(work).includes('elementFromPoint')
          )
            site.seen[site.afterSettle] = 1
          return true
        },
        async screenshot() {
          if (site.noShot) throw new Error('Screenshot failed')
          return Buffer.from('shot')
        },
        keyboard: { async press() {} },
        getByText: (text: string) => locator(text),
        getByLabel: (label: string) => locator(label),
        getByRole: (_: string, options: { name?: string } = {}) => locator(options.name ?? _),
      }
      return page as unknown as Page
    },
    async close() {},
  }
  return { browser, aborted, closed: () => closed }
}

const scenario = (...steps: Step[]): Scenario => ({ title: 't', quote: 'the request', steps })
const run = async (site: Site, steps: Step[], outDir = root()) => {
  const fake = fakeSite(site)
  const [result] = await runScenarios('http://127.0.0.1:9', fake.browser, [scenario(...steps)], {
    outDir,
    findMs: 10,
  })
  expect(fake.closed()).toBe(1)
  return { ...result, fake }
}
const see = (text: string): Step => ({ action: 'expect', text })
const click = (text: string): Step => ({ action: 'click', text })

test('parseScenarios: cada motivo de descarte, sin tumbar a los demás', () => {
  const request = 'Add a  menu button\nthat opens /menu with the dishes'
  const good = { title: 'ok', quote: 'menu button that opens', steps: [see('Menu')] }
  const reason = (entry: unknown) => parseScenarios([entry], request).dropped[0]?.reason ?? ''
  expect(parseScenarios([good], request).scenarios).toHaveLength(1)
  expect(reason({ ...good, extra: 1 })).toStartWith('invalid shape')
  expect(reason({ ...good, steps: [{ action: 'click', text: 'a', role: 'button' }] })).toStartWith(
    'invalid shape',
  )
  expect(reason({ ...good, steps: Array(9).fill(see('a')) })).toBe('more than 8 steps')
  expect(reason({ ...good, steps: [click('a')] })).toBe('no expect step')
  expect(reason({ ...good, quote: 'menu' })).toBe('quote shorter than 8 characters')
  expect(reason({ ...good, quote: 'Menu Button' })).toBe('quote is not in the request')
  for (const path of ['//host', '/a\\b', 'https://x.dev/', '/\t/host'])
    expect(reason({ ...good, steps: [{ action: 'goto', path }, see('a')] })).toStartWith(
      'goto is not a local route',
    )
  expect(reason({ ...good, steps: [{ action: 'goto', path: '/carta' }, see('a')] })).toStartWith(
    'goto route is not in the request',
  )
  const paths = ['/', '/menu'].map((path) => ({
    ...good,
    steps: [{ action: 'goto', path }, see('a')],
  }))
  expect(parseScenarios(paths, request).scenarios).toHaveLength(2)
  const five = parseScenarios([null, good, good, good, good], request)
  expect(five.scenarios).toHaveLength(3)
  expect(five.dropped.map((d) => d.title)).toEqual(['#1', 'ok'])
  expect(parseScenarios('x', request).dropped).toHaveLength(1)
})

test('pass: el clic produce lo esperado', async () => {
  const site: Site = {
    seen: { Open: 1 },
    onClick: { Open: (s) => Object.assign(s.seen, { Menu: 1 }) },
  }
  expect(await run(site, [click('Open'), see('Menu')])).toMatchObject({ status: 'pass' })
})

test('fail con captura, y la carpeta se vacía al empezar', async () => {
  const out = root()
  writeFileSync(join(out, 'scenario-4-1.png'), 'x')
  const result = await run({ seen: { Open: 1 } }, [click('Open'), see('Menu')], out)
  expect(result).toMatchObject({
    status: 'fail',
    step: 2,
    detail: 'Click "Open" → "Menu" not found',
  })
  expect(result.shot).toBe(join(out, 'scenario-1-2.png'))
  expect(existsSync(result.shot as string)).toBe(true)
  expect(existsSync(join(out, 'scenario-4-1.png'))).toBe(false)
})

test('count es "al menos"', async () => {
  const at = (count: number) =>
    run({ seen: { Dish: 3 } }, [{ action: 'expect', count, text: 'Dish' }])
  expect((await at(2)).status).toBe('pass')
  expect(await at(4)).toMatchObject({ status: 'fail', detail: '4 × "Dish" not found' })
})

test('unverified: ya se cumplía antes del clic', async () => {
  const result = await run({ seen: { Open: 1, Menu: 1 } }, [click('Open'), see('Menu')])
  expect(result).toMatchObject({
    status: 'unverified',
    step: 1,
    detail: 'already true before step 1',
  })
})

test('unverified: elemento ausente, tapado, estado 404 y error de Playwright', async () => {
  const cases: Array<[Site, Step[], string]> = [
    [{ seen: {} }, [click('Open'), see('Menu')], 'element not found: "Open"'],
    [
      { seen: { Open: 1 }, covered: ['Open'] },
      [click('Open'), see('Menu')],
      'Timeout 10ms exceeded',
    ],
    [{ seen: {}, status: 404 }, [see('Menu')], 'HTTP 404 at /'],
    [{ seen: {}, broken: true }, [see('Menu')], 'Target crashed'],
  ]
  for (const [site, steps, detail] of cases)
    expect(await run(site, steps)).toMatchObject({ status: 'unverified', detail })
})

test('una navegación tardía espera a la página nueva antes de dar el expect por incumplido', async () => {
  const site: Site = { seen: { Open: 1 }, afterSettle: 'Dishes' }
  expect((await run(site, [click('Open'), see('Dishes')])).status).toBe('pass')
})

test('sin captura no hay fail', async () => {
  const result = await run({ seen: { Open: 1 }, noShot: true }, [click('Open'), see('Menu')])
  expect(result).toMatchObject({ status: 'unverified', detail: 'Screenshot failed' })
})

test('la lista del CLI rechaza un escenario que no comprueba nada', () => {
  expect(scenarioListSchema.safeParse([scenario(see('a'))]).success).toBe(true)
  expect(scenarioListSchema.safeParse([scenario(click('a'))]).success).toBe(false)
})

test('petición a otro origen: se aborta y no acusa a la página; el ping no cuenta', async () => {
  const send = (type: string): Site => ({
    seen: { Send: 1 },
    onClick: { Send: (_, emit) => void emit('POST', 'https://api.example.com/x', type) },
  })
  const steps = [click('Send'), see('Thanks')]
  const blocked = await run(send('fetch'), steps)
  expect(blocked).toMatchObject({ status: 'unverified', detail: 'external request blocked' })
  expect(blocked.fake.aborted).toEqual(['https://api.example.com/x'])
  expect((await run(send('ping'), steps)).status).toBe('fail')
})

test('petición a un servidor que aquí no existe: no acusa a la página; un archivo servido sí se comprueba', async () => {
  const send = (method: string, path: string): Site => ({
    seen: { Send: 1 },
    onClick: { Send: (_, emit) => void emit(method, `http://127.0.0.1:9${path}`) },
  })
  const steps = [click('Send'), see('Thanks')]
  for (const [method, path] of [
    ['POST', '/contact.html'],
    ['GET', '/api/menu'],
  ] as const)
    expect(await run(send(method, path), steps)).toMatchObject({
      status: 'unverified',
      detail: 'needs a server',
    })
  expect((await run(send('GET', '/menu.json'), steps)).status).toBe('fail')
})

test('tope de tiempo con página colgada: nada supera el total', async () => {
  const fake = fakeSite({ seen: {}, hang: true })
  const started = performance.now()
  const results = await runScenarios(
    'http://127.0.0.1:9',
    fake.browser,
    [scenario(see('a')), scenario(see('a'))],
    { outDir: root(), totalMs: 50 },
  )
  expect(performance.now() - started).toBeLessThan(1_000)
  expect(results.map((r) => [r.status, r.detail])).toEqual([
    ['unverified', 'out of time'],
    ['unverified', 'out of time'],
  ])
})

test('verifyWeb: un escenario fallido no cambia exitCode ni text', async () => {
  const dir = root()
  writeFileSync(join(dir, 'index.html'), '<h1>hola</h1>')
  const outDir = root()
  const verify = (scenarios?: Scenario[]) => {
    const seen: string[] = []
    const browser = fakeSite({ seen: {} }).browser
    const open = browser.newPage
    browser.newPage = async (viewport) => {
      const page = await open(viewport)
      return Object.assign(page, { request: {}, close: async () => {} })
    }
    return verifyWeb({
      root: dir,
      outDir,
      build: false,
      browser,
      scenarios,
      onScenarios: (results) => seen.push(...results.map((r) => r.status)),
    }).then((result) => ({ exitCode: result.exitCode, text: result.text, seen }))
  }
  const without = await verify()
  const withFail = await verify([scenario({ action: 'expect', url: '/nowhere' })])
  expect(withFail.seen).toEqual(['fail'])
  expect(withFail.exitCode).toBe(without.exitCode)
  expect(withFail.text.replace(/:\d+\//g, '/')).toBe(without.text.replace(/:\d+\//g, '/'))
}, 20_000)

test('verifyWeb sin página: todos unverified con el motivo', async () => {
  const seen: string[] = []
  await verifyWeb({
    root: root(),
    outDir: root(),
    build: false,
    scenarios: [scenario(see('a'))],
    onScenarios: (results) => seen.push(...results.map((r) => `${r.status} ${r.detail}`)),
  })
  expect(seen).toHaveLength(1)
  expect(seen[0]).toStartWith('unverified ')
})
