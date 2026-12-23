import { expect, test } from 'bun:test'
import { EventEmitter } from 'node:events'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { BrowserContext, Page, Route } from 'playwright'
import { validPreviewShotName } from '../preview/paths.ts'
import { NO_PREVIEW_URL, PREVIEW_TOOLS, PreviewSession } from './preview.ts'
import { nearlyStill } from './preview-scroll.ts'
import { runMcpServer } from './server.ts'

class FixtureContext extends EventEmitter {
  extra?: () => FixturePage
  async newPage() {
    const page = this.extra?.() ?? new FixturePage()
    page.fixtureContext = this
    this.emit('page', page)
    return page
  }
  routeHandler?: (route: Route) => Promise<void>
  async route(_pattern: string, handler: (route: Route) => Promise<void>) {
    this.routeHandler = handler
  }
}

class FixturePage extends EventEmitter {
  current = 'about:blank'
  viewport = { width: 1280, height: 800 }
  viewportSize() {
    return this.viewport
  }
  async setViewportSize(viewport: { width: number; height: number }) {
    this.viewport = viewport
  }
  fixtureContext = new FixtureContext()
  redirects = new Map<string, string>()
  fetched: string[] = []
  fulfilled: string[] = []
  continued: string[] = []
  popup?: FixturePage
  closed = false
  openedBy: FixturePage | null = null
  async opener() {
    return this.openedBy
  }
  page() {
    return this
  }
  async addInitScript() {}
  async evaluate(): Promise<unknown> {
    return { issues: [], links: [] }
  }
  context() {
    return this.fixtureContext as unknown as BrowserContext
  }
  async close() {
    this.closed = true
  }
  clicked?: { selector?: string; text?: string; timeout: number }
  hovered?: { selector?: string; text?: string; timeout: number }
  typed: unknown[] = []
  redirectOnFill?: string
  destination?: string
  fullPage?: boolean
  async route(_pattern: string, handler: (route: Route) => Promise<void>) {
    this.fixtureContext.routeHandler = handler
  }
  async request(url: string, type = 'document'): Promise<{ status(): number } | undefined> {
    let aborted = false
    let redirected: string | undefined
    await this.fixtureContext.routeHandler?.({
      request: () => ({ resourceType: () => type, url: () => url, frame: () => this }),
      abort: async () => {
        aborted = true
      },
      continue: async () => {
        this.continued.push(url)
      },
      fetch: async (options: { url: string; maxRedirects: number }) => {
        expect(options.maxRedirects).toBe(0)
        this.fetched.push(options.url)
        const location = this.redirects.get(options.url)
        return {
          status: () => (location ? 302 : 200),
          headers: () => (location ? { location } : {}),
        }
      },
      fulfill: async (options: {
        response?: { headers(): { location?: string } }
        headers?: { location?: string }
      }) => {
        this.fulfilled.push(url)
        const location = options.response?.headers().location ?? options.headers?.location
        if (location) redirected = new URL(location, url).href
      },
    } as unknown as Route)
    if (aborted) throw new Error('aborted')
    if (redirected) return this.goto(redirected)
  }
  async goto(url: string): Promise<{ status(): number }> {
    const redirected = await this.request(url)
    if (redirected) return redirected
    this.emit('request', { isNavigationRequest: () => true, frame: () => this })
    this.current = url
    return { status: () => 200 }
  }
  mainFrame() {
    return this
  }
  url() {
    return this.current
  }
  async title() {
    return 'Fixture'
  }
  async screenshot(options: { fullPage: boolean }) {
    this.fullPage = options.fullPage
    return Buffer.from('jpeg fixture')
  }
  locator(selector: string) {
    return {
      click: async ({ timeout }: { timeout: number }) => {
        this.clicked = { selector, timeout }
        if (this.popup) this.fixtureContext.emit('page', this.popup)
        if (this.destination) await this.goto(this.destination)
      },
      hover: async ({ timeout }: { timeout: number }) => {
        this.hovered = { selector, timeout }
      },
      fill: async (value: string, { timeout }: { timeout: number }) => {
        this.typed.push({ selector, value, timeout })
        if (this.redirectOnFill) this.current = this.redirectOnFill
      },
      press: async (key: string, { timeout }: { timeout: number }) => {
        this.typed.push({ selector, key, timeout })
        if (this.destination) await this.goto(this.destination)
      },
    }
  }
  getByText(text: string, options: { exact: boolean }) {
    expect(options).toEqual({ exact: false })
    return {
      first: () => ({
        click: async ({ timeout }: { timeout: number }) => {
          this.clicked = { text, timeout }
          if (this.destination) await this.goto(this.destination)
        },
        hover: async ({ timeout }: { timeout: number }) => {
          this.hovered = { text, timeout }
        },
      }),
    }
  }
  async waitForURL() {}
  async waitForLoadState(state: string, options: { timeout: number }) {
    expect(state).toBe('networkidle')
    expect(options.timeout).toBe(5000)
  }
}

