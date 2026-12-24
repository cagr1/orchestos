import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { extname, join } from 'node:path'
import type { Locator, Page } from 'playwright'
import { check, z } from '../boundary/index.ts'
import { waitForVisibleContent, walkPage } from './page-wait.ts'
import type { WebBrowser } from './web.ts'

const ROLES = [
  'alert',
  'alertdialog',
  'application',
  'article',
  'banner',
  'blockquote',
  'button',
  'caption',
  'cell',
  'checkbox',
  'code',
  'columnheader',
  'combobox',
  'complementary',
  'contentinfo',
  'definition',
  'deletion',
  'dialog',
  'directory',
  'document',
  'emphasis',
  'feed',
  'figure',
  'form',
  'generic',
  'grid',
  'gridcell',
  'group',
  'heading',
  'img',
  'insertion',
  'link',
  'list',
  'listbox',
  'listitem',
  'log',
  'main',
  'marquee',
  'math',
  'meter',
  'menu',
  'menubar',
  'menuitem',
  'menuitemcheckbox',
  'menuitemradio',
  'navigation',
  'none',
  'note',
  'option',
  'paragraph',
  'presentation',
  'progressbar',
  'radio',
  'radiogroup',
  'region',
  'row',
  'rowgroup',
  'rowheader',
  'scrollbar',
  'search',
  'searchbox',
  'separator',
  'slider',
  'spinbutton',
  'status',
  'strong',
  'subscript',
  'superscript',
  'switch',
  'tab',
  'table',
  'tablist',
  'tabpanel',
  'term',
  'textbox',
  'time',
  'timer',
  'toolbar',
  'tooltip',
  'tree',
  'treegrid',
  'treeitem',
] as const

const text = z.string().min(1)
const role = z.enum(ROLES)
const count = z.number().int().positive()
const click = z.literal('click')
const expectation = z.literal('expect')

const stepSchema = z.union([
  z.strictObject({ action: z.literal('goto'), path: text }),
  z.strictObject({ action: click, text }),
  z.strictObject({ action: click, role, name: text }),
  z.strictObject({ action: z.literal('fill'), label: text, value: z.string() }),
  z.strictObject({ action: z.literal('press'), key: text }),
  z.strictObject({ action: expectation, text }),
  z.strictObject({ action: expectation, role, name: text }),
  z.strictObject({ action: expectation, url: text }),
  z.strictObject({ action: expectation, count, text }),
  z.strictObject({ action: expectation, count, role, name: text.optional() }),
])

const scenarioSchema = z.strictObject({
  title: text,
  quote: z.string(),
  width: z.union([z.literal(390), z.literal(1280)]).optional(),
  steps: z.array(stepSchema),
})

const checksSomething = ({ steps }: { steps: Step[] }) =>
  steps.some((step) => step.action === 'expect')

export const scenarioListSchema = z.array(scenarioSchema.refine(checksSomething))

export type Step = z.infer<typeof stepSchema>
export type Scenario = z.infer<typeof scenarioSchema>
type Expect = Extract<Step, { action: 'expect' }>
type Action = Extract<Step, { action: 'click' | 'fill' | 'press' }>

export interface ScenarioResult {
  title: string
  status: 'pass' | 'fail' | 'unverified'
  /** Desde 1. */
  step?: number
  detail: string
  shot?: string
}

/** Lo que la corrida guarda de un escenario; `shot` es un nombre de archivo. */
export const scenarioOutcomeSchema = z.object({
  /** Solo los que nacen de una queja; los del Revisor viven con su tarea. */
  escapeId: text.optional(),
  title: text,
  status: z.enum(['pass', 'fail', 'unverified']),
  step: count.optional(),
  detail: z.string(),
  shot: text.optional(),
})
export type ScenarioOutcome = z.infer<typeof scenarioOutcomeSchema>

export interface DroppedScenario {
  title: string
  reason: string
}

const MAX_SCENARIOS = 4
const MAX_STEPS = 8
const MIN_QUOTE = 8

export const isScenarioShot = (name: string) => /^scenario-\d{1,2}-\d\.png$/.test(name)

const normalize = (value: string) => value.normalize('NFC').replace(/\s+/g, ' ').trim()

function isLocalRoute(path: string): boolean {
  // El parser de URL descarta tabs y saltos de línea: `/\t/host` acabaría siendo `//host`.
  if (!path.startsWith('/') || path.startsWith('//') || /[\\\u0000-\u001f]/.test(path)) return false
  return new URL(path, 'http://local.invalid').origin === 'http://local.invalid'
}

