import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import type { APIResponse, Browser, Page, Response as PageResponse, Request } from 'playwright'
import { check, z } from '../boundary/index.ts'
import { launchBrowser as launchSystemBrowser } from '../browser/launch.ts'
import { type LiveSocketFactory, type LiveSource, openLiveSource } from '../preview/live-source.ts'
import { localPreviewUrl, referenceUrl, urlPort } from '../preview/local-url.ts'
import { validPreviewShotName } from '../preview/paths.ts'
import { previewPortOwner } from '../preview/port-owner.ts'
import { toolText } from '../prompts/tool-text.ts'
import clickText from '../prompts/tools/preview_click.md' with { type: 'text' }
import consoleText from '../prompts/tools/preview_console.md' with { type: 'text' }
import evaluateText from '../prompts/tools/preview_evaluate.md' with { type: 'text' }
import hoverText from '../prompts/tools/preview_hover.md' with { type: 'text' }
import navigateText from '../prompts/tools/preview_navigate.md' with { type: 'text' }
import screenshotText from '../prompts/tools/preview_screenshot.md' with { type: 'text' }
import scrollText from '../prompts/tools/preview_scroll.md' with { type: 'text' }
import typeText from '../prompts/tools/preview_type.md' with { type: 'text' }
import { previewIssues } from './preview-issues.ts'
import { restoreFixedLayers, stretchFixedLayers } from './preview-layers.ts'
import { framePreviewSelector } from './preview-screenshot.ts'
import { scrollPreview } from './preview-scroll.ts'
import { PreviewSite } from './preview-site.ts'

export const PREVIEW_TOOLS = [
  'preview_navigate',
  'preview_screenshot',
  'preview_console',
  'preview_click',
  'preview_hover',
  'preview_type',
  'preview_scroll',
  'preview_evaluate',
] as const
export const NO_PREVIEW_URL = toolText(navigateText, 'missing URL')
const ALLOWED_URLS_ONLY = toolText(navigateText, 'disallowed URL')

function allowedPreviewUrl(input: string): string | null {
  return localPreviewUrl(input) ?? referenceUrl(input)
}

export function previewToolDefinitions(previewExternal = true) {
  return [
    {
      name: 'preview_navigate',
      description: toolText(navigateText, 'description', {
        external: previewExternal ? toolText(navigateText, 'external') : '',
      }),
      inputSchema: {
        type: 'object',
        properties: {
          url: { type: 'string' },
          width: { type: 'integer', minimum: 320, maximum: 1920 },
        },
        additionalProperties: false,
      },
    },
    {
      name: 'preview_screenshot',
      description: toolText(screenshotText, 'description'),
      inputSchema: {
        type: 'object',
        properties: {
          fullPage: { type: 'boolean' },
          images: { type: 'boolean' },
          url: { type: 'string' },
          selector: { type: 'string', minLength: 1 },
          widths: {
            type: 'array',
            minItems: 1,
            maxItems: 3,
            items: { type: 'integer', minimum: 320, maximum: 1920 },
          },
        },
        additionalProperties: false,
      },
    },
    {
      name: 'preview_console',
      description: toolText(consoleText, 'description'),
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    },
    {
      name: 'preview_click',
      description: toolText(clickText, 'description'),
      inputSchema: {
        type: 'object',
        properties: { selector: { type: 'string' }, text: { type: 'string' } },
        additionalProperties: false,
      },
    },
    {
      name: 'preview_hover',
      description: toolText(hoverText, 'description'),
      inputSchema: {
        type: 'object',
        properties: { selector: { type: 'string' }, text: { type: 'string' } },
        additionalProperties: false,
      },
    },
    {
      name: 'preview_type',
      description: toolText(typeText, 'description'),
      inputSchema: {
        type: 'object',
        properties: {
          selector: { type: 'string', minLength: 1 },
          text: { type: 'string' },
          submit: { type: 'boolean' },
        },
        required: ['selector', 'text'],
        additionalProperties: false,
      },
    },
    {
      name: 'preview_scroll',
      description: toolText(scrollText, 'description'),
      inputSchema: {
        type: 'object',
        properties: {
          selector: { type: 'string' },
          progress: {
            type: 'array',
            minItems: 1,
            maxItems: 6,
            items: { type: 'number', minimum: 0, maximum: 1 },
          },
        },
        required: ['progress'],
        additionalProperties: false,
      },
    },
    {
      name: 'preview_evaluate',
      description: toolText(evaluateText, 'description'),
      inputSchema: {
        type: 'object',
        properties: { expression: { type: 'string' } },
        required: ['expression'],
        additionalProperties: false,
      },
    },
  ]
}

