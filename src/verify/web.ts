import { existsSync, mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs'
import { extname, join, relative, resolve, sep } from 'node:path'
import type { Page } from 'playwright'
import { parseJson, z } from '../boundary/index.ts'
import { BROWSER_UNAVAILABLE_EXIT, launchBrowser } from '../browser/launch.ts'
import { webText } from '../prompts/run-text.ts'
import { packageManagerFor } from '../run/checks.ts'
import { criterionLine, criterionTarget, withDefaultWebPath } from '../run/criteria.ts'
import { isSafeRelPath, normalizeRelPath, resolveProjectPath } from '../run/path-policy.ts'
import { spawnTree, terminateTree } from '../run/process-tree.ts'
import type { WebCriterion } from '../tasks/schema.ts'
import { type ClickReport, findDeadClicks } from './dead-clicks.ts'
import { waitForVisibleContent, walkPage } from './page-wait.ts'
import { runScenarios, type Scenario, type ScenarioResult } from './scenarios.ts'

export { waitForVisibleContent }

type WebProject =
  | { kind: 'build'; pm: string; command: string[] }
  | { kind: 'static'; dir: string }
  | { kind: 'none' }

const manifestSchema = z.object({
  scripts: z.object({ build: z.unknown().optional() }).optional(),
  dependencies: z.record(z.string(), z.unknown()).optional(),
  devDependencies: z.record(z.string(), z.unknown()).optional(),
})

function manifest(root: string): z.infer<typeof manifestSchema> {
  try {
    const parsed = parseJson(manifestSchema, readFileSync(join(root, 'package.json'), 'utf8'))
    return parsed.ok ? parsed.data : {}
  } catch {
    return {}
  }
}

export const WEB_DEPENDENCIES = [
  'vite',
  'react-scripts',
  'parcel',
  'webpack-dev-server',
  'html-webpack-plugin',
  'next',
  'nuxt',
  'astro',
  'gatsby',
  '@sveltejs/kit',
  '@angular/core',
]

// A build script alone is not a web signal: a library built with tsc has one and no page to open.
function looksLikeWeb(root: string, pkg: z.infer<typeof manifestSchema>): boolean {
  if (['index.html', 'public/index.html', 'src/index.html'].some((p) => existsSync(join(root, p))))
    return true
  if (outputDir(root)) return true
  return Object.keys({ ...pkg.dependencies, ...pkg.devDependencies }).some(
    (name) => WEB_DEPENDENCIES.includes(name) || name.startsWith('@remix-run/'),
  )
}

export function detectWeb(root: string): WebProject {
  const pkg = manifest(root)
  const build = pkg.scripts?.build
  if (typeof build === 'string' && build.trim() && looksLikeWeb(root, pkg)) {
    const pm = packageManagerFor(root)
    return { kind: 'build', pm, command: [pm, 'run', 'build'] }
  }
  // Un Vite recién creado puede no tener script `build`: servir su index.html como estático da JSX crudo.
  if ('vite' in { ...pkg.dependencies, ...pkg.devDependencies })
    return {
      kind: 'build',
      pm: packageManagerFor(root),
      command: [
        join(root, 'node_modules', '.bin', process.platform === 'win32' ? 'vite.cmd' : 'vite'),
        'build',
        // `outputDir()` busca dist/: un `build.outDir` propio del vite.config no se encontraría.
        '--outDir',
        'dist',
      ],
    }
  if (existsSync(join(root, 'index.html'))) return { kind: 'static', dir: root }
  return { kind: 'none' }
}

export function outputDir(root: string): string | null {
  return (
    ['dist', 'build', 'out']
      .map((dir) => join(root, dir))
      .find((dir) => existsSync(join(dir, 'index.html'))) ?? null
  )
}

export function taskWebPages(
  output: string[],
  serves: (path: string) => boolean,
  outputPrefix = '',
): string[] {
  const pages = new Set<string>()
  for (const entry of output) {
    const path = normalizeRelPath(entry)
    const servedPath =
      outputPrefix && path.startsWith(outputPrefix) ? path.slice(outputPrefix.length) : path
    if (isSafeRelPath(servedPath) && /\.html$/i.test(servedPath) && serves(servedPath))
      // Con router, `/index.html` no es la portada sino una ruta que no existe.
      pages.add(
        `/${servedPath
          .replace(/(^|\/)index\.html$/, '$1')
          .split('/')
          .map(encodeURIComponent)
          .join('/')}`,
      )
  }
  return pages.size ? [...pages] : ['/']
}

export function servedTaskWebPages(output: string[], dir: string, root: string): string[] {
  const prefix = relative(root, dir).split(sep).join('/')
  return taskWebPages(
    output,
    (path) => {
      try {
        return statSync(resolveProjectPath(dir, path)).isFile()
      } catch {
        return false
      }
    },
    prefix ? `${prefix}/` : '',
  )
}

export function serveStatic(
  dir: string,
  allowsFile: (path: string) => boolean = () => true,
): { url: string; stop(): void } {
  const root = realpathSync(dir)
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    async fetch(request) {
      const missing = () => new Response('Not found', { status: 404 })
      let path: string
      try {
        const rawPath = request.url.replace(/^https?:\/\/[^/]+/, '').split('?')[0] || '/'
        path = decodeURIComponent(rawPath)
      } catch {
        return missing()
      }
      if (path.includes('\0') || path.split(/[\\/]/).includes('..')) return missing()
      let file = resolve(root, `.${path}`)
      const inside = (candidate: string) => {
        const rel = relative(root, candidate)
        return rel !== '..' && !rel.startsWith(`..${sep}`) && !rel.startsWith(sep)
      }
      if (!inside(file) || !allowsFile(relative(root, file))) return missing()
      try {
        if (!existsSync(file)) {
          // Chrome la pide sola: que falte no es un fallo de la web.
          if (path === '/favicon.ico') return new Response(null, { status: 204 })
          if (extname(path)) return missing()
          file = join(root, 'index.html')
        } else if (statSync(file).isDirectory()) file = join(file, 'index.html')
        const resolved = realpathSync(file)
        if (
          !inside(resolved) ||
          !allowsFile(relative(root, resolved)) ||
          !statSync(resolved).isFile()
        )
          return missing()
        return new Response(Bun.file(file))
      } catch {
        return missing()
      }
    },
  })
  return {
    url: `http://127.0.0.1:${server.port}`,
    stop: () => {
      server.stop(true)
    },
  }
}

