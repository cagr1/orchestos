import { existsSync, mkdirSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { extname, join, relative, resolve, sep } from 'node:path'
import type { Browser, Page } from 'playwright'
import { parseJson, z } from '../boundary/index.ts'
import { BROWSER_UNAVAILABLE_EXIT, launchBrowser } from '../browser/launch.ts'
import { webText } from '../prompts/run-text.ts'
import { packageManagerFor } from '../run/checks.ts'
import { criterionLine, criterionTarget, withDefaultWebPath } from '../run/criteria.ts'
import { isSafeRelPath, normalizeRelPath, resolveProjectPath } from '../run/path-policy.ts'
import { spawnTree, terminateTree } from '../run/process-tree.ts'
import type { WebCriterion } from '../tasks/schema.ts'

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
      pages.add(`/${servedPath.split('/').map(encodeURIComponent).join('/')}`)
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

export async function inspect(
  url: string,
  outDir: string,
  browser: WebBrowser,
  pages?: string[],
): Promise<WebFindings> {
  mkdirSync(outDir, { recursive: true })
  const findings: WebFindings = { source: url, errors: [], viewports: [], shots: [] }
  const routes = pages?.length ? [...new Set(pages)] : [null]
  const prefixes = new Set<string>()
  const shotCounts = new Map<number, number>()
  for (const [index, route] of routes.entries()) {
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
    await inspectPage(route === null ? url : target.href, outDir, browser, findings, {
      label,
      prefix,
      following: routes.length - index - 1,
      shotCounts,
    })
  }
  return findings
}

async function inspectPage(
  url: string,
  outDir: string,
  browser: WebBrowser,
  findings: WebFindings,
  {
    label,
    prefix,
    following,
    shotCounts,
  }: {
    label: string
    prefix: string
    following: number
    shotCounts: Map<number, number>
  },
): Promise<void> {
  const origin = new URL(url).origin
  const local = (value: string) => new URL(value, url).origin === origin
  const display = (value: string) => {
    const parsed = new URL(value, url)
    return parsed.origin === origin ? `${parsed.pathname}${parsed.search}` : parsed.href
  }
  for (const viewport of [
    { width: 390, height: 844 },
    { width: 1280, height: 800 },
  ]) {
    const { width, height } = viewport
    let page: Page
    try {
      page = await browser.newPage(viewport)
    } catch (error) {
      throw new BrowserUnavailable(error instanceof Error ? error.message : String(error))
    }
    const record = (error: string) => findings.errors.push(label ? `${label}: ${error}` : error)
    try {
      page.on('console', (message) => {
        if (message.type() === 'error') record(`${width}px console: ${message.text()}`)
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
      await page.goto(url, { waitUntil: 'load', timeout: 30_000 })
      const idle = () => page.waitForLoadState('networkidle', { timeout: 5_000 }).catch(() => {})
      await idle()
      await waitForVisibleContent(page)
      // The 12-shot cap limits files, not the walk: lazy images below it must still enter the viewport.
      const used = shotCounts.get(width) ?? 0
      const available = 12 - used
      const limit = Math.min(available, Math.max(1, available - following))
      let screens = 0
      for (let step = 0; step < 60; step++) {
        if (screens < limit) {
          const path = join(outDir, `${prefix}${width}-${String(screens + 1).padStart(2, '0')}.png`)
          await page.screenshot({ path })
          shotCounts.set(width, used + ++screens)
          findings.shots.push(path)
        }
        const end = await page.evaluate(
          () => window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 1,
        )
        if (end) break
        await page.evaluate((distance) => window.scrollBy(0, distance), height * 0.85)
        await page.waitForTimeout(350)
      }
      await idle()
      const measured = await page.evaluate(() => {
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
      })
      for (const image of measured.brokenImages) record(`${width}px broken image ${image}`)
      if (measured.scrollWidth - measured.innerWidth > 1)
        record(
          `${width}px horizontal overflow: content ${measured.scrollWidth}px wide in a ${measured.innerWidth}px window`,
        )
      if (measured.blank) record(`${width}px blank page`)
      for (const anchor of measured.anchors) record(`link ${anchor} has no target`)
      findings.viewports.push({
        width,
        images: measured.images,
        links: measured.links.length,
        screens,
      })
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
            const response = await page.request.get(link.href)
            try {
              if (response.status() >= 400) record(`GET ${link.pathname} → ${response.status()}`)
            } finally {
              await response.dispose()
            }
          } catch (error) {
            record(
              `GET ${link.pathname}: ${error instanceof Error ? error.message : String(error)}`,
            )
          }
          if (paths.size >= 30) break
        }
      }
    } catch (error) {
      record(
        `${width}px inspection failed: ${error instanceof Error ? error.message : String(error)}`,
      )
    } finally {
      await page.close()
    }
  }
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
  if (findings.shots.length)
    lines.push(
      webText('shots', { shots: findings.shots.join(' '), count: String(findings.shots.length) }),
    )
  return { exitCode: errors.size ? 1 : 0, text: lines.join('\n') }
}