test('Preview browser is lazy, injectable, bounded and closed on stdin end', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'preview-mcp-'))
  const page = new FixturePage()
  let launched = 0
  let closed = 0
  const session = new PreviewSession(dir, async () => {
    launched++
    return {
      page: page as unknown as Page,
      browser: {
        close: async () => {
          closed++
        },
      },
    }
  })
  try {
    expect(await session.call('preview_navigate', {})).toMatchObject({
      isError: true,
      content: [{ text: NO_PREVIEW_URL }],
    })
    expect(await session.call('preview_navigate', { url: 'http://192.168.0.1' })).toMatchObject({
      isError: true,
      content: [{ text: 'The agent can open localhost URLs and public sites only' }],
    })
    expect(launched).toBe(0)
    writeFileSync(join(dir, 'url'), 'http://localhost:3000\n')
    mkdirSync(join(dir, 'shots'))
    for (let i = 0; i < 55; i++)
      writeFileSync(join(dir, 'shots', `20000101-000000-${String(i).padStart(3, '0')}.png`), 'old')
    const shot = await session.call('preview_screenshot', { fullPage: true })
    expect(shot.isError).toBe(false)
    expect(shot.content[0]).toMatchObject({
      type: 'image',
      data: Buffer.from('jpeg fixture').toString('base64'),
      mimeType: 'image/jpeg',
    })
    const marker = shot.content.find((part) => part.type === 'text')
    if (marker?.type !== 'text') throw new Error('missing screenshot marker')
    expect(marker.text).toMatch(/^preview-shot:\d{8}-\d{6}-\d{3}\.jpg$/)
    expect(
      readFileSync(join(dir, 'shots', marker.text.slice('preview-shot:'.length)), 'utf8'),
    ).toBe('jpeg fixture')
    expect(readdirSync(join(dir, 'shots'))).toHaveLength(50)
    expect(page.fullPage).toBe(true)
    expect(launched).toBe(1)
    await page.request('https://cdn.example.com/font.woff', 'font')
    expect(await session.call('preview_console', {})).toMatchObject({
      content: [{ text: 'No console errors' }],
    })
    page.emit('console', { type: () => 'log', text: () => 'ignore' })
    page.emit('pageerror', new Error('broken'))
    page.emit('requestfailed', {
      url: () => 'http://localhost/no',
      failure: () => ({ errorText: 'failure' }),
    })
    page.emit('response', { url: () => 'http://localhost/404', status: () => 404 })
    for (let i = 0; i < 110; i++)
      page.emit('console', { type: () => 'warning', text: () => 'x'.repeat(800) })
    const consoleResult = await session.call('preview_console', {})
    const output = consoleResult.content[0]
    if (output?.type !== 'text') throw new Error('missing console output')
    expect(output.text.split('\n')).toHaveLength(100)
    expect(output.text.split('\n').every((line) => line.length <= 500)).toBe(true)
    expect(output.text).toContain('HTTP 404')
    expect(output.text).toContain('pageerror: broken')
    expect(output.text).toContain('requestfailed:')
    expect(await session.call('preview_navigate', {})).toMatchObject({
      content: [
        { text: JSON.stringify({ title: 'Fixture', url: 'http://localhost:3000/', status: 200 }) },
      ],
    })
    expect(await session.call('preview_console', {})).toMatchObject({
      content: [{ text: 'No console errors' }],
    })
    expect((await session.call('preview_click', {})).isError).toBe(true)
    expect((await session.call('preview_click', { selector: 'a', text: 'go' })).isError).toBe(true)
    expect((await session.call('preview_screenshot', { fullPage: 'yes' })).isError).toBe(true)
    expect((await session.call('preview_click', { text: 'go' })).isError).toBe(false)
    expect(page.clicked).toEqual({ text: 'go', timeout: 5000 })
    page.destination = 'http://192.168.0.1'
    expect((await session.call('preview_click', { selector: 'a' })).isError).toBe(true)
    expect(page.url()).toBe('http://localhost:3000/')
    expect((await session.call('preview_screenshot', {})).isError).toBe(true)
    await runMcpServer(
      { tools: [...PREVIEW_TOOLS], root: dir, previewDir: dir, previewSession: session },
      (async function* () {
        yield ''
      })(),
      () => {},
    )
    expect(closed).toBe(1)
  } finally {
    await session.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('USO.107 hover and type act on the local page and reject bad input or destinations', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'preview-interact-'))
  const page = new FixturePage()
  const session = new PreviewSession(dir, async () => ({
    page: page as unknown as Page,
    browser: { close: async () => {} },
  }))
  const failed = async (name: string, input: unknown) => (await session.call(name, input)).isError
  try {
    writeFileSync(join(dir, 'url'), 'http://localhost:3000/\n')
    expect(await failed('preview_hover', {})).toBe(true)
    expect(await failed('preview_hover', { selector: 'a', text: 'Menu' })).toBe(true)
    expect(await failed('preview_type', { selector: '#q' })).toBe(true)
    expect(await failed('preview_type', { selector: '', text: 'corn' })).toBe(true)
    expect(page.current).toBe('about:blank')

    expect(await session.call('preview_hover', { text: 'Menu' })).toEqual({
      isError: false,
      content: [{ type: 'text', text: 'http://localhost:3000/' }],
    })
    expect(page.hovered).toEqual({ text: 'Menu', timeout: 5000 })
    expect(await failed('preview_hover', { selector: 'nav' })).toBe(false)
    expect(page.hovered).toEqual({ selector: 'nav', timeout: 5000 })
    expect(page.clicked).toBeUndefined()

    expect(await failed('preview_type', { selector: '#q', text: '' })).toBe(false)
    expect(page.typed).toEqual([{ selector: '#q', value: '', timeout: 5000 }])
    page.typed = []
    page.destination = 'http://localhost:3000/results'
    expect(
      await session.call('preview_type', { selector: '#q', text: 'corn', submit: true }),
    ).toEqual({ isError: false, content: [{ type: 'text', text: page.destination }] })
    expect(page.typed).toEqual([
      { selector: '#q', value: 'corn', timeout: 5000 },
      { selector: '#q', key: 'Enter', timeout: 5000 },
    ])
    page.destination = 'http://192.168.0.1'
    expect(await failed('preview_type', { selector: '#q', text: 'corn', submit: true })).toBe(true)
    expect(page.url()).toBe('http://localhost:3000/results')

    page.typed = []
    page.destination = undefined
    page.redirectOnFill = 'https://example.com/'
    await session.call('preview_navigate', {})
    expect(
      await session.call('preview_type', { selector: '#q', text: 'corn', submit: true }),
    ).toMatchObject({
      isError: true,
      content: [{ text: 'preview_type works only on localhost pages' }],
    })
    expect(page.typed).toEqual([{ selector: '#q', value: 'corn', timeout: 5000 }])

    page.redirectOnFill = undefined
    await session.call('preview_navigate', {})
    page.hovered = undefined
    const pending = session.call('preview_hover', { selector: 'nav' })
    await session.close()
    expect((await pending).isError).toBe(true)
    expect(page.hovered).toBeUndefined()
  } finally {
    await session.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('Preview can navigate to, capture and read the console of a public reference', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'preview-reference-'))
  const page = new FixturePage()
  const reference = 'https://example.com/reference'
  const session = new PreviewSession(dir, async () => ({
    page: page as unknown as Page,
    browser: { close: async () => {} },
  }))
  try {
    writeFileSync(join(dir, 'url'), 'http://localhost:3000/\n')
    expect(await session.call('preview_navigate', { url: reference })).toMatchObject({
      isError: false,
      content: [{ text: JSON.stringify({ title: 'Fixture', url: reference, status: 200 }) }],
    })
    expect(page.fetched).toEqual([reference])
    expect(readFileSync(join(dir, 'url'), 'utf8')).toBe('http://localhost:3000/\n')
    expect(await session.call('preview_screenshot', {})).toMatchObject({
      isError: false,
      content: [
        {
          type: 'image',
          data: Buffer.from('jpeg fixture').toString('base64'),
          mimeType: 'image/jpeg',
        },
        { type: 'text', text: expect.stringMatching(/^preview-shot:/) },
      ],
    })
    page.emit('pageerror', new Error('reference error'))
    expect(await session.call('preview_console', {})).toMatchObject({
      isError: false,
      content: [{ text: 'pageerror: reference error' }],
    })
    expect(await session.call('preview_click', { selector: 'a' })).toMatchObject({
      isError: true,
      content: [{ text: 'preview_click works only on localhost pages' }],
    })
    expect(page.clicked).toBeUndefined()
    expect(await session.call('preview_hover', { selector: 'a' })).toMatchObject({
      isError: true,
      content: [{ text: 'preview_hover works only on localhost pages' }],
    })
    expect(page.hovered).toBeUndefined()
    expect(await session.call('preview_type', { selector: '#q', text: 'corn' })).toMatchObject({
      isError: true,
      content: [{ text: 'preview_type works only on localhost pages' }],
    })
    expect(page.typed).toEqual([])
  } finally {
    await session.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

for (const [start, destination, blocked] of [
  ['http://localhost:3000/', '/next', false],
  ['http://localhost:3000/', 'https://example.com/reference', false],
  ['https://example.com/', 'http://192.168.0.1/private', true],
] as const) {
  test(`Preview checks redirect before fulfilling: ${destination}`, async () => {
    const page = new FixturePage()
    page.redirects.set(start, destination)
    const dir = mkdtempSync(join(tmpdir(), 'preview-boundary-'))
    const session = new PreviewSession(dir, async () => ({
      page: page as unknown as Page,
      browser: { close: async () => {} },
    }))
    try {
      const result = await session.call('preview_navigate', { url: start })
      if (blocked) {
        expect(result).toMatchObject({
          isError: true,
          content: [
            { type: 'text', text: 'The agent can open localhost URLs and public sites only' },
          ],
        })
        expect(page.fetched).toEqual([start])
        expect(page.fulfilled).toEqual([])
        expect(page.url()).toBe('about:blank')
      } else {
        expect(result.isError).toBe(false)
        const final = new URL(destination, start).href
        // La cadena se comprueba entera antes de entregar la redirección; el fixture vuelve a pasar
        // el destino por la ruta (Chromium real no lo hace).
        expect(page.fetched).toEqual([start, final, final])
        expect(page.fulfilled).toEqual([start, final])
        expect(page.url()).toBe(final)
        await page.request('https://cdn.example.com/font.woff', 'font')
        expect(page.continued).toEqual(['https://cdn.example.com/font.woff'])
      }
    } finally {
      await session.close()
      rmSync(dir, { recursive: true, force: true })
    }
  })
}

for (const [destination, blocked] of [
  ['http://192.168.0.1/', true],
  ['https://example.com/', false],
  ['http://localhost:3000/popup', false],
] as const) {
  test(`Preview closes new pages and keeps the original: ${destination}`, async () => {
    const page = new FixturePage()
    const popup = new FixturePage()
    popup.current = destination
    page.popup = popup
    const dir = mkdtempSync(join(tmpdir(), 'preview-boundary-'))
    const session = new PreviewSession(dir, async () => ({
      page: page as unknown as Page,
      browser: { close: async () => {} },
    }))
    try {
      await session.call('preview_navigate', { url: 'http://localhost:3000/' })
      // A popup's initial document must also encounter the context interceptor.
      popup.fixtureContext = page.fixtureContext
      if (blocked) {
        await expect(popup.request(destination)).rejects.toThrow('aborted')
        await session.call('preview_navigate', { url: 'http://localhost:3000/' })
      }
      const result = await session.call('preview_click', { selector: 'a' })
      expect(popup.closed).toBe(true)
      expect(result.isError).toBe(blocked)
      if (result.isError)
        expect(result.content).toEqual([
          { type: 'text', text: 'The agent can open localhost URLs and public sites only' },
        ])
      expect(page.url()).toBe('http://localhost:3000/')
      expect(page.closed).toBe(false)
    } finally {
      await session.close()
      rmSync(dir, { recursive: true, force: true })
    }
  })
}

test('preview_navigate retries connection refused and persists an explicit local URL', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'preview-retry-'))
  const page = new FixturePage()
  let attempts = 0
  const goto = page.goto.bind(page)
  page.goto = async (url: string) => {
    if (++attempts === 1) throw new Error('net::ERR_CONNECTION_REFUSED')
    return goto(url)
  }
  const session = new PreviewSession(dir, async () => ({
    page: page as unknown as Page,
    browser: { close: async () => {} },
  }))
  try {
    const result = await session.call('preview_navigate', { url: 'http://localhost:5173' })
    expect(result.isError).toBe(false)
    expect(attempts).toBe(2)
    expect(readFileSync(join(dir, 'url'), 'utf8')).toBe('http://localhost:5173/\n')
    const rejected = await session.call('preview_navigate', { url: 'http://192.168.0.1' })
    expect(rejected.isError).toBe(true)
    expect(attempts).toBe(2)
  } finally {
    await session.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('NORTE.2.16 rejects evaluation on a public page before executing JavaScript', async () => {
  const page = new FixturePage()
  const session = new PreviewSession('/unused', async () => ({
    page: page as unknown as Page,
    browser: { close: async () => {} },
  }))
  try {
    expect((await session.call('preview_navigate', { url: 'https://example.com/' })).isError).toBe(
      false,
    )
    const result = await session.call('preview_evaluate', { expression: 'document.title' })
    expect(result).toMatchObject({
      isError: true,
      content: [{ type: 'text', text: 'Evaluation is available on localhost pages only' }],
    })
  } finally {
    await session.close()
  }
})

test('NORTE.2.16 routes use the saved localhost origin and accept a mobile viewport', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'preview-route-'))
  const page = Object.assign(new FixturePage(), {
    setViewportSize: async (viewport: { width: number; height: number }) => {
      expect(viewport).toEqual({ width: 400, height: 844 })
    },
  })
  const session = new PreviewSession(dir, async () => ({
    page: page as unknown as Page,
    browser: { close: async () => {} },
  }))
  try {
    writeFileSync(join(dir, 'url'), 'http://localhost:5173/home\n')
    expect(await session.call('preview_navigate', { url: '/menu', width: 400 })).toMatchObject({
      isError: false,
      content: [
        {
          type: 'text',
          text: JSON.stringify({
            title: 'Fixture',
            url: 'http://localhost:5173/menu',
            status: 200,
          }),
        },
      ],
    })
    expect(readFileSync(join(dir, 'url'), 'utf8')).toBe('http://localhost:5173/home\n')
  } finally {
    await session.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('NORTE.2.16 rejects malformed scroll progress without opening the browser', async () => {
  const session = new PreviewSession('/unused', async () => {
    throw new Error('Browser must stay closed')
  })
  for (const progress of [[], [-0.1], [1.1], [0, 0, 0, 0, 0, 0, 0]]) {
    const result = await session.call('preview_scroll', { progress })
    expect(result.isError).toBe(true)
    expect(result.content[0]).not.toMatchObject({ text: 'Browser must stay closed' })
  }
})

test('NORTE.2.16 gives a clear error when the task has no site', async () => {
  const root = mkdtempSync(join(tmpdir(), 'preview-no-web-'))
  const session = new PreviewSession(root, undefined, { root, task: true })
  try {
    expect(await session.call('preview_navigate', {})).toEqual({
      isError: true,
      content: [{ type: 'text', text: 'No website found in the project' }],
    })
  } finally {
    await session.close()
    rmSync(root, { recursive: true, force: true })
  }
})

test('Preview scrolls a public reference and restricts arbitrary evaluation to localhost', async () => {
  let y = 0
  const deltas: number[] = []
  const page = Object.assign(new FixturePage(), {
    evaluate: async () => ({ y, start: 200, end: 2200, transforms: [], x: 640, centerY: 400 }),
    mouse: {
      move: async () => {},
      wheel: async (_x: number, delta: number) => {
        deltas.push(delta)
        y += delta
      },
    },
  })
  const session = new PreviewSession(
    '/unused',
    async () => ({
      page: page as unknown as Page,
      browser: { close: async () => {} },
    }),
    { task: true },
  )
  try {
    const navigation = await session.call('preview_navigate', {
      url: 'https://example.com/reference',
    })
    expect(navigation.isError).toBe(false)
    expect(await session.call('preview_evaluate', { expression: 'document.title' })).toMatchObject({
      isError: true,
      content: [{ text: 'Evaluation is available on localhost pages only' }],
    })
    const result = await session.call('preview_scroll', {
      selector: '#scene',
      progress: [0, 0.5, 1],
    })
    expect(result.isError).toBe(false)
    expect(deltas).toEqual([200, 1000, 1000])
    expect(result.content).toEqual(
      [0, 0.5, 1].flatMap((progress) => [
        { type: 'text', text: JSON.stringify({ progress }) },
        {
          type: 'image',
          data: Buffer.from('jpeg fixture').toString('base64'),
          mimeType: 'image/jpeg',
        },
      ]),
    )
  } finally {
    await session.close()
  }
})

test('NORTE.2.16 warns when the wheel never reaches the requested point', async () => {
  const page = Object.assign(new FixturePage(), {
    evaluate: async () => ({ y: 0, start: 0, end: 2000, transforms: [], x: 640, centerY: 400 }),
    mouse: { move: async () => {}, wheel: async () => {} },
  })
  const session = new PreviewSession(
    '/unused',
    async () => ({ page: page as unknown as Page, browser: { close: async () => {} } }),
    { task: true },
  )
  try {
    await session.call('preview_navigate', { url: 'http://localhost:5173/' })
    const result = await session.call('preview_scroll', { progress: [0.5] })
    expect(result.content[0]).toMatchObject({
      text: expect.stringContaining('did not reach the requested progress'),
    })
  } finally {
    await session.close()
  }
})

test('NORTE.2.16 a read-only turn never runs the project build', async () => {
  const root = mkdtempSync(join(tmpdir(), 'preview-readonly-'))
  writeFileSync(
    join(root, 'package.json'),
    JSON.stringify({ scripts: { build: 'touch built' }, devDependencies: { vite: '1' } }),
  )
  const session = new PreviewSession(join(root, '.preview'), undefined, { root })
  try {
    const result = await session.call('preview_navigate', {})
    expect(result.isError).toBe(true)
    expect(result.content[0]).toMatchObject({ text: expect.stringContaining('read-only') })
    expect(existsSync(join(root, 'built'))).toBe(false)
  } finally {
    await session.close()
    rmSync(root, { recursive: true, force: true })
  }
})

test('NORTE.2.16 a static project opens its own folder, not the saved port of another server', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'preview-own-'))
  const root = join(dir, 'site')
  mkdirSync(root)
  writeFileSync(join(root, 'index.html'), '<title>Mine</title>')
  writeFileSync(join(dir, 'url'), 'http://localhost:5173/')
  const visited: string[] = []
  const page = new FixturePage()
  const goto = page.goto.bind(page)
  page.goto = async (url: string) => {
    visited.push(url)
    return goto(url)
  }
  const session = new PreviewSession(
    dir,
    async () => ({ page: page as unknown as Page, browser: { close: async () => {} } }),
    { root },
  )
  try {
    expect((await session.call('preview_navigate', {})).isError).toBe(false)
    expect(visited).toHaveLength(1)
    expect(visited[0]).not.toContain(':5173')
  } finally {
    await session.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('NORTE.2.16 a dead saved URL falls back to the project build within seconds', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'preview-dead-'))
  const root = join(dir, 'app')
  mkdirSync(join(root, 'dist'), { recursive: true })
  writeFileSync(join(root, 'dist', 'index.html'), '<title>Built</title>')
  writeFileSync(
    join(root, 'package.json'),
    JSON.stringify({ scripts: { build: 'vite build' }, devDependencies: { vite: '1' } }),
  )
  writeFileSync(join(dir, 'url'), 'http://localhost:5173/')
  const page = new FixturePage()
  const goto = page.goto.bind(page)
  page.goto = async (url: string) => {
    if (url.includes(':5173')) throw new Error('net::ERR_CONNECTION_REFUSED')
    return goto(url)
  }
  const session = new PreviewSession(
    dir,
    async () => ({ page: page as unknown as Page, browser: { close: async () => {} } }),
    { root },
  )
  try {
    const start = Date.now()
    expect((await session.call('preview_navigate', {})).isError).toBe(false)
    expect(Date.now() - start).toBeLessThan(5_000)
  } finally {
    await session.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('NORTE.2.16 a project with its own dev server keeps the saved URL', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'preview-parcel-'))
  writeFileSync(join(dir, 'index.html'), '<script type="module" src="src.ts"></script>')
  writeFileSync(
    join(dir, 'package.json'),
    JSON.stringify({ scripts: { dev: 'parcel index.html' } }),
  )
  writeFileSync(join(dir, 'url'), 'http://localhost:5173/')
  const page = new FixturePage()
  const session = new PreviewSession(
    dir,
    async () => ({ page: page as unknown as Page, browser: { close: async () => {} } }),
    { root: dir },
  )
  try {
    const result = await session.call('preview_navigate', {})
    expect(result.content[0]).toMatchObject({ text: expect.stringContaining('localhost:5173') })
  } finally {
    await session.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

function screenshotReports(result: Awaited<ReturnType<PreviewSession['call']>>) {
  return result.content.flatMap((part) =>
    part.type === 'text' && part.text.startsWith('{') ? [JSON.parse(part.text)] : [],
  )
}

test('screenshot reloads the current route by width, isolates errors, and keeps partial results', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'preview-widths-'))
  const loads: number[] = []
  const widthPage = () => {
    const page = new FixturePage()
    const goto = page.goto.bind(page)
    page.goto = async (url) => {
      const { width } = page.viewport
      loads.push(width)
      if (width === 400) throw new Error('mobile failed')
      const response = await goto(url)
      page.emit('pageerror', new Error(`console at ${width}`))
      return response
    }
    return page
  }
  const page = widthPage()
  page.fixtureContext.extra = widthPage
  const session = new PreviewSession(dir, async () => ({
    page: page as unknown as Page,
    browser: { close: async () => {} },
  }))
  const url = 'http://localhost:3000/menu?lang=en#lunch'
  try {
    const first = await session.call('preview_screenshot', { url })
    expect(first.isError).toBe(false)
    expect(screenshotReports(first)).toEqual(
      [390, 1280].map((width) => ({
        width,
        url,
        visible: true,
        clipped: false,
        issues: [],
        errors: [`pageerror: console at ${width}`],
      })),
    )
    expect(first.content.filter((part) => part.type === 'image')).toHaveLength(2)
    expect((await session.call('preview_screenshot', {})).isError).toBe(false)
    expect(loads.toSorted((left, right) => left - right)).toEqual([390, 1280])
    expect(page.viewport.width).toBe(1280)
    const partial = await session.call('preview_screenshot', { widths: [400, 1280] })
    expect(partial.isError).toBe(false)
    expect(screenshotReports(partial)).toEqual([
      { width: 400, url, visible: false, clipped: false, errors: ['mobile failed'] },
      {
        width: 1280,
        url,
        visible: true,
        clipped: false,
        issues: [],
        errors: ['pageerror: console at 1280'],
      },
    ])
    expect(partial.content.filter((part) => part.type === 'image')).toHaveLength(1)
    const report = await session.call('preview_screenshot', { images: false })
    expect(report.isError).toBe(false)
    expect(screenshotReports(report)).toHaveLength(2)
    expect(report.content.filter((part) => part.type === 'image')).toHaveLength(0)
    expect((await session.call('preview_screenshot', { widths: [400] })).isError).toBe(true)
    const invalid = await session.call('preview_screenshot', { fullPage: true, selector: '#scene' })
    expect(invalid.isError).toBe(true)
    expect(invalid.content[0]).toMatchObject({ text: expect.stringMatching(/fullPage.*selector/) })
    for (const widths of [[], [390, 1280, 500, 800], [319], [1921], [390.5]]) {
      expect((await session.call('preview_screenshot', { widths })).isError).toBe(true)
    }
  } finally {
    await session.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('widths load together, and a blocked width leaves the other one intact', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'preview-parallel-'))
  const url = 'http://localhost:3000/'
  const both = Promise.withResolvers<void>()
  const extras: FixturePage[] = []
  let loading = 0
  const together = (page: FixturePage) => {
    const goto = page.goto.bind(page)
    page.goto = async (target) => {
      if (++loading === 2) both.resolve()
      await both.promise
      return goto(target)
    }
    return page
  }
  const page = together(new FixturePage())
  page.fixtureContext.extra = () => {
    const extra = together(new FixturePage())
    extra.redirects.set(url, 'http://192.168.0.1/private')
    extras.push(extra)
    return extra
  }
  const session = new PreviewSession(dir, async () => ({
    page: page as unknown as Page,
    browser: { close: async () => {} },
  }))
  try {
    const result = await session.call('preview_screenshot', { url })
    expect(result.isError).toBe(false)
    expect(screenshotReports(result)).toEqual([
      {
        width: 390,
        url: null,
        visible: false,
        clipped: false,
        errors: ['The agent can open localhost URLs and public sites only'],
      },
      { width: 1280, url, visible: true, clipped: false, issues: [], errors: [] },
    ])
    expect(extras.map((extra) => extra.closed)).toEqual([true])
    expect(page.closed).toBe(false)
    page.redirects.set(url, 'http://192.168.0.1/private')
    const blocked = await session.call('preview_screenshot', { url })
    expect(blocked.isError).toBe(true)
    expect(screenshotReports(blocked).map(({ errors }) => errors)).toEqual([
      ['The agent can open localhost URLs and public sites only'],
      ['The agent can open localhost URLs and public sites only'],
    ])
  } finally {
    await session.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a popup blocked before it has a page only fails the width that opened it', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'preview-popup-'))
  const url = 'http://localhost:3000/'
  const forbidden = 'http://192.168.0.1/private'
  const page = new FixturePage()
  page.fixtureContext.extra = () => {
    const extra = new FixturePage()
    const goto = extra.goto.bind(extra)
    extra.goto = async (target) => {
      const response = await goto(target)
      const popup = new FixturePage()
      popup.openedBy = extra
      popup.current = forbidden
      popup.fixtureContext = extra.fixtureContext
      popup.page = () => {
        throw new Error('Frame for this navigation request is not available')
      }
      await expect(popup.request(forbidden)).rejects.toThrow('aborted')
      extra.fixtureContext.emit('page', popup)
      return response
    }
    return extra
  }
  const session = new PreviewSession(dir, async () => ({
    page: page as unknown as Page,
    browser: { close: async () => {} },
  }))
  try {
    const result = await session.call('preview_screenshot', { url })
    expect(screenshotReports(result).map(({ visible }) => visible)).toEqual([false, true])
  } finally {
    await session.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a retry after closing does not inherit the cancelled build', async () => {
  const first = Promise.withResolvers<string>()
  const started = Promise.withResolvers<void>()
  let calls = 0
  const session = new PreviewSession(
    '/unused',
    async () => {
      throw new Error('browser reached')
    },
    { task: true },
  )
  Object.assign(session, {
    site: {
      url: async () => {
        if (++calls > 1) return 'http://localhost:3000/'
        started.resolve()
        return first.promise
      },
      close() {},
    },
  })
  const cancelled = session.call('preview_navigate', {})
  await started.promise
  await session.close()
  await cancelled
  const retry = session.call('preview_navigate', {})
  first.reject(new Error('first build aborted'))
  expect((await retry).content).toEqual([{ type: 'text', text: 'browser reached' }])
  expect(calls).toBe(2)
})