export type PreviewBrowserFactory = () => Promise<{ browser: Pick<Browser, 'close'>; page: Page }>

const launchBrowser: PreviewBrowserFactory = async () => {
  let browser: Browser
  try {
    browser = (await launchSystemBrowser()).browser
  } catch (error) {
    throw new Error(
      toolText(navigateText, 'browser missing', {
        error: error instanceof Error ? error.message : String(error),
      }),
    )
  }
  try {
    // `browser.newPage` crea un contexto de una sola página; aquí cada ancho abre la suya.
    const context = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      serviceWorkers: 'block',
    })
    const page = await context.newPage()
    return { browser, page }
  } catch (error) {
    void browser.close().catch(() => {})
    throw error
  }
}

interface PreviewTab {
  page: Page
  errors: string[]
  blocked: boolean
  navigated: boolean
  connectionRefused: boolean
  stuck: boolean
}

function record(tab: PreviewTab, message: string) {
  if (tab.errors.length < 100) tab.errors.push(message.slice(0, 500))
}

export class PreviewSession {
  private browser?: Pick<Browser, 'close'>
  private tab?: PreviewTab
  private tabs = new Map<Page, PreviewTab>()
  private opening?: Promise<PreviewTab>
  private openingPages = 0
  private unclaimedPages: Page[] = []
  private siteUrl?: Promise<string>
  private projectSiteOrigin?: string
  private readonly site?: PreviewSite
  private operation?: AbortController
  private live?: LiveSource

  constructor(
    private dir: string,
    private factory: PreviewBrowserFactory = launchBrowser,
    private options: {
      root?: string
      task?: boolean
      build?: boolean
      /** Puerto del dashboard que sabe de quién es cada servidor de desarrollo. */
      ownerPort?: number
      /** Sesión Dev cuyo navegador se puede mirar desde el dashboard en `ownerPort`. */
      session?: string
      liveSocket?: LiveSocketFactory
      liveIdleMs?: number
    } = {},
  ) {
    if (options.root) this.site = new PreviewSite(options.root, options.build)
  }

  private open(signal: AbortSignal): Promise<PreviewTab> {
    if (this.tab) return Promise.resolve(this.tab)
    const opening = (this.opening ??= this.launch(signal).finally(() => {
      if (this.opening === opening) this.opening = undefined
    }))
    return opening
  }

  private async openExtra(signal: AbortSignal): Promise<PreviewTab> {
    const { page: main } = await this.open(signal)
    this.openingPages++
    let page: Page | undefined
    try {
      page = await main.context().newPage()
      return this.watch(page)
    } finally {
      this.openingPages--
      const unclaimed = this.unclaimedPages.filter((other) => other !== page)
      this.unclaimedPages = this.openingPages ? unclaimed : []
      if (!this.openingPages)
        for (const other of unclaimed) if (!this.tabs.has(other)) this.closePopup(other)
    }
  }