export interface WebBrowser {
  newPage(viewport: { width: number; height: number }): Promise<Page>
  close(): Promise<void>
}

export interface WebFindings {
  source: string
  errors: string[]
  viewports: Array<{ width: number; images: number; links: number; screens: number }>
  shots: string[]
}

class BrowserUnavailable extends Error {}

class InspectionTimeout extends BrowserUnavailable {
  constructor(
    ms: number,
    readonly location: string,
  ) {
    super(`no response in ${Math.round(ms / 1000)} s: ${location}`)
  }
}

type InspectionStep = <T>(name: string, work: () => Promise<T>) => Promise<T>

interface InspectionPolicy {
  timeoutMs?: number
  remainingMs?(): number
  replaceBrowser?(timeout: InspectionTimeout): Promise<WebBrowser>
  recovered?(location: string): void
}

/** Un cuelgue posterior no borra lo que una inspección completa ya encontró roto. */
function keepErrors(found: string[], error: unknown): unknown {
  return error instanceof BrowserUnavailable && found.length
    ? new Error([...found, error.message].join('\n'))
    : error
}

/** Shots per width across all pages. */
const MAX_SHOTS = 12
const PARALLEL_INSPECTIONS = 4
const IMAGES_MAX_MS = 10_000

export async function inspect(
  url: string,
  outDir: string,
  browser: WebBrowser,
  pages?: string[],
  policy: InspectionPolicy = {},
): Promise<WebFindings> {
  mkdirSync(outDir, { recursive: true })
  const findings: WebFindings = { source: url, errors: [], viewports: [], shots: [] }
  const routes = pages?.length ? [...new Set(pages)] : [null]
  const prefixes = new Set<string>()
  const shotCounts = new Map<number, number>()
  // The later pages keep at least one shot each.
  const shotLimit = (index: number, width: number) => {
    const available = MAX_SHOTS - (shotCounts.get(width) ?? 0)
    return Math.min(available, Math.max(1, available - (routes.length - index - 1)))
  }
  const jobs = routes.flatMap((route, index) => {
    const target = new URL(route ?? url, url)
    if (target.origin !== new URL(url).origin) throw new Error(`Invalid page route: ${route}`)
    const label = route === null || route === '/' ? '' : route
    const slug = label
      ? label
          .replace(/\.html$/i, '')
          .replace(/[^\w-]+/g, '-')
          .replace(/^-+|-+$/g, '')
          .slice(0, 40) || 'page'
      : ''
    let prefix = slug ? `${slug}-` : ''
    while (prefixes.has(prefix)) prefix = `${index + 1}-${prefix}`
    prefixes.add(prefix)
    return [
      { width: 390, height: 844 },
      { width: 1280, height: 800 },
    ].map((viewport) => ({
      index,
      prefix,
      viewport,
      run: (on: WebBrowser) =>
        inspectViewport(
          route === null ? url : target.href,
          on,
          viewport,
          label,
          shotLimit(index, viewport.width),
          policy,
        ),
    }))
  })
  for (let start = 0; start < jobs.length; start += PARALLEL_INSPECTIONS) {
    const batch = jobs.slice(start, start + PARALLEL_INSPECTIONS)
    const shared = browser
    const running = batch.map((job) => job.run(shared))
    const settled = Promise.allSettled(running)
    for (const [position, { index, prefix, viewport, run }] of batch.entries()) {
      let result: Awaited<ReturnType<typeof run>>
      try {
        result = await (running[position] as (typeof running)[number])
      } catch (error) {
        const hung = error instanceof InspectionTimeout
        // Once the shared browser was replaced, whatever else it broke deserves the same second try.
        if (!policy.replaceBrowser || (!hung && browser === shared))
          throw keepErrors(findings.errors, error)
        try {
          if (browser === shared) {
            // Closing it earlier would spoil the inspections that are still healthy.
            await settled
            browser = await policy.replaceBrowser(error as InspectionTimeout)
          }
          result = await run(browser)
        } catch (again) {
          throw keepErrors(findings.errors, again)
        }
        if (hung) policy.recovered?.(error.location)
      }
      const { width } = viewport
      // Pages of one batch start with the same count; the exact share is settled here, in page order.
      const screenshots = result.screenshots.slice(0, shotLimit(index, width))
      findings.errors.push(...result.errors)
      if (result.measured)
        findings.viewports.push({ ...result.measured, screens: screenshots.length })
      for (const [shot, screenshot] of screenshots.entries()) {
        const path = join(outDir, `${prefix}${width}-${String(shot + 1).padStart(2, '0')}.png`)
        writeFileSync(path, screenshot)
        findings.shots.push(path)
      }
      shotCounts.set(width, (shotCounts.get(width) ?? 0) + screenshots.length)
    }
  }
  return findings
}