function dropReason(scenario: Scenario, request: string, files: string): string | null {
  if (scenario.steps.length > MAX_STEPS) return `more than ${MAX_STEPS} steps`
  if (!checksSomething(scenario)) return 'no expect step'
  const quote = normalize(scenario.quote)
  if (quote.length < MIN_QUOTE) return `quote shorter than ${MIN_QUOTE} characters`
  if (!normalize(request).includes(quote)) return 'quote is not in the request'
  for (const step of scenario.steps) {
    if (step.action !== 'goto') continue
    if (!isLocalRoute(step.path)) return `goto is not a local route: ${step.path}`
    if (step.path !== '/' && !request.includes(step.path) && !files.includes(step.path))
      return `goto route is not in the request: ${step.path}`
  }
  return null
}

export function parseScenarios(
  raw: unknown,
  request: string,
  /** Rutas que la tarea escribe: valen para `goto`, no como cita. */
  files = '',
): { scenarios: Scenario[]; dropped: DroppedScenario[] } {
  const scenarios: Scenario[] = []
  const dropped: DroppedScenario[] = []
  if (!Array.isArray(raw))
    return { scenarios, dropped: [{ title: '', reason: 'not a list of scenarios' }] }
  for (const [index, entry] of raw.entries()) {
    const named = check(z.object({ title: text }), entry)
    const title = named.ok ? named.data.title : `#${index + 1}`
    if (index >= MAX_SCENARIOS) {
      dropped.push({ title, reason: `over the limit of ${MAX_SCENARIOS} scenarios` })
      continue
    }
    const parsed = check(scenarioSchema, entry)
    if (!parsed.ok) {
      dropped.push({ title, reason: `invalid shape: ${parsed.error}` })
      continue
    }
    const reason = dropReason(parsed.data, request, files)
    if (reason) dropped.push({ title, reason })
    else scenarios.push(parsed.data)
  }
  return { scenarios, dropped }
}

export interface RunScenariosOptions {
  outDir: string
  pages?: string[]
  remainingMs?(): number
  /** Espera por elemento o por `expect`. */
  findMs?: number
  scenarioMs?: number
  totalMs?: number
}

const POLL_MS = 100
/** Lo que se le da a un clic para abrir pestaña o empezar a navegar. */
const SETTLE_MS = 300
const CLOSE_MS = 2_000
const CLICK_ROLES = ['link', 'button', 'tab', 'menuitem'] as const

class Unverified extends Error {}

const firstLine = (error: unknown) =>
  (error instanceof Error ? error.message : String(error)).split('\n')[0] ?? ''

async function within<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      work,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Unverified('out of time')), ms)
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
}

function describe(step: Expect): string {
  if ('url' in step) return `Address "${step.url}"`
  const what =
    'text' in step ? `"${step.text}"` : `${step.role}${step.name ? ` "${step.name}"` : ''}`
  return 'count' in step ? `${step.count} × ${what}` : what
}

/** Lo que se hizo justo antes de un `expect`: sin eso, "no aparece" no dice qué falló. */
function describeCause(steps: Step[], index: number): string {
  const step = steps.slice(0, index).findLast(({ action }) => action !== 'expect')
  if (!step || step.action === 'expect') return ''
  if (step.action === 'goto') return `Open ${step.path} → `
  if (step.action === 'press') return `Press ${step.key} → `
  if (step.action === 'fill') return `Fill "${step.label}" → `
  return `Click "${'text' in step ? step.text : step.name}" → `
}

const route = (page: Page) => {
  const url = new URL(page.url())
  return `${url.pathname}${url.search}`
}

async function isMet(page: Page, step: Expect): Promise<boolean> {
  if ('url' in step) {
    const url = new URL(page.url())
    const actual = `${url.pathname}${url.search}${url.hash}`
    let decoded = actual
    try {
      decoded = decodeURI(actual)
    } catch {}
    const wanted = step.url.toLowerCase()
    return [actual, decoded].some((value) => value.toLowerCase().includes(wanted))
  }
  const found =
    'role' in step
      ? page.getByRole(step.role, step.name === undefined ? {} : { name: step.name })
      : page.getByText(step.text)
  return (await found.filter({ visible: true }).count()) >= ('count' in step ? step.count : 1)
}

/** El último `expect` de cada grupo se apunta a la última acción que lo precede. */
function actionGroups(steps: Step[]): Map<number, Expect[]> {
  const groups = new Map<number, Expect[]>()
  let last: number | undefined
  for (const [index, step] of steps.entries()) {
    if (step.action === 'goto') last = undefined
    else if (step.action !== 'expect') last = index
    else if (last !== undefined) groups.set(last, [...(groups.get(last) ?? []), step])
  }
  return groups
}