  private closePopup(popup: Page) {
    void (async () => {
      const opener = await popup.opener()
      const tab = (opener && this.tabs.get(opener)) ?? this.tab
      try {
        if (tab && !allowedPreviewUrl(popup.url())) tab.blocked = true
        await popup.close()
      } catch (error) {
        if (tab)
          record(
            tab,
            toolText(consoleText, 'page close', {
              error: error instanceof Error ? error.message : String(error),
            }),
          )
      }
    })()
  }

  /** Sin página todavía, el primer documento de un popup se atribuye en `closePopup`, que conoce su origen. */
  private async requester(request: Request): Promise<PreviewTab | undefined> {
    let page: Page
    try {
      page = request.frame().page()
    } catch {
      return undefined
    }
    const opener = this.tabs.has(page) ? page : await page.opener()
    return opener ? this.tabs.get(opener) : undefined
  }

  private async launch(signal: AbortSignal): Promise<PreviewTab> {
    const { browser, page } = await this.factory()
    if (signal.aborted) {
      void browser.close().catch(() => {})
      signal.throwIfAborted()
    }
    this.browser = browser
    const main = this.watch(page)
    this.tab = main
    const { ownerPort, session, liveSocket, liveIdleMs } = this.options
    if (ownerPort && session)
      this.live = openLiveSource(page, {
        port: ownerPort,
        project: basename(this.dir),
        session,
        socket: liveSocket,
        idleMs: liveIdleMs,
      })
    const context = page.context()
    await context.route('**', async (route) => {
      const request = route.request()
      if (request.resourceType() !== 'document') {
        await route.continue()
        return
      }
      const tab = await this.requester(request)
      if (!allowedPreviewUrl(request.url())) {
        if (tab) tab.blocked = true
        await route.abort()
        return
      }
      // Chromium sigue una redirección entregada sin volver a pasar por aquí: se recorre la
      // cadena entera y se entrega una sola redirección al destino final, ya comprobado.
      let current = request.url()
      for (let hop = 0; hop <= 10; hop++) {
        let response: APIResponse
        try {
          response = await route.fetch({ url: current, maxRedirects: 0, timeout: 5_000 })
        } catch (error) {
          if (/ERR_CONNECTION_REFUSED|ECONNREFUSED|Connection refused/i.test(String(error))) {
            if (tab) tab.connectionRefused = true
            await route.abort()
            return
          }
          // Playwright bajo Bun rompe `route.fetch` cuando la respuesta trae Set-Cookie: un sitio público
          // de referencia se carga sin el recorrido manual de redirecciones; lo local sigue estricto.
          if (hop === 0 && !localPreviewUrl(current) && referenceUrl(current)) {
            await route.continue()
            return
          }
          record(
            tab ?? main,
            toolText(consoleText, 'document fetch', {
              error: error instanceof Error ? error.message : String(error),
            }),
          )
          await route.abort()
          return
        }
        const location = response.headers().location
        if (response.status() < 300 || response.status() >= 400 || !location) {
          if (hop === 0) await route.fulfill({ response })
          else await route.fulfill({ status: 302, headers: { location: current } })
          return
        }
        current = new URL(location, current).href
        if (!allowedPreviewUrl(current)) break
      }
      if (tab) tab.blocked = true
      await route.abort()
    })
    context.on('page', (popup) => {
      if (this.tabs.has(popup)) return
      if (this.openingPages) this.unclaimedPages.push(popup)
      else this.closePopup(popup)
    })
    return main
  }

  private watch(page: Page): PreviewTab {
    const tab: PreviewTab = {
      page,
      errors: [],
      blocked: false,
      navigated: false,
      connectionRefused: false,
      stuck: false,
    }
    this.tabs.set(page, tab)
    page.on('console', (message) => {
      if (message.type() === 'error' || message.type() === 'warning')
        record(tab, `${message.type()}: ${message.text()}`)
    })
    page.on('pageerror', (error) => record(tab, `pageerror: ${error.message}`))
    page.on('requestfailed', (request) =>
      record(tab, `requestfailed: ${request.url()} ${request.failure()?.errorText ?? ''}`),
    )
    page.on('response', (response) => {
      if (response.status() >= 400) record(tab, `HTTP ${response.status()}: ${response.url()}`)
    })
    page.on('request', (request) => {
      if (request.isNavigationRequest() && request.frame() === page.mainFrame()) tab.errors = []
    })
    return tab
  }