async function inspectViewport(
  url: string,
  browser: WebBrowser,
  viewport: { width: number; height: number },
  label: string,
  limit: number,
  { timeoutMs = 60_000, remainingMs = () => Infinity }: InspectionPolicy,
) {
  const origin = new URL(url).origin
  const local = (value: string) => new URL(value, url).origin === origin
  const display = (value: string) => {
    const parsed = new URL(value, url)
    return parsed.origin === origin ? `${parsed.pathname}${parsed.search}` : parsed.href
  }
  const { width, height } = viewport
  const budget = Math.min(timeoutMs, remainingMs())
  const endsAt = performance.now() + budget
  const controller = new AbortController()
  const step: InspectionStep = (name, work) => {
    const timeout = () => {
      const error = new InspectionTimeout(budget, `${width}px / stuck at ${name}`)
      controller.abort(error)
      return error
    }
    const remaining = Math.ceil(endsAt - performance.now())
    if (remaining <= 0) throw timeout()
    return within(work(), remaining, timeout)
  }
  const errors: string[] = []
  // Playwright can still return a screenshot after the deadline. Only publish completed attempts.
  const screenshots: Buffer[] = []
  let measurement: WebFindings['viewports'][number] | undefined
  let page: Page
  try {
    page = await step('newPage', () => browser.newPage(viewport))
  } catch (error) {
    if (error instanceof InspectionTimeout) throw error
    throw new BrowserUnavailable(error instanceof Error ? error.message : String(error))
  }
  const record = (error: string) => errors.push(label ? `${label}: ${error}` : error)
  const recordFailure = (error: unknown) => {
    if (error instanceof InspectionTimeout) throw error
    record(
      `${width}px inspection failed: ${error instanceof Error ? error.message : String(error)}`,
    )
  }
  try {
    page.on('console', (message) => {
      if (message.type() !== 'error') return
      // Chrome no dice qué recurso falló: sin la dirección, el agente no sabe qué arreglar.
      const source = message.text().startsWith('Failed to load resource')
        ? message.location().url
        : ''
      record(`${width}px console: ${message.text()}${source ? `: ${display(source)}` : ''}`)
    })
    page.on('pageerror', (error) => record(`${width}px console: ${error.message}`))
    page.on('response', (response) => {
      if (response.status() >= 400 && local(response.url()))
        record(`${width}px HTTP ${response.status()}: ${display(response.url())}`)
    })
    page.on('requestfailed', (request) => {
      const error = request.failure()?.errorText ?? ''
      if (local(request.url()) && !error.includes('net::ERR_ABORTED'))
        record(`${width}px request failed: ${display(request.url())} ${error}`)
    })
    await step('goto', () => page.goto(url, { waitUntil: 'load', timeout: 30_000 }))
    const idle = () =>
      step('idle', () => page.waitForLoadState('networkidle', { timeout: 5_000 }).catch(() => {}))
    await idle()
    await step('idle', () => waitForVisibleContent(page, { signal: controller.signal }))
    // The 12-shot cap limits files, not the walk: lazy images below it must still enter the viewport.
    for (let index = 1; index <= 60; index++) {
      if (screenshots.length < limit)
        screenshots.push(
          await step(`screenshot ${screenshots.length + 1}`, () => page.screenshot()),
        )
      const end = await step(`scroll ${index}`, () =>
        page.evaluate(
          () => window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 1,
        ),
      )
      if (end) break
      await step(`scroll ${index}`, () =>
        page.evaluate((distance) => window.scrollBy(0, distance), height * 0.85),
      )
      await step(`scroll ${index}`, () => page.waitForTimeout(350))
    }
    await idle()
    // Solo está rota la que terminó sin píxeles: la que aún baja se espera, y a la `lazy` fuera de la
    // vista (un carrusel) Chrome no la pide nunca, así que se le pide aquí.
    for (let waited = 0; waited < IMAGES_MAX_MS; waited += 250) {
      const loading = await step('images', () =>
        page.evaluate(() => {
          const pending = Array.from(document.images).filter(
            (image) => image.getAttribute('src') && !image.complete,
          )
          for (const image of pending) image.loading = 'eager'
          return pending.length > 0
        }),
      )
      if (loading !== true) break
      await step('images', () => page.waitForTimeout(250))
    }
    const measured = await step('measure', () =>
      page.evaluate(() => {
        const images = Array.from(document.images).filter((image) => image.getAttribute('src'))
        const anchors = Array.from(document.querySelectorAll<HTMLAnchorElement>('a[href^="#"]'))
          .map((a) => a.getAttribute('href') ?? '')
          .filter((href) => href.length > 1)
          .filter((href) => {
            try {
              return !document.getElementById(decodeURIComponent(href.slice(1)))
            } catch {
              return true
            }
          })
        return {
          images: images.length,
          brokenImages: images
            .filter((image) => !(image.complete && image.naturalWidth > 0))
            .map((image) => image.getAttribute('src') ?? ''),
          scrollWidth: Math.max(
            document.documentElement.scrollWidth,
            document.body?.scrollWidth ?? 0,
          ),
          innerWidth: window.innerWidth,
          blank: (document.body?.innerText.trim().length ?? 0) < 20 && images.length === 0,
          anchors,
          links: Array.from(document.querySelectorAll<HTMLAnchorElement>('a[href]')).map(
            (a) => a.getAttribute('href') ?? '',
          ),
        }
      }),
    )
    for (const image of measured.brokenImages) record(`${width}px broken image ${image}`)
    if (measured.scrollWidth - measured.innerWidth > 1)
      record(
        `${width}px horizontal overflow: content ${measured.scrollWidth}px wide in a ${measured.innerWidth}px window`,
      )
    if (measured.blank) record(`${width}px blank page`)
    for (const anchor of measured.anchors) record(`link ${anchor} has no target`)
    measurement = {
      width,
      images: measured.images,
      links: measured.links.length,
      screens: screenshots.length,
    }
    if (width === 1280) {
      const paths = new Set<string>()
      for (const href of measured.links) {
        if (href.startsWith('#')) continue
        let link: URL
        try {
          link = new URL(href, url)
        } catch {
          continue
        }
        if (link.origin !== origin || paths.has(link.pathname)) continue
        paths.add(link.pathname)
        try {
          const response = await step(`GET ${link.pathname}`, () => page.request.get(link.href))
          try {
            if (response.status() >= 400) record(`GET ${link.pathname} → ${response.status()}`)
          } finally {
            await step(`GET ${link.pathname}`, () => response.dispose())
          }
        } catch (error) {
          if (error instanceof InspectionTimeout) throw error
          record(`GET ${link.pathname}: ${error instanceof Error ? error.message : String(error)}`)
        }
        if (paths.size >= 30) break
      }
    }
  } catch (error) {
    recordFailure(error)
  } finally {
    if (!controller.signal.aborted)
      await step('close', async () => page.close()).catch(recordFailure)
  }
  return { errors, screenshots, measured: measurement }
}