interface Run {
  base: string
  browser: WebBrowser
  scenario: Scenario
  number: number
  outDir: string
  start: string
  findMs: number
  endsAt: number
  signal: AbortSignal
  at(step: number): void
}

async function playScenario(run: Run, keep: (page: Page) => void): Promise<ScenarioResult> {
  const { scenario, signal, findMs } = run
  const { title, steps } = scenario
  const width = scenario.width ?? 1280
  const height = width === 390 ? 844 : 800
  const origin = new URL(run.base).origin
  const left = () => Math.max(1, Math.ceil(run.endsAt - performance.now()))
  const first = await run.browser.newPage({ width, height })
  keep(first)
  signal.throwIfAborted()
  const tabs = [first]
  const current = () => tabs.filter((tab) => !tab.isClosed()).at(-1) ?? first
  let blocked = 0
  let blockedBefore = 0
  let needsServer = false
  const context = first.context()
  context.on('page', (tab) => tabs.push(tab))
  await context.route('**/*', async (intercepted) => {
    const request = intercepted.request()
    const safe = ['GET', 'HEAD', 'OPTIONS'].includes(request.method())
    const url = new URL(request.url())
    if (url.origin === origin) {
      // El sitio se sirve como archivos: un envío o un dato de `/api` no responde aquí, y no es culpa de la página.
      const data = ['fetch', 'xhr'].includes(request.resourceType()) && !extname(url.pathname)
      if (request.resourceType() !== 'ping' && (!safe || data)) needsServer = true
    }
    if (safe || url.origin === origin) return intercepted.continue().catch(() => {})
    if (request.resourceType() !== 'ping') blocked++
    return intercepted.abort('aborted').catch(() => {})
  })

  let settledTab = first
  let settledRoute = ''
  const moved = () => current() !== settledTab || route(current()) !== settledRoute
  const settle = async () => {
    await current()
      .waitForLoadState('load', { timeout: Math.min(30_000, left()) })
      .catch(() => {})
    await waitForVisibleContent(current(), { signal, maxMs: Math.min(15_000, left()) })
    settledTab = current()
    settledRoute = route(settledTab)
  }

  const open = async (path: string) => {
    const response = await current().goto(new URL(path, run.base).href, {
      waitUntil: 'load',
      timeout: Math.min(30_000, left()),
    })
    if (response && response.status() >= 400)
      throw new Unverified(`HTTP ${response.status()} at ${path}`)
    await settle()
  }

  /** Repite `probe` hasta que dé algo o venza el plazo. Un error a mitad de una navegación se reintenta. */
  const poll = async <T>(probe: () => Promise<T | undefined>, ms: number) => {
    const until = performance.now() + Math.min(ms, left())
    for (;;) {
      signal.throwIfAborted()
      try {
        const found = await probe()
        if (found !== undefined) return found
        if (performance.now() >= until) return undefined
      } catch (error) {
        if (performance.now() >= until) throw error
      }
      await current().waitForTimeout(POLL_MS)
    }
  }

  const find = async (candidates: (page: Page) => Locator[], what: string) => {
    const found = await poll(async () => {
      for (const candidate of candidates(current())) {
        const visible = candidate.filter({ visible: true })
        if ((await visible.count()) > 0) return visible.first()
      }
      return undefined
    }, findMs)
    if (!found) throw new Unverified(`element not found: ${what}`)
    return found
  }

  const exactFirst = (locate: (exact: boolean) => Locator) => [locate(true), locate(false)]

  const act = async (step: Action) => {
    const timeout = () => Math.min(findMs, left())
    if (step.action === 'press') return current().keyboard.press(step.key)
    if (step.action === 'fill') {
      const field = await find(
        (page) => exactFirst((exact) => page.getByLabel(step.label, { exact })),
        step.label,
      )
      return field.fill(step.value, { timeout: timeout() })
    }
    const target = await find(
      (page) =>
        'role' in step
          ? exactFirst((exact) => page.getByRole(step.role, { name: step.name, exact }))
          : [
              ...[true, false].map((exact) =>
                CLICK_ROLES.map((role) => page.getByRole(role, { name: step.text, exact })).reduce(
                  (all, next) => all.or(next),
                ),
              ),
              ...exactFirst((exact) => page.getByText(step.text, { exact })),
            ],
      'role' in step ? `${step.role} "${step.name}"` : `"${step.text}"`,
    )
    await target.click({ timeout: timeout() })
  }

  const walk = async () => {
    await current().evaluate(() => window.scrollTo(0, 0))
    await walkPage(current(), height)
  }

  const allMet = async (expects: Expect[]) => {
    for (const step of expects) if (!(await isMet(current(), step))) return false
    return true
  }

  const alreadyTrue = async (expects: Expect[]) => {
    if (await allMet(expects)) return true
    // Lo que aparece al bajar ya estaba ahí antes de la acción.
    const top = await current().evaluate(() => window.scrollY)
    await walk()
    const met = await allMet(expects)
    await current().evaluate((y) => window.scrollTo(0, y), top)
    return met
  }

  const groups = actionGroups(steps)
  let empty: number | undefined

  if (steps[0]?.action !== 'goto') {
    run.at(1)
    await open(run.start)
  }
  for (const [index, step] of steps.entries()) {
    run.at(index + 1)
    signal.throwIfAborted()
    if (step.action === 'goto') {
      blockedBefore = blocked
      await open(step.path)
    } else if (step.action !== 'expect') {
      const expects = groups.get(index)
      if (expects && (await alreadyTrue(expects))) empty ??= index + 1
      blockedBefore = blocked
      await act(step)
      await current().waitForTimeout(SETTLE_MS)
      if (moved()) await settle()
    } else {
      const met = async () => ((await isMet(current(), step)) ? true : undefined)
      if (await poll(met, findMs)) continue
      // Una transición animada navega cuando ya pasó la espera del clic.
      if (moved()) {
        await settle()
        if (await poll(met, findMs)) continue
      }
      const screenshot = await current().screenshot()
      await walk()
      if (await poll(met, Math.min(1_000, findMs))) continue
      if (blocked > blockedBefore)
        return { title, status: 'unverified', step: index + 1, detail: 'external request blocked' }
      if (needsServer)
        return { title, status: 'unverified', step: index + 1, detail: 'needs a server' }
      const result: ScenarioResult = {
        title,
        status: 'fail',
        step: index + 1,
        detail: `${describeCause(steps, index)}${describe(step)} not found`,
      }
      signal.throwIfAborted()
      try {
        mkdirSync(run.outDir, { recursive: true })
        const shot = join(run.outDir, `scenario-${run.number}-${index + 1}.png`)
        writeFileSync(shot, screenshot)
        result.shot = shot
      } catch {}
      return result
    }
  }
  return empty === undefined
    ? { title, status: 'pass', detail: 'ok' }
    : { title, status: 'unverified', step: empty, detail: `already true before step ${empty}` }
}