export interface WebCriterionInput {
  /** Posición (desde 1) en `acceptance_criteria`: el número de la línea `CRITERION n`. */
  index: number
  criterion: WebCriterion
}

/**
 * Un loader de entrada tapa la página varios segundos: capturarla antes le muestra al juez solo la animación.
 * Dos formas vistas (Exosat, 12-17): `visibility: hidden` en el contenido (`innerText` lo excluye) y una capa
 * `position: fixed` que cubre la vista. Se espera a texto visible estable y sin esa capa en el centro.
 */
export async function waitForVisibleContent(
  page: Pick<Page, 'evaluate' | 'waitForTimeout'>,
  { pollMs = 500, maxMs = 15_000 }: { pollMs?: number; maxMs?: number } = {},
): Promise<void> {
  let previous: string | null = null
  for (let waited = 0; waited <= maxMs; waited += pollMs) {
    // Una navegación del propio loader destruye el contexto: se vuelve a leer en la siguiente vuelta.
    const state = await page
      .evaluate(() => {
        let covered = false
        for (
          let node = document.elementFromPoint(innerWidth / 2, innerHeight / 2);
          node && node !== document.body;
          node = node.parentElement
        ) {
          const box = node.getBoundingClientRect()
          if (
            getComputedStyle(node).position === 'fixed' &&
            box.width >= innerWidth * 0.9 &&
            box.height >= innerHeight * 0.9
          )
            covered = true
        }
        return { text: document.body?.innerText.trim() ?? '', covered }
      })
      .catch(() => undefined)
    if (state !== undefined && typeof (state as { text?: unknown } | null)?.text !== 'string')
      return
    if (state) {
      const { text, covered } = state as { text: string; covered: boolean }
      if (!covered && text.length > 0 && text === previous) return
      previous = covered ? null : text
    }
    await page.waitForTimeout(pollMs)
  }
}

async function walkPage(page: Page, height: number): Promise<void> {
  await page.waitForLoadState('networkidle', { timeout: 5_000 }).catch(() => {})
  for (let step = 0; step < 60; step++) {
    const end = await page.evaluate(
      () => window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 1,
    )
    if (end) break
    await page.evaluate((distance) => window.scrollBy(0, distance), height * 0.85)
    await page.waitForTimeout(350)
  }
  await page.waitForLoadState('networkidle', { timeout: 5_000 }).catch(() => {})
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
async function within<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      work,
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new BrowserUnavailable(`no response in ${Math.round(ms / 1000)} s`)),
          ms,
        )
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

export async function verifyWeb(options: {
  root: string
  outDir: string
  build: boolean
  browser?: WebBrowser
  criteria?: WebCriterionInput[]
  pages?: string[]
  pageOutputs?: string[]
  browserTimeoutMs?: number
}): Promise<{ exitCode: number; text: string }> {
  const { root, outDir, build, browserTimeoutMs = 300_000 } = options
  let endsAt = 0
  const deadline = () => Math.max(1, endsAt - Date.now())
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
  let server: ReturnType<typeof serveStatic> | undefined
  try {
    if (!browser) {
      let chromiumBrowser: Browser
      try {
        chromiumBrowser = (await launchBrowser()).browser
      } catch (error) {
        return unavailable(error instanceof Error ? error.message : String(error))
      }
      browser = {
        newPage: (viewport) => chromiumBrowser.newPage({ viewport, serviceWorkers: 'block' }),
        close: () => chromiumBrowser.close(),
      }
    }
    server = serveStatic(dir)
    endsAt = Date.now() + browserTimeoutMs
    const pages = options.pageOutputs
      ? servedTaskWebPages(options.pageOutputs, dir, root)
      : options.pages
    const findings = await within(inspect(server.url, outDir, browser, pages), deadline())
    findings.source = `${relative(root, dir) || '.'}/`
    const summary = summarize(findings)
    if (criteria.length === 0) return summary
    const judged = await within(
      evaluateCriteria(server.url, browser, withDefaultWebPath(criteria, pages), pages),
      deadline(),
    )
    return {
      exitCode: summary.exitCode || judged.failed ? 1 : 0,
      text: [summary.text, ...judged.lines].join('\n'),
    }
  } catch (error) {
    if (error instanceof BrowserUnavailable) return unavailable(error.message)
    return failed(error instanceof Error ? error.message : String(error))
  } finally {
    try {
      server?.stop()
    } finally {
      if (browser) await within(browser.close(), 5_000).catch(() => {})
    }
  }
}