  private assertAllowed(tab: PreviewTab) {
    if (tab.blocked || !allowedPreviewUrl(tab.page.url())) throw new Error(ALLOWED_URLS_ONLY)
  }

  private async navigate(
    signal: AbortSignal,
    input?: string,
    width = 1280,
    reload = false,
    saveUrl = true,
    openTab = () => this.open(signal),
  ) {
    const route = input?.trim()
    if (route && /^[/][\\/]/.test(route)) throw new Error(ALLOWED_URLS_ONLY)
    const isRoute = route?.startsWith('/') ?? false
    const useProject = route === undefined || isRoute
    let value = route
    let fallback = false
    const projectUrl = (base: string) => {
      const local = localPreviewUrl(base)
      if (!local) throw new Error(ALLOWED_URLS_ONLY)
      if (!isRoute || !route) return local
      const resolved = new URL(route, local)
      if (resolved.origin !== new URL(local).origin) throw new Error(ALLOWED_URLS_ONLY)
      return resolved.href
    }
    const siteUrl = async () => {
      // Dos anchos a la vez comparten la compilación del proyecto.
      const pending = (this.siteUrl ??= this.site?.url(signal).finally(() => {
        if (this.siteUrl === pending) this.siteUrl = undefined
      }))
      const base = await pending
      if (base) this.projectSiteOrigin = new URL(base).origin
      return base
    }
    if (useProject) {
      let saved: string | undefined
      // La URL guardada es un puerto que puede estar muerto o servir otro proyecto: un sitio estático no la necesita.
      if (!this.options.task && !this.site?.isStatic) {
        try {
          saved = await readFile(join(this.dir, 'url'), 'utf8')
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
        }
      }
      let known = saved?.trim()
      if (!this.options.task && !this.site?.isStatic && this.options.ownerPort) {
        const local = known ? localPreviewUrl(known) : null
        const owner = await previewPortOwner(
          this.options.ownerPort,
          basename(this.dir),
          local ? urlPort(local) : undefined,
          signal,
        )
        if (owner?.url) known = owner.url
        else if (owner?.foreign) known = undefined
      }
      const base = known || (await siteUrl())
      if (!base) throw new Error(NO_PREVIEW_URL)
      fallback = !!known && !!this.site
      value = projectUrl(base)
    }
    if (!value) throw new Error(NO_PREVIEW_URL)
    const localUrl = localPreviewUrl(value)
    let url = localUrl ?? referenceUrl(value)
    if (!url) throw new Error(ALLOWED_URLS_ONLY)
    signal.throwIfAborted()
    const tab = await openTab()
    const { page } = tab
    const height = width <= 480 ? 844 : 800
    const viewport = page.viewportSize()
    if (viewport?.width !== width || viewport.height !== height)
      await page.setViewportSize({ width, height })
    // Un documento abortado deja a Chromium navegando a chrome-error:// un instante después;
    // sin esperarla, la siguiente navegación se interrumpe.
    if (tab.blocked)
      await page
        .waitForURL((current) => current.protocol === 'chrome-error:', { timeout: 2_000 })
        .catch(() => {})
    signal.throwIfAborted()
    tab.errors = []
    tab.blocked = false
    tab.navigated = false
    if (saveUrl && !useProject && localUrl && !this.options.task) {
      await mkdir(this.dir, { recursive: true })
      await writeFile(join(this.dir, 'url'), `${localUrl}\n`)
    }
    let deadline = Date.now() + (fallback ? 3_000 : 60_000)
    let response: PageResponse | null
    while (true) {
      signal.throwIfAborted()
      try {
        tab.connectionRefused = false
        response = await page.goto(url, { timeout: 30_000 })
        signal.throwIfAborted()
        if (reload && !response) {
          this.assertAllowed(tab)
          response = await page.reload({ timeout: 30_000 })
        }
        break
      } catch (error) {
        const refused =
          tab.connectionRefused ||
          /ERR_CONNECTION_REFUSED|ECONNREFUSED|Connection refused/i.test(String(error))
        if (tab.blocked || !refused) throw error
        if (Date.now() + 500 < deadline) await Bun.sleep(500)
        else if (fallback && this.site) {
          fallback = false
          const base = await siteUrl()
          if (!base) throw new Error(NO_PREVIEW_URL)
          url = projectUrl(base)
          deadline = Date.now() + 5_000
        } else throw new Error(toolText(navigateText, 'nothing running', { url }))
      }
    }
    this.assertAllowed(tab)
    const title = await page.title()
    signal.throwIfAborted()
    this.assertAllowed(tab)
    tab.navigated = true
    return { title, url: page.url(), status: response?.status() ?? null }
  }