export function summarize(findings: WebFindings): { exitCode: number; text: string } {
  const errors = new Map<string, number>()
  for (const message of findings.errors) {
    const line = message.replace(/[\r\n]+/g, ' ')
    errors.set(line, (errors.get(line) ?? 0) + 1)
  }
  const lines = [
    webText('summary', {
      status: errors.size ? 'FAIL' : 'PASS',
      source: findings.source,
    }),
  ]
  // Un check guarda solo el final de su salida: detrás de esta lista se perdería el motivo del fallo.
  if (findings.shots.length)
    lines.push(
      webText('shots', { shots: findings.shots.join(' '), count: String(findings.shots.length) }),
    )
  for (const [error, count] of [...errors].slice(0, 40))
    lines.push(
      count > 1
        ? webText('error-repeated', { error, count: String(count) })
        : webText('error', { error }),
    )
  for (const viewport of findings.viewports)
    lines.push(
      webText('viewport', {
        width: String(viewport.width),
        images: String(viewport.images),
        links: String(viewport.links),
        screens: String(viewport.screens),
      }),
    )
  return { exitCode: errors.size ? 1 : 0, text: lines.join('\n') }
}

export interface WebCriterionInput {
  /** Posición (desde 1) en `acceptance_criteria`: el número de la línea `CRITERION n`. */
  index: number
  criterion: WebCriterion
}

