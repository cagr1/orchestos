import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { APIResponse, Browser, Page, Response as PageResponse } from 'playwright'
import { check, z } from '../boundary/index.ts'
import { launchBrowser as launchSystemBrowser } from '../browser/launch.ts'
import { localPreviewUrl, referenceUrl } from '../preview/local-url.ts'
import { validPreviewShotName } from '../preview/paths.ts'
import { toolText } from '../prompts/tool-text.ts'
import clickText from '../prompts/tools/preview_click.md' with { type: 'text' }
import consoleText from '../prompts/tools/preview_console.md' with { type: 'text' }
import evaluateText from '../prompts/tools/preview_evaluate.md' with { type: 'text' }
import navigateText from '../prompts/tools/preview_navigate.md' with { type: 'text' }
import screenshotText from '../prompts/tools/preview_screenshot.md' with { type: 'text' }
import scrollText from '../prompts/tools/preview_scroll.md' with { type: 'text' }
import { framePreviewSelector } from './preview-screenshot.ts'
import { scrollPreview } from './preview-scroll.ts'
import { PreviewSite } from './preview-site.ts'

export const PREVIEW_TOOLS = [
  'preview_navigate',
  'preview_screenshot',
  'preview_console',
  'preview_click',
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
    const page = await browser.newPage({
      viewport: { width: 1280, height: 800 },
      serviceWorkers: 'block',
    })
    return { browser, page }
  } catch (error) {
    void browser.close().catch(() => {})
    throw error
  }
}

export class PreviewSession {
  private browser?: Pick<Browser, 'close'>
  private page?: Page
  private errors: string[] = []
  private blocked = false
  private navigated = false
  private connectionRefused = false
  private projectSiteOrigin?: string
  private readonly site?: PreviewSite
  private operation?: AbortController

  constructor(
    private dir: string,
    private factory: PreviewBrowserFactory = launchBrowser,
    private options: { root?: string; task?: boolean; build?: boolean } = {},
  ) {
    if (options.root) this.site = new PreviewSite(options.root, options.build)
  }

  private record(message: string) {
    if (this.errors.length < 100) this.errors.push(message.slice(0, 500))
  }