/** Un `browser.newPage` por escenario, en serie. Nunca lanza. */
export async function runScenarios(
  base: string,
  browser: WebBrowser,
  scenarios: Scenario[],
  {
    outDir,
    pages,
    remainingMs = () => Infinity,
    findMs = 5_000,
    scenarioMs = 60_000,
    totalMs = 120_000,
  }: RunScenariosOptions,
): Promise<ScenarioResult[]> {
  try {
    for (const name of readdirSync(outDir))
      if (isScenarioShot(name)) rmSync(join(outDir, name), { force: true })
  } catch {}
  const totalEndsAt = performance.now() + totalMs
  const left = () => Math.floor(Math.min(totalEndsAt - performance.now(), remainingMs()))
  const results: ScenarioResult[] = []
  for (const [index, scenario] of scenarios.entries()) {
    const { title } = scenario
    const budget = Math.min(scenarioMs, left())
    if (budget <= 0) {
      results.push({ title, status: 'unverified', detail: 'out of time' })
      continue
    }
    const controller = new AbortController()
    let page: Page | undefined
    let step: number | undefined
    const close = async (opened: Page) => {
      const closing = opened.context().close()
      await within(closing, Math.max(1, Math.min(CLOSE_MS, left())))
    }
    const work = playScenario(
      {
        base,
        browser,
        scenario,
        number: index + 1,
        outDir,
        start: (pages?.length === 1 ? pages[0] : undefined) ?? '/',
        findMs,
        endsAt: performance.now() + budget,
        signal: controller.signal,
        at: (n) => {
          step = n
        },
      },
      (opened) => {
        page = opened
        // Una página que llega vencido el plazo se cierra igual.
        if (controller.signal.aborted) void close(opened).catch(() => {})
      },
    )
    try {
      results.push(await within(work, budget))
    } catch (error) {
      results.push({ title, status: 'unverified', step, detail: firstLine(error) })
    } finally {
      controller.abort()
      try {
        if (page) await close(page)
      } catch {}
    }
  }
  return results
}