function firstLine(error: unknown): string {
  return (error instanceof Error ? error.message : String(error)).split('\n')[0] ?? ''
}

// Un loader de entrada deja la página con `visibility: hidden` unos segundos; el usuario la ve al terminar.
// El total queda acotado: el harness corta la sonda a los 600 s y se perderían todas las líneas CRITERION.
const DOM_VISIBLE_TIMEOUT_MS = 15_000
const DOM_VISIBLE_BUDGET_MS = 120_000

async function evaluateCriterion(
  base: string,
  browser: WebBrowser,
  criterion: WebCriterion,
  waitBudget: { ms: number },
): Promise<string | null> {
  const width = criterion.kind === 'dom' ? (criterion.width ?? 1280) : 1280
  const height = width === 390 ? 844 : 800
  const route = criterion.path ?? '/'
  const url = new URL(route.startsWith('/') ? route : `/${route}`, base).href
  const page = await browser.newPage({ width, height })
  try {
    if (criterion.kind === 'http') {
      const response = await page.request.get(url)
      try {
        const expected = criterion.status ?? 200
        if (response.status() !== expected)
          return `status ${response.status()}, expected ${expected}`
        if (criterion.contains && !(await response.text()).includes(criterion.contains))
          return `text not found: "${criterion.contains}"`
        return null
      } finally {
        await response.dispose()
      }
    }
    await page.goto(url, { waitUntil: 'load', timeout: 30_000 })
    const settling = Date.now()
    await waitForVisibleContent(page, { maxMs: Math.min(DOM_VISIBLE_TIMEOUT_MS, waitBudget.ms) })
    waitBudget.ms = Math.max(0, waitBudget.ms - (Date.now() - settling))
    await walkPage(page, height)
    const target = page.locator(criterion.selector).first()
    const timeout = Math.min(DOM_VISIBLE_TIMEOUT_MS, waitBudget.ms)
    const started = Date.now()
    const visible = await target.waitFor({ state: 'visible', timeout: Math.max(timeout, 1) }).then(
      () => true,
      (error: unknown) => {
        if (error instanceof Error && error.name === 'TimeoutError') return false
        throw error
      },
    )
    waitBudget.ms = Math.max(0, waitBudget.ms - (Date.now() - started))
    if (!visible) return `not visible at ${width}px`
    if (criterion.contains && !((await target.textContent()) ?? '').includes(criterion.contains))
      return `text not found at ${width}px: "${criterion.contains}"`
    return null
  } finally {
    await page.close()
  }
}