  private async open(signal: AbortSignal): Promise<Page> {
    if (this.page) return this.page
    const { browser, page } = await this.factory()
    if (signal.aborted) {
      void browser.close().catch(() => {})
      signal.throwIfAborted()
    }
    this.browser = browser
    this.page = page
    const context = page.context()
    await context.route('**', async (route) => {
      const request = route.request()
      if (request.resourceType() !== 'document') {
        await route.continue()
        return
      }
      if (!allowedPreviewUrl(request.url())) {
        this.blocked = true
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
            this.connectionRefused = true
            await route.abort()
            return
          }
          // Playwright bajo Bun rompe `route.fetch` cuando la respuesta trae Set-Cookie: un sitio público
          // de referencia se carga sin el recorrido manual de redirecciones; lo local sigue estricto.
          if (hop === 0 && !localPreviewUrl(current) && referenceUrl(current)) {
            await route.continue()
            return
          }
          this.record(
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
      this.blocked = true
      await route.abort()
    })
    context.on('page', (popup) => {
      if (popup === page) return
      if (!allowedPreviewUrl(popup.url())) this.blocked = true
      void popup.close().catch((error: unknown) => {
        this.record(
          toolText(consoleText, 'page close', {
            error: error instanceof Error ? error.message : String(error),
          }),
        )
      })
    })
    const record = (message: string) => {
      if (this.page === page) this.record(message)
    }
    page.on('console', (message) => {
      if (message.type() === 'error' || message.type() === 'warning')
        record(`${message.type()}: ${message.text()}`)
    })
    page.on('pageerror', (error) => record(`pageerror: ${error.message}`))
    page.on('requestfailed', (request) =>
      record(`requestfailed: ${request.url()} ${request.failure()?.errorText ?? ''}`),
    )
    page.on('response', (response) => {
      if (response.status() >= 400) record(`HTTP ${response.status()}: ${response.url()}`)
    })
    page.on('request', (request) => {
      if (
        this.page === page &&
        request.isNavigationRequest() &&
        request.frame() === page.mainFrame()
      )
        this.errors = []
    })
    return page
  }

  private assertAllowed(page: Page) {
    if (this.blocked || !allowedPreviewUrl(page.url())) throw new Error(ALLOWED_URLS_ONLY)
  }

  private async navigate(
    signal: AbortSignal,
    input?: string,
    width = 1280,
    reload = false,
    saveUrl = true,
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
      const base = await this.site?.url(signal)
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
      const base = saved?.trim() || (await siteUrl())
      if (!base) throw new Error(NO_PREVIEW_URL)
      fallback = !!saved?.trim() && !!this.site
      value = projectUrl(base)
    }
    if (!value) throw new Error(NO_PREVIEW_URL)
    const localUrl = localPreviewUrl(value)
    let url = localUrl ?? referenceUrl(value)
    if (!url) throw new Error(ALLOWED_URLS_ONLY)
    signal.throwIfAborted()
    const page = await this.open(signal)
    const height = width <= 480 ? 844 : 800
    const viewport = page.viewportSize()
    if (viewport?.width !== width || viewport.height !== height)
      await page.setViewportSize({ width, height })
    // Un documento abortado deja a Chromium navegando a chrome-error:// un instante después;
    // sin esperarla, la siguiente navegación se interrumpe.
    if (this.blocked)
      await page
        .waitForURL((current) => current.protocol === 'chrome-error:', { timeout: 2_000 })
        .catch(() => {})
    signal.throwIfAborted()
    this.errors = []
    this.blocked = false
    this.navigated = false
    if (saveUrl && !useProject && localUrl && !this.options.task) {
      await mkdir(this.dir, { recursive: true })
      await writeFile(join(this.dir, 'url'), `${localUrl}\n`)
    }
    let deadline = Date.now() + (fallback ? 3_000 : 60_000)
    let response: PageResponse | null
    while (true) {
      signal.throwIfAborted()
      try {
        this.connectionRefused = false
        response = await page.goto(url, { timeout: 30_000 })
        signal.throwIfAborted()
        if (reload && !response) {
          this.assertAllowed(page)
          response = await page.reload({ timeout: 30_000 })
        }
        break
      } catch (error) {
        const refused =
          this.connectionRefused ||
          /ERR_CONNECTION_REFUSED|ECONNREFUSED|Connection refused/i.test(String(error))
        if (this.blocked || !refused) throw error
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
    this.assertAllowed(page)
    const title = await page.title()
    signal.throwIfAborted()
    this.assertAllowed(page)
    this.navigated = true
    return { title, url: page.url(), status: response?.status() ?? null }
  }

  private async capture(page: Page, fullPage: boolean, signal: AbortSignal) {
    this.assertAllowed(page)
    const limit = Promise.withResolvers<never>()
    const timer = setTimeout(() => limit.reject(new Error('Preview screenshot timed out')), 6_000)
    let bytes: Buffer
    try {
      bytes = await Promise.race([
        page.screenshot({ type: 'jpeg', quality: 80, fullPage, timeout: 5_000 }),
        limit.promise,
      ])
    } catch (error) {
      // A stalled screenshot can leave Playwright's screenshot queue stuck.
      if (
        !signal.aborted &&
        this.page === page &&
        error instanceof Error &&
        error.message === 'Preview screenshot timed out'
      )
        await this.resetBrowser().catch(() => {})
      throw error
    } finally {
      clearTimeout(timer)
    }
    signal.throwIfAborted()
    this.assertAllowed(page)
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
    const { fullPage = false, url, selector, widths } = args.data
    if (url === undefined && selector === undefined && widths === undefined) {
      if (!this.navigated) await this.navigate(signal)
      const { image, marker } = await this.capture(await this.open(signal), fullPage, signal)
      return { content: [image, marker], isError: false }
    }

    let destination = url
    let currentUrl: string | undefined
    if (destination === undefined && this.navigated && this.page) {
      this.assertAllowed(this.page)
      const current = new URL(this.page.url())
      currentUrl = current.href
      destination =
        current.origin === this.projectSiteOrigin
          ? `/.${current.pathname}${current.search}${current.hash}`
          : current.href
    }
    const content = []
    const markers = []
    for (const width of widths ?? [390, 1280]) {
      signal.throwIfAborted()
      let loadedUrl = currentUrl ?? null
      this.errors = []
      const deadline = new AbortController()
      const widthSignal = AbortSignal.any([signal, deadline.signal])
      const limit = Promise.withResolvers<never>()
      const timer = setTimeout(() => {
        const error = new Error('Preview width timed out')
        deadline.abort(error)
        limit.reject(error)
      }, 105_000)
      try {
        const { page, frame, image, marker } = await Promise.race([
          (async () => {
            const navigation = await this.navigate(
              widthSignal,
              destination,
              width,
              true,
              url !== undefined,
            )
            loadedUrl = navigation.url
            const page = await this.open(widthSignal)
            const frame = selector
              ? await framePreviewSelector(page, selector, () => {
                  widthSignal.throwIfAborted()
                  this.assertAllowed(page)
                })
              : { visible: true, clipped: false }
            return { page, frame, ...(await this.capture(page, fullPage, widthSignal)) }
          })(),
          limit.promise,
        ])
        content.push(
          {
            type: 'text' as const,
            text: JSON.stringify({ width, url: page.url(), ...frame, errors: this.errors }),
          },
          image,
        )
        markers.push(marker)
      } catch (error) {
        signal.throwIfAborted()
        const message = this.blocked
          ? ALLOWED_URLS_ONLY
          : (error instanceof Error ? error.message : String(error))
              .replace(/\n\s+at [\s\S]*$/, '')
              .replace(/^evaluate: Error: /, '')
        content.push({
          type: 'text' as const,
          text: JSON.stringify({
            width,
            url: loadedUrl,
            visible: false,
            clipped: false,
            errors: [...this.errors, message],
          }),
        })
        if (deadline.signal.aborted) await this.resetBrowser().catch(() => {})
      } finally {
        clearTimeout(timer)
      }
    }
    return { content: [...content, ...markers], isError: markers.length === 0 }
  }

  async call(name: string, input: unknown) {
    if (this.operation)
      return {
        content: [{ type: 'text' as const, text: 'Preview is busy' }],
        isError: true,
      }
    const operation = new AbortController()
    this.operation = operation
    const { signal } = operation
    const mayNavigate =
      name === 'preview_navigate' ||
      (!this.navigated && !['preview_evaluate', 'preview_console'].includes(name))
    const batchScreenshot =
      name === 'preview_screenshot' &&
      typeof input === 'object' &&
      input !== null &&
      ('url' in input || 'selector' in input || 'widths' in input)
    const seconds = batchScreenshot
      ? 130
      : mayNavigate
        ? 110
        : name === 'preview_scroll'
          ? 30
          : name === 'preview_click'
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
        if (this.navigated && this.page) this.assertAllowed(this.page)
        return text(this.errors.join('\n') || toolText(consoleText, 'no errors'))
      }
      if (name === 'preview_evaluate') {
        const args = check(z.object({ expression: z.string().min(1) }).strict(), input ?? {})
        if (!args.ok) throw new Error(args.error)
        const page = this.page
        if (!this.navigated || !page) throw new Error(NO_PREVIEW_URL)
        this.assertAllowed(page)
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
        this.assertAllowed(page)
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
        if (!this.navigated) await this.navigate(signal)
        const page = await this.open(signal)
        return await scrollPreview(page, args.data.progress, args.data.selector, () => {
          signal.throwIfAborted()
          this.assertAllowed(page)
        })
      }
      if (name === 'preview_screenshot') return await this.screenshot(input, signal)
      const args = check(
        z
          .object({ selector: z.string().min(1).optional(), text: z.string().min(1).optional() })
          .strict()
          .refine(
            (value) => (value.selector !== undefined) !== (value.text !== undefined),
            toolText(clickText, 'target'),
          ),
        input ?? {},
      )
      if (!args.ok) throw new Error(args.error)
      if (!this.navigated) await this.navigate(signal)
      const page = await this.open(signal)
      this.assertAllowed(page)
      if (!localPreviewUrl(page.url())) throw new Error(toolText(clickText, 'localhost only'))
      this.blocked = false
      const target =
        args.data.selector !== undefined
          ? page.locator(args.data.selector)
          : page.getByText(args.data.text ?? '', { exact: false }).first()
      await target.click({ timeout: 5000 })
      try {
        await page.waitForLoadState('networkidle', { timeout: 5000 })
      } catch (error) {
        if (!(error instanceof Error) || error.name !== 'TimeoutError') throw error
      }
      this.assertAllowed(page)
      return text(page.url())
    } catch (error) {
      return text(
        this.blocked ? ALLOWED_URLS_ONLY : error instanceof Error ? error.message : String(error),
        true,
      )
    }
  }

  private async resetBrowser() {
    const browser = this.browser
    this.browser = undefined
    this.page = undefined
    this.navigated = false
    this.blocked = false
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