test('the page is still within 1 px, but not while it fades, grows or drifts', () => {
  const state = (y: number, transform = 'none', opacity = '1') => ({
    y,
    x: 0,
    centerY: 0,
    pixels: [10, y],
    transforms: [opacity, transform],
  })
  expect(nearlyStill(state(100), state(101))).toBe(true)
  expect(nearlyStill(state(100), state(101.5))).toBe(false)
  expect(nearlyStill(state(0, 'none', '0.9'), state(0, 'none', '0.95'))).toBe(false)
  const matrix = (scale: number, x: number) => state(0, `matrix(${scale}, 0, 0, ${scale}, ${x}, 0)`)
  expect(nearlyStill(matrix(1, 20), matrix(1.005, 20.8))).toBe(true)
  expect(nearlyStill(matrix(1, 20), matrix(1.05, 20))).toBe(false)
  expect(nearlyStill(matrix(1, 20), matrix(1, 22))).toBe(false)
  expect(nearlyStill(state(0), matrix(1, 0))).toBe(false)
  const scaled = (scale: number) => state(0, `matrix(1, 0, 0, 1, 0, 0) none none ${scale}`)
  expect(nearlyStill(scaled(1), scaled(1.6))).toBe(false)
})

test('Preview shot names accept JPEG and legacy PNG', () => {
  expect(validPreviewShotName('shot.jpg')).toBe(true)
  expect(validPreviewShotName('shot.png')).toBe(true)
  expect(validPreviewShotName('../shot.jpg')).toBe(false)
})