/** Una línea `CRITERION n …` por criterio; las que pasan van primero para que el recorte de salida conserve los fallos. */
export async function evaluateCriteria(
  base: string,
  browser: WebBrowser,
  criteria: WebCriterionInput[],
  pages: string[] = [],
): Promise<{ failed: boolean; lines: string[] }> {
  const pass: string[] = []
  const fail: string[] = []
  const waitBudget = { ms: DOM_VISIBLE_BUDGET_MS }
  for (const { index, criterion } of criteria) {
    // Sin ruta y con varias páginas de la tarea (la nueva y la que solo ganó un enlace), vale cualquiera.
    const candidates =
      criterion.path === undefined && pages.length > 1
        ? pages.map((path) => ({ ...criterion, path }))
        : [criterion]
    let problem: string | null = null
    for (const candidate of candidates) {
      try {
        problem = await evaluateCriterion(base, browser, candidate, waitBudget)
      } catch (error) {
        problem = firstLine(error)
      }
      if (problem === null) break
    }
    if (problem !== null && candidates.length > 1) problem += ` (${pages.join(', ')})`
    const line = criterionLine(
      index,
      problem === null,
      criterion.kind,
      criterionTarget(criterion),
      problem ?? undefined,
    )
    ;(problem === null ? pass : fail).push(line)
  }
  return { failed: fail.length > 0, lines: [...pass, ...fail] }
}

/** `page.evaluate` and `browser.close` have no timeout of their own: a stuck browser would hang the task. */
async function within<T>(
  work: Promise<T>,
  ms: number,
  timeout = () => new BrowserUnavailable(`no response in ${Math.round(ms / 1000)} s`),
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      work,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(timeout()), ms)
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
}