  private async capture(tab: PreviewTab, fullPage: boolean, signal: AbortSignal) {
    this.assertAllowed(tab)
    const limit = Promise.withResolvers<never>()
    const timer = setTimeout(() => limit.reject(new Error('Preview screenshot timed out')), 6_000)
    let bytes: Buffer
    try {
      if (fullPage) await Promise.race([stretchFixedLayers(tab.page), limit.promise])
      bytes = await Promise.race([
        tab.page.screenshot({ type: 'jpeg', quality: 80, fullPage, timeout: 5_000 }),
        limit.promise,
      ])
    } catch (error) {
      // A stalled screenshot can leave Playwright's screenshot queue stuck.
      if (error instanceof Error && error.message === 'Preview screenshot timed out')
        tab.stuck = true
      throw error
    } finally {
      clearTimeout(timer)
      if (fullPage && !tab.stuck)
        await Promise.race([restoreFixedLayers(tab.page).catch(() => {}), Bun.sleep(500)])
    }
    signal.throwIfAborted()
    this.assertAllowed(tab)
    const shots = join(this.dir, 'shots')
    await mkdir(shots, { recursive: true })
    let stamp = Date.now()
    let name: string
    while (true) {
      name = `${new Date(stamp).toISOString().replace(/[-:]/g, '').replace('T', '-').replace('.', '-').replace('Z', '')}.jpg`
      try {
        await writeFile(join(shots, name), bytes, { flag: 'wx' })
        break
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
        stamp++
      }
    }
    const files = (await readdir(shots)).filter(validPreviewShotName).sort()
    for (const old of files.slice(0, Math.max(0, files.length - 50)))
      await rm(join(shots, old), { force: true })
    return {
      image: { type: 'image' as const, data: bytes.toString('base64'), mimeType: 'image/jpeg' },
      marker: { type: 'text' as const, text: toolText(screenshotText, 'response', { name }) },
    }
  }