test('selector screenshots wait for coverage to clear and stop at the first complete pin position', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'preview-wheel-'))
  let y = 0
  let reads = 0
  const deltas: number[] = []
  const page = Object.assign(new FixturePage(), {
    evaluate: async (_read: unknown, selector: string) => {
      if (selector === '#missing') throw new Error('No element matches #missing')
      const pinned = selector === '#pinned'
      const opacity = pinned && y < 400 ? 0 : 1
      const clear = ++reads < 5 || opacity === 0 ? 0 : 5
      return {
        y,
        x: 640,
        centerY: 400,
        start: pinned ? 200 : 100,
        end: pinned ? 1200 : 100,
        pinned,
        visible: clear > 0,
        clipped: clear < 5,
        opacity,
        coverage: 1,
        clear,
        score: (clear / 5) * opacity,
        matches: 1,
        transforms: [String(clear)],
      }
    },
    mouse: {
      move: async () => {},
      wheel: async (_x: number, delta: number) => {
        deltas.push(delta)
        y += delta
      },
    },
  })
  const session = new PreviewSession(dir, async () => ({
    page: page as unknown as Page,
    browser: { close: async () => {} },
  }))
  try {
    const ordinary = await session.call('preview_screenshot', {
      url: 'http://localhost:3000/',
      selector: '#ordinary',
      widths: [1280],
    })
    expect(screenshotReports(ordinary)).toMatchObject([
      { visible: true, clipped: false, matches: 1 },
    ])
    expect(reads).toBeGreaterThan(5)
    const pinned = await session.call('preview_screenshot', { selector: '#pinned', widths: [1280] })
    expect(screenshotReports(pinned)).toMatchObject([
      { visible: true, clipped: false, progress: 0.2 },
    ])
    expect(deltas).toEqual([100, 100, 200])
    const missing = await session.call('preview_screenshot', {
      selector: '#missing',
      widths: [1280],
    })
    expect(missing.isError).toBe(true)
    expect(screenshotReports(missing)[0].errors).toEqual(['No element matches #missing'])
  } finally {
    await session.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

// Real browser: skipped in CI, where Chromium under Bun can hang.
test.skipIf(process.env.ORCHESTOS_PREVIEW_LIVE !== '1')(
  'screenshot reloads saved CSS, waits for a curtain and finds a visible pinned scene',
  async () => {
    const dir = mkdtempSync(join(tmpdir(), 'preview-scene-'))
    const root = join(dir, 'site')
    mkdirSync(root)
    writeFileSync(
      join(root, 'index.html'),
      `
    <link rel="stylesheet" href="/scene.css">
    <div id="curtain" style="position:fixed;inset:0;background:white;z-index:2"></div>
    <div style="height:1000px"></div>
    <div id="ordinary">Ordinary</div>
    <button id="pill" style="border-radius:99px;padding:20px 60px">Pill</button>
    <div class="pin-spacer" style="height:2000px">
      <div id="pinned" style="position:sticky;top:100px;opacity:0">Pinned</div>
    </div>
    <script>
      setTimeout(() => document.querySelector('#curtain').remove(), 600)
      addEventListener('scroll', () => {
        document.querySelector('#pinned').style.opacity = scrollY > 1300 && scrollY < 2000 ? 1 : 0
      })
    </script>
  `,
    )
    const css = join(root, 'scene.css')
    writeFileSync(css, '#ordinary { color: red }')
    const session = new PreviewSession(dir, undefined, { root, task: true })
    try {
      const initial = await session.call('preview_navigate', { url: '/index.html?edit=yes#scene' })
      if (initial.isError) throw new Error(JSON.stringify(initial.content))
      writeFileSync(css, '#ordinary { color: blue }')
      const ordinary = await session.call('preview_screenshot', {
        selector: '#ordinary',
        widths: [390],
      })
      expect(screenshotReports(ordinary)).toMatchObject([
        {
          width: 390,
          url: expect.stringContaining('/index.html?edit=yes#scene'),
          visible: true,
          clipped: false,
          matches: 1,
        },
      ])
      expect(
        (
          await session.call('preview_evaluate', {
            expression: "getComputedStyle(document.querySelector('#ordinary')).color",
          })
        ).content,
      ).toEqual([{ type: 'text', text: '"rgb(0, 0, 255)"' }])
      const pill = await session.call('preview_screenshot', { selector: '#pill', widths: [390] })
      expect(screenshotReports(pill)).toMatchObject([{ visible: true, clipped: false }])
      const pinned = await session.call('preview_screenshot', {
        selector: '#pinned',
        widths: [1280],
      })
      expect(screenshotReports(pinned)).toMatchObject([
        { visible: true, clipped: false, progress: expect.any(Number) },
      ])
      const missing = await session.call('preview_screenshot', {
        selector: '#missing',
        widths: [390],
      })
      expect(missing.isError).toBe(true)
      expect(screenshotReports(missing)[0].errors).toContain('No element matches #missing')
    } finally {
      await session.close()
      rmSync(dir, { recursive: true, force: true })
    }
  },
  25_000,
)