export async function buildWeb(
  root: string,
  project: Extract<WebProject, { kind: 'build' }>,
  options: { timeoutMs?: number; env?: Record<string, string>; signal?: AbortSignal } = {},
): Promise<string | null> {
  if (!existsSync(join(root, 'node_modules'))) return webText('no-dependencies', { pm: project.pm })
  try {
    options.signal?.throwIfAborted()
    const proc = spawnTree(project.command, {
      cwd: root,
      env: options.env,
      stdout: 'pipe',
      stderr: 'pipe',
    })
    let timedOut = false
    const stop = () => {
      void terminateTree(proc).catch(() => {})
    }
    options.signal?.addEventListener('abort', stop, { once: true })
    const timer = setTimeout(() => {
      timedOut = true
      stop()
    }, options.timeoutMs ?? 300_000)
    try {
      const [exit, stdout, stderr] = await Promise.all([
        proc.exited,
        new Response(proc.stdout).text(),
        new Response(proc.stderr).text(),
      ])
      if (exit === 0 && !timedOut) return null
      const detail = [stdout, stderr].filter(Boolean).join('\n').trim().split('\n').slice(-20)
      if (timedOut) detail.unshift('Build timed out')
      return webText('build-failed', { detail: detail.join('\n') })
    } finally {
      clearTimeout(timer)
      options.signal?.removeEventListener('abort', stop)
    }
  } catch (error) {
    return webText('build-failed', {
      detail: error instanceof Error ? error.message : String(error),
    })
  }
}

interface VerifyWebOptions {
  root: string
  outDir: string
  build: boolean
  browser?: WebBrowser
  createBrowser?: () => Promise<WebBrowser>
  criteria?: WebCriterionInput[]
  pages?: string[]
  pageOutputs?: string[]
  browserTimeoutMs?: number
  inspectionTimeoutMs?: number
  browserCloseTimeoutMs?: number
  /** Informativos: nunca cambian `exitCode` ni `text`. */
  scenarios?: Scenario[]
  onScenarios?: (results: ScenarioResult[]) => void
  /** Informativo: pulsa cada botón solo si la página ya pasó lo demás. */
  onClicks?: (report: ClickReport) => void
}

export async function verifyWeb(
  options: VerifyWebOptions,
): Promise<{ exitCode: number; text: string }> {
  const scenarios = options.scenarios ?? []
  let reported = false
  const report = (results: ScenarioResult[]) => {
    reported = true
    try {
      options.onScenarios?.(results)
    } catch {}
  }
  const result = await verifyPage(options, report)
  if (!reported && scenarios.length) {
    const detail = result.text.split('\n')[0] ?? ''
    report(scenarios.map(({ title }) => ({ title, status: 'unverified', detail })))
  }
  return result
}