  private async screenshot(input: unknown, signal: AbortSignal) {
    const args = check(
      z
        .object({
          fullPage: z.boolean().optional(),
          images: z.boolean().optional(),
          url: z.string().optional(),
          selector: z.string().min(1).optional(),
          widths: z.array(z.number().int().min(320).max(1920)).min(1).max(3).optional(),
        })
        .strict()
        .refine(
          ({ fullPage, selector }) => !fullPage || !selector,
          'fullPage cannot be combined with selector',
        ),
      input ?? {},
    )
    if (!args.ok) throw new Error(args.error)
    const { fullPage = false, images = true, url, selector, widths } = args.data
    if (images && url === undefined && selector === undefined && widths === undefined) {
      if (!this.tab?.navigated) await this.navigate(signal)
      const tab = await this.open(signal)
      try {
        const { image, marker } = await this.capture(tab, fullPage, signal)
        return { content: [image, marker], isError: false }
      } catch (error) {
        if (tab.stuck && !signal.aborted && this.tab === tab)
          await this.resetBrowser().catch(() => {})
        throw error
      }
    }

    let destination = url
    let currentUrl: string | undefined
    if (destination === undefined && this.tab?.navigated) {
      this.assertAllowed(this.tab)
      const current = new URL(this.tab.page.url())
      currentUrl = current.href
      destination =
        current.origin === this.projectSiteOrigin
          ? `/.${current.pathname}${current.search}${current.hash}`
          : current.href
    }
    const storage = await this.sessionStorage()
    const targets = widths ?? [390, 1280]
    const extras: PreviewTab[] = []
    let reset = false
    const captureWidth = async (width: number, main: boolean) => {
      let loadedUrl = currentUrl ?? null
      let tab: PreviewTab | undefined
      if (main && this.tab) this.tab.errors = []
      const deadline = new AbortController()
      const widthSignal = AbortSignal.any([signal, deadline.signal])
      const limit = Promise.withResolvers<never>()
      const timer = setTimeout(() => {
        const error = new Error('Preview width timed out')
        deadline.abort(error)
        limit.reject(error)
      }, 105_000)
      const openTab = async () => {
        if (main) tab = await this.open(signal)
        else {
          tab = await this.openExtra(signal)
          // Una página que abre tras vencer su plazo ya no la cierra la limpieza del final.
          if (widthSignal.aborted) {
            this.tabs.delete(tab.page)
            void tab.page.close().catch(() => {})
            widthSignal.throwIfAborted()
          }
          extras.push(tab)
          if (storage)
            await tab.page.addInitScript(({ origin, entries }) => {
              if (location.origin === origin && sessionStorage.length === 0)
                for (const [key, value] of entries) sessionStorage.setItem(key, value)
            }, storage)
        }
        return tab
      }
      try {
        return await Promise.race([
          (async () => {
            const navigation = await this.navigate(
              widthSignal,
              destination,
              width,
              true,
              url !== undefined,
              openTab,
            )
            loadedUrl = navigation.url
            const current = tab as PreviewTab
            const frame = selector
              ? await framePreviewSelector(current.page, selector, () => {
                  widthSignal.throwIfAborted()
                  this.assertAllowed(current)
                })
              : { visible: true, clipped: false }
            const issues = await previewIssues(current.page, this.projectSiteOrigin, widthSignal)
            this.assertAllowed(current)
            const shot = images ? await this.capture(current, fullPage, widthSignal) : undefined
            const report = {
              width,
              url: current.page.url(),
              ...frame,
              issues,
              errors: current.errors,
            }
            return { report, checked: true, shot }
          })(),
          limit.promise,
        ])
      } catch (error) {
        signal.throwIfAborted()
        const message = tab?.blocked
          ? ALLOWED_URLS_ONLY
          : (error instanceof Error ? error.message : String(error))
              .replace(/\n\s+at [\s\S]*$/, '')
              .replace(/^evaluate: Error: /, '')
        if (main && (deadline.signal.aborted || tab?.stuck)) reset = true
        const errors = [...(tab?.errors ?? []), message]
        return {
          report: { width, url: loadedUrl, visible: false, clipped: false, errors },
          checked: false,
          shot: undefined,
        }
      } finally {
        clearTimeout(timer)
      }
    }
    const results = await Promise.all(
      targets.map((width, index) => captureWidth(width, index === targets.length - 1)),
    )
    for (const { page } of extras) {
      this.tabs.delete(page)
      void page.close().catch(() => {})
    }
    // Al final: cerrar el navegador antes tumbaría los otros anchos.
    if (reset) await this.resetBrowser().catch(() => {})
    const content = []
    const markers = []
    for (const result of results) {
      content.push({ type: 'text' as const, text: JSON.stringify(result.report) })
      if (result.shot) {
        content.push(result.shot.image)
        markers.push(result.shot.marker)
      }
    }
    return {
      content: [...content, ...markers],
      isError: !results.some((result) => result.checked),
    }
  }