async function verifyPage(
  options: VerifyWebOptions,
  report: (results: ScenarioResult[]) => void,
): Promise<{ exitCode: number; text: string }> {
  const { root, outDir, build, browserTimeoutMs = 300_000, browserCloseTimeoutMs = 5_000 } = options
  const criteria = options.criteria ?? []
  const project = detectWeb(root)
  // Un criterio que no se pudo comprobar falla: no se da por bueno lo que nadie miró.
  const unchecked = (text: string, reason: string) => {
    const detail = `${(reason.split('\n')[0] ?? '').trim()}: cannot check`
    return [
      text,
      ...criteria.map(({ index, criterion }) =>
        criterionLine(index, false, criterion.kind, criterionTarget(criterion), detail),
      ),
    ].join('\n')
  }
  const skipped = (reason: string) =>
    criteria.length
      ? { exitCode: 1, text: unchecked(webText('skipped', { reason }), reason) }
      : { exitCode: 0, text: webText('skipped', { reason }) }
  // Con criterios es un error del sistema, distinguible del fallo de la tarea: el harness no lo
  // devuelve al agente ni llama al juez. Sin criterios sigue siendo un aviso que no bloquea.
  const unavailable = (message: string) =>
    criteria.length
      ? { exitCode: BROWSER_UNAVAILABLE_EXIT, text: webText('browser-unavailable', { message }) }
      : skipped(webText('browser-unavailable', { message }))
  const failed = (reason: string) => ({
    exitCode: 1,
    text: criteria.length
      ? unchecked(webText('failed', { reason }), reason)
      : webText('failed', { reason }),
  })
  if (project.kind === 'none') return skipped(webText('not-web'))
  if (project.kind === 'build' && build) {
    const error = await buildWeb(root, project)
    if (error) return failed(error)
  }
  const dir = project.kind === 'static' ? project.dir : outputDir(root)
  if (!dir) {
    const pkg = manifest(root)
    const framework = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies }).find(
      (name) =>
        ['next', 'nuxt', '@sveltejs/kit', 'astro'].includes(name) || name.startsWith('@remix-run/'),
    )
    if (framework) return skipped(webText('server-rendered', { framework }))
    return failed(webText('no-index'))
  }
  let browser = options.browser
  const createBrowser =
    options.createBrowser ??
    (options.browser
      ? undefined
      : async () => {
          const { browser } = await launchBrowser()
          return {
            newPage: (viewport: Parameters<WebBrowser['newPage']>[0]) =>
              browser.newPage({ viewport, serviceWorkers: 'block' }),
            close: () => browser.close(),
          }
        })
  const endsAt = performance.now() + browserTimeoutMs
  const remainingMs = () => Math.max(0, Math.ceil(endsAt - performance.now()))
  const closeBrowser = async (current: WebBrowser) => {
    try {
      const pending = current.close()
      const ms = Math.min(remainingMs(), browserCloseTimeoutMs)
      if (ms > 0) await within(pending, ms)
      else void pending.catch(() => {})
    } catch {}
  }
  const openBrowser = async (create: () => Promise<WebBrowser>) => {
    const pending = Promise.resolve().then(create)
    try {
      return await within(pending, remainingMs())
    } catch (error) {
      // A launch that finishes after the total deadline still owns a browser.
      if (error instanceof BrowserUnavailable) void pending.then(closeBrowser, () => {})
      throw new BrowserUnavailable(error instanceof Error ? error.message : String(error))
    }
  }
  const recoveries: string[] = []
  const withRecoveries = (result: { exitCode: number; text: string }) => ({
    ...result,
    text: [result.text, ...recoveries].join('\n'),
  })
  let server: ReturnType<typeof serveStatic> | undefined
  try {
    if (!browser && createBrowser) browser = await openBrowser(createBrowser)
    if (!browser) throw new BrowserUnavailable('no browser')
    server = serveStatic(dir)
    const pages = options.pageOutputs
      ? servedTaskWebPages(options.pageOutputs, dir, root)
      : options.pages
    const findings = await inspect(server.url, outDir, browser, pages, {
      timeoutMs: options.inspectionTimeoutMs,
      remainingMs,
      replaceBrowser:
        createBrowser &&
        (async (timeout) => {
          if (browser) await closeBrowser(browser)
          browser = undefined
          if (remainingMs() === 0) throw timeout
          browser = await openBrowser(createBrowser)
          return browser
        }),
      recovered: (location) => {
        const line = `recovered: ${location}`
        recoveries.push(line)
        console.error(line)
      },
    })
    findings.source = `${relative(root, dir) || '.'}/`
    const summary = summarize(findings)
    let verdict = summary
    if (criteria.length) {
      const judged = await within(
        evaluateCriteria(server.url, browser, withDefaultWebPath(criteria, pages), pages),
        remainingMs(),
      )
      verdict = {
        exitCode: summary.exitCode || judged.failed ? 1 : 0,
        text: [summary.text, ...judged.lines].join('\n'),
      }
    }
    if (options.scenarios?.length)
      report(
        await runScenarios(server.url, browser, options.scenarios, {
          outDir,
          pages,
          // El cierre del navegador conserva su margen.
          remainingMs: () => Math.max(0, remainingMs() - browserCloseTimeoutMs),
        }),
      )
    if (options.onClicks && verdict.exitCode === 0) {
      const clicks = await findDeadClicks(server.url, browser, {
        outDir,
        pages,
        remainingMs: () => Math.max(0, remainingMs() - browserCloseTimeoutMs),
      })
      try {
        options.onClicks(clicks)
      } catch {}
    }
    return withRecoveries(verdict)
  } catch (error) {
    return withRecoveries(
      error instanceof BrowserUnavailable
        ? unavailable(error.message)
        : failed(error instanceof Error ? error.message : String(error)),
    )
  } finally {
    try {
      server?.stop()
    } finally {
      if (browser) await closeBrowser(browser)
    }
  }
}