  /** sessionStorage es de cada pestaña: sin copiarlo, un ancho saldría sin la sesión iniciada. */
  private async sessionStorage() {
    const tab = this.tab
    if (!tab?.navigated) return
    const read = tab.page
      .evaluate(() => ({ origin: location.origin, entries: Object.entries(sessionStorage) }))
      .catch(() => undefined)
    return await Promise.race([read, Bun.sleep(1_000)])
  }

  async call(name: string, input: unknown) {
    if (this.operation)
      return {
        content: [{ type: 'text' as const, text: 'Preview is busy' }],
        isError: true,
      }
    const operation = new AbortController()
    this.operation = operation
    this.live?.using(true)
    const { signal } = operation
    const mayNavigate =
      name === 'preview_navigate' ||
      (!this.tab?.navigated && !['preview_evaluate', 'preview_console'].includes(name))
    const batchScreenshot =
      name === 'preview_screenshot' &&
      typeof input === 'object' &&
      input !== null &&
      ('url' in input || 'selector' in input || 'widths' in input || 'images' in input)
    const seconds = batchScreenshot
      ? 130
      : mayNavigate
        ? 110
        : name === 'preview_scroll'
          ? 30
          : name === 'preview_type'
            ? 17
            : name === 'preview_click' || name === 'preview_hover'
              ? 12
              : 10
    const timer = setTimeout(
      () => operation.abort(new Error(`Preview timed out after ${seconds} seconds`)),
      seconds * 1000,
    )
    try {
      return await Promise.race([
        new Promise<never>((_, reject) =>
          signal.addEventListener('abort', () => reject(signal.reason), { once: true }),
        ),
        this.run(name, input, signal),
      ])
    } catch (error) {
      if (signal.aborted) void this.resetBrowser().catch(() => {})
      return {
        content: [
          { type: 'text' as const, text: error instanceof Error ? error.message : String(error) },
        ],
        isError: true,
      }
    } finally {
      clearTimeout(timer)
      this.live?.using(false)
      this.operation = undefined
    }
  }

  private async run(name: string, input: unknown, signal: AbortSignal) {
    const text = (value: string, isError = false) => ({
      content: [{ type: 'text' as const, text: value }],
      isError,
    })
    try {
      if (name === 'preview_navigate') {
        const args = check(
          z
            .object({
              url: z.string().optional(),
              width: z.number().int().min(320).max(1920).optional(),
            })
            .strict(),
          input ?? {},
        )
        if (!args.ok) throw new Error(args.error)
        return text(JSON.stringify(await this.navigate(signal, args.data.url, args.data.width)))
      }
      if (name === 'preview_console') {
        const args = check(z.object({}).strict(), input ?? {})
        if (!args.ok) throw new Error(args.error)
        if (this.tab?.navigated) this.assertAllowed(this.tab)
        return text(this.tab?.errors.join('\n') || toolText(consoleText, 'no errors'))
      }
      if (name === 'preview_evaluate') {
        const args = check(z.object({ expression: z.string().min(1) }).strict(), input ?? {})
        if (!args.ok) throw new Error(args.error)
        const tab = this.tab
        if (!tab?.navigated) throw new Error(NO_PREVIEW_URL)
        const { page } = tab
        this.assertAllowed(tab)
        if (!localPreviewUrl(page.url())) throw new Error(toolText(evaluateText, 'localhost only'))
        const result = await page.evaluate(
          async ({ expression, origin }) => {
            if (location.origin !== origin)
              throw new Error('Preview page changed during evaluation')
            // biome-ignore lint/security/noGlobalEval: Evaluate inside the checked localhost document.
            return (JSON.stringify(await globalThis.eval(expression)) ?? 'null').slice(0, 8000)
          },
          { expression: args.data.expression, origin: new URL(page.url()).origin },
        )
        this.assertAllowed(tab)
        return text(result)
      }
      if (name === 'preview_scroll') {
        const args = check(
          z
            .object({
              selector: z.string().min(1).optional(),
              progress: z.array(z.number().min(0).max(1)).min(1).max(6),
            })
            .strict(),
          input ?? {},
        )
        if (!args.ok) throw new Error(args.error)
        if (!this.tab?.navigated) await this.navigate(signal)
        const tab = await this.open(signal)
        const { page } = tab
        return await scrollPreview(page, args.data.progress, args.data.selector, () => {
          signal.throwIfAborted()
          this.assertAllowed(tab)
        })
      }
      if (name === 'preview_screenshot') return await this.screenshot(input, signal)
      if (name === 'preview_type') {
        const args = check(
          z
            .object({
              selector: z.string().min(1),
              text: z.string(),
              submit: z.boolean().optional(),
            })
            .strict(),
          input ?? {},
        )
        if (!args.ok) throw new Error(args.error)
        const { selector, text: value, submit } = args.data
        return text(
          await this.interact(
            signal,
            toolText(typeText, 'localhost only'),
            async (page, assertLocal) => {
              const field = page.locator(selector)
              await field.fill(value, { timeout: 5000 })
              if (!submit) return
              assertLocal()
              await field.press('Enter', { timeout: 5000 })
            },
          ),
        )
      }
      const hover = name === 'preview_hover'
      const template = hover ? hoverText : clickText
      const args = check(
        z
          .object({ selector: z.string().min(1).optional(), text: z.string().min(1).optional() })
          .strict()
          .refine(
            (value) => (value.selector !== undefined) !== (value.text !== undefined),
            toolText(template, 'target'),
          ),
        input ?? {},
      )
      if (!args.ok) throw new Error(args.error)
      const { selector, text: label } = args.data
      return text(
        await this.interact(signal, toolText(template, 'localhost only'), async (page) => {
          const target =
            selector !== undefined
              ? page.locator(selector)
              : page.getByText(label ?? '', { exact: false }).first()
          await (hover ? target.hover({ timeout: 5000 }) : target.click({ timeout: 5000 }))
        }),
      )
    } catch (error) {
      return text(
        this.tab?.blocked
          ? ALLOWED_URLS_ONLY
          : error instanceof Error
            ? error.message
            : String(error),
        true,
      )
    }
  }

  /** Acts on the open local page and returns its URL once the network is quiet. */
  private async interact(
    signal: AbortSignal,
    localhostOnly: string,
    act: (page: Page, assertLocal: () => void) => Promise<void>,
  ): Promise<string> {
    if (!this.tab?.navigated) await this.navigate(signal)
    const tab = await this.open(signal)
    const { page } = tab
    const assertLocal = () => {
      signal.throwIfAborted()
      this.assertAllowed(tab)
      if (!localPreviewUrl(page.url())) throw new Error(localhostOnly)
    }
    assertLocal()
    tab.blocked = false
    await act(page, assertLocal)
    try {
      await page.waitForLoadState('networkidle', { timeout: 5000 })
    } catch (error) {
      if (!(error instanceof Error) || error.name !== 'TimeoutError') throw error
    }
    this.assertAllowed(tab)
    return page.url()
  }

  private async resetBrowser() {
    this.live?.close()
    this.live = undefined
    const browser = this.browser
    this.browser = undefined
    this.tab = undefined
    this.tabs.clear()
    this.opening = undefined
    this.siteUrl = undefined
    if (!browser) return
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      await Promise.race([
        browser.close(),
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, 2_000)
        }),
      ])
    } finally {
      clearTimeout(timer)
    }
  }

  async close() {
    this.operation?.abort(new Error('Preview session closed'))
    this.site?.close()
    await this.resetBrowser()
  }
}
