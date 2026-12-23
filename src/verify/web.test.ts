import { afterEach, expect, spyOn, test } from 'bun:test'
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import type { Page } from 'playwright'
import { validPreviewShotName } from '../preview/paths.ts'
import { webCriteria } from '../run/criteria.ts'
import {
  detectWeb,
  inspect,
  outputDir,
  serveStatic,
  summarize,
  taskWebPages,
  verifyWeb,
  type WebBrowser,
  type WebFindings,
  waitForVisibleContent,
} from './web.ts'

const taskPagesFixture = join(import.meta.dir, '__fixtures__', 'task-pages')

test('taskWebPages selects served HTML outputs and falls back to the root', () => {
  const serves = (path: string) => path === 'faq.html'
  expect(taskWebPages(['faq.html', 'styles.css'], serves)).toEqual(['/faq.html'])
  expect(taskWebPages(['styles.css', 'missing.html'], serves)).toEqual(['/'])
  expect(taskWebPages(['dist/faq.html', 'faq.html', '../faq.html'], serves, 'dist/')).toEqual([
    '/faq.html',
  ])
})

test('verifyWeb captures both task pages within the viewport budget and reports FAQ errors', async () => {
  const fake = fakeBrowser(14, true)
  const outDir = root()
  const result = await verifyWeb({
    root: taskPagesFixture,
    outDir,
    build: false,
    pages: ['/', '/faq.html'],
    browser: fake.browser,
  })
  expect(result.text).toContain('FAQ fixture console error')
  const shots = readdirSync(outDir)
  expect(shots.every(validPreviewShotName)).toBe(true)
  for (const width of [390, 1280]) {
    expect(shots).toContain(`${width}-01.png`)
    expect(shots).toContain(`faq-${width}-01.png`)
    expect(shots.filter((shot) => shot.includes(`${width}-`)).length).toBe(12)
  }
})

test('verifyWeb reports clicks only when inspection passes', async () => {
  const dir = root()
  writeFileSync(join(dir, 'index.html'), '<h1>Page</h1>')
  const reports: unknown[] = []
  const options = {
    root: dir,
    outDir: root(),
    build: false,
    browser: fakeBrowser(1, false, true).browser,
    onClicks: (report: unknown) => {
      reports.push(report)
    },
  }
  await verifyWeb(options)
  expect(reports).toHaveLength(1)
  const broken = await verifyWeb({
    ...options,
    onClicks: () => {
      throw new Error('report lost')
    },
  })
  expect(broken.exitCode).toBe(0)
  expect(broken.text).not.toContain('report lost')
  await verifyWeb({ ...options, browser: fakeBrowser(1, false).browser })
  expect(reports).toHaveLength(1)
})

test('a pathless DOM criterion runs on the sole task page', async () => {
  const pages = ['/faq.html']
  const result = await verifyWeb({
    root: taskPagesFixture,
    outDir: root(),
    build: false,
    browser: fakeBrowser(1, true).browser,
    pages,
    criteria: webCriteria(
      [
        { kind: 'dom', text: 'FAQ button', selector: 'button[aria-expanded]' },
        { kind: 'http', text: 'FAQ text', contains: 'Frequently asked questions' },
        { kind: 'http', text: 'Home text', path: '/', contains: 'Welcome to the home page.' },
      ],
      pages,
    ),
  })
  expect(result.text).toContain('CRITERION 1 PASS dom "button[aria-expanded]"')
  expect(result.text).toContain('CRITERION 2 PASS http "/faq.html"')
  expect(result.text).toContain('CRITERION 3 PASS http "/"')
})

const roots: string[] = []
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})
function root() {
  const dir = mkdtempSync(join(tmpdir(), 'verify-web-'))
  roots.push(dir)
  return dir
}
function manifest(dir: string, value: unknown) {
  writeFileSync(join(dir, 'package.json'), JSON.stringify(value))
}
function findings(errors: string[] = []): WebFindings {
  return {
    source: 'dist/',
    errors,
    viewports: [{ width: 1280, images: 27, links: 12, screens: 9 }],
    shots: ['1280-01.png'],
  }
}

test('detectWeb selects build before static, with the project package manager', () => {
  const dir = root()
  expect(detectWeb(dir)).toEqual({ kind: 'none' })
  writeFileSync(join(dir, 'index.html'), 'hello')
  expect(detectWeb(dir)).toEqual({ kind: 'static', dir })
  manifest(dir, { scripts: { build: '  ' } })
  expect(detectWeb(dir).kind).toBe('static')
  manifest(dir, { scripts: { build: 'vite build' } })
  writeFileSync(join(dir, 'bun.lock'), '')
  expect(detectWeb(dir)).toEqual({ kind: 'build', pm: 'bun', command: ['bun', 'run', 'build'] })
  writeFileSync(join(dir, 'package.json'), '{')
  expect(detectWeb(dir).kind).toBe('static')
})

test('detectWeb ignores a build script without any web signal', () => {
  const lib = root()
  manifest(lib, { scripts: { build: 'tsc' }, devDependencies: { typescript: '5' } })
  expect(detectWeb(lib)).toEqual({ kind: 'none' })
  const cra = root()
  manifest(cra, { scripts: { build: 'react-scripts build' } })
  mkdirSync(join(cra, 'public'))
  writeFileSync(join(cra, 'public', 'index.html'), '<div id="root"></div>')
  expect(detectWeb(cra).kind).toBe('build')
  const next = root()
  manifest(next, { scripts: { build: 'next build' }, dependencies: { next: '15' } })
  expect(detectWeb(next).kind).toBe('build')
  const webpack = root()
  manifest(webpack, {
    scripts: { build: 'webpack' },
    devDependencies: { 'html-webpack-plugin': '5' },
  })
  expect(detectWeb(webpack).kind).toBe('build')
  const built = root()
  manifest(built, { scripts: { build: 'custom' } })
  mkdirSync(join(built, 'dist'))
  writeFileSync(join(built, 'dist', 'index.html'), 'x')
  expect(detectWeb(built).kind).toBe('build')
})

test('outputDir requires index.html and prefers dist, build, out in that order', () => {
  const dir = root()
  expect(outputDir(dir)).toBeNull()
  for (const name of ['out', 'build', 'dist']) {
    mkdirSync(join(dir, name))
    expect(outputDir(dir)).toBe(
      name === 'out' ? null : join(dir, name === 'build' ? 'out' : 'build'),
    )
    writeFileSync(join(dir, name, 'index.html'), name)
    expect(outputDir(dir)).toBe(join(dir, name))
  }
})

test('serveStatic serves assets, falls back for SPA paths, and rejects absent assets and escaped paths', async () => {
  const dir = join(root(), 'site')
  mkdirSync(dir)
  const outside = root()
  writeFileSync(join(dir, 'index.html'), '<h1>Home</h1>')
  writeFileSync(join(dir, 'main.js'), 'hello')
  writeFileSync(join(outside, 'secret.txt'), 'secret')
  symlinkSync(outside, join(dir, 'outside'))
  const server = serveStatic(dir)
  try {
    expect(await (await fetch(`${server.url}/main.js`)).text()).toBe('hello')
    expect(await (await fetch(`${server.url}/about`)).text()).toBe('<h1>Home</h1>')
    for (const path of [
      '/missing.png',
      '/outside/secret.txt',
      '/%2e%2e%2fsecret.txt',
      '/..%2fsecret.txt',
    ]) {
      expect((await fetch(`${server.url}${path}`)).status).toBe(404)
    }
    // Bun normalizes raw dot segments before fetch; what matters is that a file beside the served dir never leaks.
    writeFileSync(join(dir, '..', 'parent-secret.txt'), 'secret')
    for (const path of ['/../parent-secret.txt', '/%2e%2e/parent-secret.txt']) {
      const status = await new Promise<number | undefined>((resolve, reject) => {
        const req = request(`${server.url}/`, { path }, (response) => {
          response.resume()
          resolve(response.statusCode)
        })
        req.on('error', reject)
        req.end()
      })
      expect(status).toBe(404)
    }
  } finally {
    server.stop()
  }
})

test.each([
  '390px broken image /bad.jpg',
  '1280px console: Uncaught TypeError: x is undefined',
  '390px horizontal overflow: content 512px wide in a 390px window',
  '390px blank page',
  'link #contacto has no target',
  'GET /nosotros → 404',
  '390px HTTP 404: /bad.jpg',
  '390px request failed: /bad.jpg net::ERR_FAILED',
])('summarize reports errors: %s', (error) => {
  const result = summarize(findings([error]))
  expect(result.exitCode).toBe(1)
  expect(result.text).toContain(`ERROR ${error}`)
})

test('summarize groups duplicates, limits ERROR lines, and lists stats and shots', () => {
  const result = summarize(
    findings(['same', 'same', ...Array.from({ length: 45 }, (_, i) => `error ${i}`)]),
  )
  expect(result.text).toContain('ERROR same (×2)')
  expect(result.text.split('\n').filter((line) => line.startsWith('ERROR '))).toHaveLength(40)
  expect(result.text).toContain('OK 1280px: 27 images, 12 links, 9 screens')
  expect(result.text).toContain('shots: 1280-01.png (1)')
  expect(summarize(findings()).exitCode).toBe(0)
  expect(summarize(findings()).text).toContain('verify-web: PASS')
})

test('a pathless DOM criterion passes on any task page when the task has several', async () => {
  // Prueba4 12-17: la tarea declaró faq.html y index.html (solo ganó un enlace); el botón vive en faq.html.
  const pages = ['/index.html', '/faq.html']
  const result = await verifyWeb({
    root: taskPagesFixture,
    outDir: root(),
    build: false,
    browser: fakeBrowser(1, true).browser,
    pages,
    criteria: webCriteria(
      [
        { kind: 'dom', text: 'FAQ button', selector: 'button[aria-expanded]' },
        { kind: 'dom', text: 'Missing', selector: '#missing' },
      ],
      pages,
    ),
  })
  expect(result.text).toContain('CRITERION 1 PASS dom "button[aria-expanded]"')
  expect(result.text).toContain('CRITERION 2 FAIL dom "#missing"')
  expect(result.text).toContain('(/index.html, /faq.html)')
})

function fakeBrowser(pageScreens = 1, taskFixture = false, clean = false) {
  const requests: string[] = []
  let scrolls = 0
  let closed = 0
  const createPage = (width: number) => {
    const events = new Map<string, (...args: any[]) => void>()
    let position = 0
    let body = ''
    return {
      on(event: string, listener: (...args: any[]) => void) {
        events.set(event, listener)
      },
      async goto(url: string) {
        if (taskFixture) {
          body = await (await fetch(url)).text()
          const message = body.match(/console\.error\('([^']+)'\)/)?.[1]
          if (message) events.get('console')?.({ type: () => 'error', text: () => message })
          return
        }
        if (!clean) {
          events.get('console')?.({ type: () => 'error', text: () => 'fixture error' })
          events.get('pageerror')?.(new Error('fixture exception'))
          events.get('response')?.({ url: () => `${url}/bad.jpg`, status: () => 404 })
          events.get('response')?.({
            url: () => 'https://external.test/bad.jpg',
            status: () => 404,
          })
          for (const errorText of ['net::ERR_FAILED', 'net::ERR_ABORTED']) {
            events.get('requestfailed')?.({
              url: () => `${url}/failed.jpg`,
              failure: () => ({ errorText }),
            })
          }
        }
      },
      async waitForLoadState() {
        throw new Error('networkidle timeout')
      },
      async waitForTimeout() {},
      async screenshot() {
        return Buffer.from('screenshot')
      },
      locator(selector: string) {
        return {
          first: () => ({
            async waitFor() {
              if (selector !== 'button[aria-expanded]' || !body.includes('aria-expanded='))
                throw Object.assign(new Error('not visible'), { name: 'TimeoutError' })
            },
          }),
        }
      },
      async evaluate(fn: () => unknown, distance?: number) {
        if (distance !== undefined) {
          position++
          scrolls++
          return undefined
        }
        if (String(fn).includes('scrollY')) return position >= pageScreens - 1
        return {
          brokenImages: clean ? [] : ['/broken.jpg'],
          images: 7,
          links: clean ? [] : ['/about', '/about#more', '#only', 'https://external.test/'],
          anchors: clean ? [] : ['#nope'],
          scrollWidth: clean ? width : width + 100,
          innerWidth: width,
          blank: !clean,
        }
      },
      request: {
        async get(url: string) {
          requests.push(url)
          if (taskFixture) {
            const response = await fetch(url)
            const content = await response.text()
            return { status: () => response.status, text: async () => content, async dispose() {} }
          }
          return { status: () => 404, async dispose() {} }
        },
      },
      async close() {
        closed++
      },
    }
  }
  const browser: WebBrowser = {
    async newPage(viewport) {
      return createPage(viewport.width) as unknown as Page
    },
    async close() {
      closed++
    },
  }
  return { browser, requests, closed: () => closed, scrolls: () => scrolls }
}

test('inspections run in parallel and one replacement browser serves every hang', async () => {
  let launches = 0
  const createBrowser = async (): Promise<WebBrowser> => {
    const attempt = ++launches
    const { browser } = fakeBrowser()
    let open = 0
    let release = () => {}
    const together = new Promise<void>((resolve) => {
      release = resolve
    })
    return {
      async newPage(viewport) {
        const page = await browser.newPage(viewport)
        // The first browser answers only once the four inspections are open at the same time.
        if (attempt > 1) return page
        if (++open === 4) release()
        await together
        return viewport.width === 1280
          ? Object.assign(page, { screenshot: () => new Promise<Buffer>(() => {}) })
          : page
      },
      close: () => browser.close(),
    }
  }
  const recovered: string[] = []
  const result = await inspect(
    'http://127.0.0.1:1234',
    root(),
    await createBrowser(),
    ['/a.html', '/b.html'],
    {
      timeoutMs: 100,
      replaceBrowser: createBrowser,
      recovered: (location) => recovered.push(location),
    },
  )
  expect(launches).toBe(2)
  expect(recovered).toEqual(Array(2).fill('1280px / stuck at screenshot 1'))
  expect(result.shots.map((path) => basename(path))).toEqual([
    'a-390-01.png',
    'a-1280-01.png',
    'b-390-01.png',
    'b-1280-01.png',
  ])
})

test('inspect traverses both viewports, records findings, checks unique same-origin paths only on desktop', async () => {
  const fake = fakeBrowser()
  const result = await inspect('http://127.0.0.1:1234', root(), fake.browser)
  const text = summarize(result).text
  expect(result.shots.map((path) => basename(path))).toEqual(['390-01.png', '1280-01.png'])
  expect(fake.requests).toEqual(['http://127.0.0.1:1234/about'])
  expect(text).toContain('390px broken image /broken.jpg')
  expect(text).toContain('console: fixture error')
  expect(text).toContain('console: fixture exception')
  expect(text).toContain('HTTP 404: /bad.jpg')
  expect(text).toContain('request failed: /failed.jpg net::ERR_FAILED')
  expect(text).not.toContain('ERR_ABORTED')
  expect(text).not.toContain('external.test')
  expect(text).toContain('ERROR link #nope has no target (×2)')
  expect(text).toContain('ERROR GET /about → 404')
  expect(text).toContain('390px blank page')
  expect(text).toContain('horizontal overflow')
  expect(fake.closed()).toBe(2)
})

const inspectPages = (
  patch: (attempt: number, width: number, page: Page) => void,
  pages: string[],
  pageScreens = 1,
) => {
  let launches = 0
  const createBrowser = async (): Promise<WebBrowser> => {
    const attempt = ++launches
    const { browser } = fakeBrowser(pageScreens)
    return {
      async newPage(viewport) {
        const page = await browser.newPage(viewport)
        patch(attempt, viewport.width, page)
        return page
      },
      close: () => browser.close(),
    }
  }
  return createBrowser().then((browser) =>
    inspect('http://127.0.0.1:1234', root(), browser, pages, {
      timeoutMs: 500,
      replaceBrowser: createBrowser,
    }),
  )
}
const hang = () => new Promise<Buffer>(() => {})

test('a failure of the replaced browser does not spoil the recovery', async () => {
  const result = await inspectPages(
    (attempt, width, page) => {
      if (attempt > 1) return
      if (width === 1280) throw new Error('browser crashed')
      Object.assign(page, { screenshot: hang })
    },
    ['/a.html'],
  )
  expect(result.viewports.map((view) => view.width)).toEqual([390, 1280])
})

test('a browser failure is reported without waiting for the other inspections', async () => {
  const started = performance.now()
  const run = inspectPages(
    (_, width, page) => {
      if (width === 390) throw new Error('browser crashed')
      Object.assign(page, { screenshot: hang })
    },
    ['/a.html'],
  )
  await expect(run).rejects.toThrow('browser crashed')
  expect(performance.now() - started).toBeLessThan(400)
})

test('a page that fails before its first shot leaves its share to the next one', async () => {
  const result = await inspectPages(
    (_, __, page) => {
      const goto = page.goto.bind(page)
      Object.assign(page, {
        goto: (url: string) =>
          url.endsWith('/a.html') ? Promise.reject(new Error('goto failed')) : goto(url),
      })
    },
    ['/a.html', '/b.html'],
    12,
  )
  expect(result.shots).toHaveLength(24)
})

test('no shot is requested once the twelve are taken', async () => {
  let requested = 0
  const pages = Array.from({ length: 13 }, (_, index) => `/p${index}.html`)
  const result = await inspectPages((_, __, page) => {
    Object.assign(page, {
      screenshot: async () => {
        requested++
        return Buffer.from('screenshot')
      },
    })
  }, pages)
  expect(requested).toBe(24)
  expect(result.viewports).toHaveLength(26)
})

test('verifyWeb uses injected browser and always closes it', async () => {
  const dir = root()
  writeFileSync(join(dir, 'index.html'), 'hello')
  const fake = fakeBrowser()
  const result = await verifyWeb({ root: dir, outDir: root(), build: false, browser: fake.browser })
  expect(result.exitCode).toBe(1)
  expect(result.text).toContain('broken image /broken.jpg')
  expect(fake.closed()).toBe(3)
})

test('inspect caps shots at twelve but walks to the bottom so lazy images below still load', async () => {
  const fake = fakeBrowser(20)
  const result = await inspect('http://127.0.0.1:1234', root(), fake.browser)
  expect(fake.scrolls()).toBe(38)
  expect(result.shots).toHaveLength(24)
  expect(result.shots[11]).toEndWith('390-12.png')
  expect(result.shots[23]).toEndWith('1280-12.png')
  expect(result.viewports.map((view) => view.screens)).toEqual([12, 12])
})

test('verifyWeb skips unavailable browsers and closes them', async () => {
  const dir = root()
  writeFileSync(join(dir, 'index.html'), 'hello')
  const close = async () => {}
  const browser: WebBrowser = {
    async newPage() {
      throw new Error('no Chromium')
    },
    close,
  }
  const spy = spyOn(browser, 'close')
  const result = await verifyWeb({ root: dir, outDir: root(), build: false, browser })
  expect(result).toEqual({
    exitCode: 0,
    text: 'verify-web: SKIPPED — browser unavailable: no Chromium',
  })
  expect(spy).toHaveBeenCalledTimes(1)
  spy.mockRestore()
})

test('verifyWeb gives up on a browser that never answers', async () => {
  const dir = root()
  writeFileSync(join(dir, 'index.html'), 'hello')
  const browser: WebBrowser = { newPage: () => new Promise(() => {}), close: async () => {} }
  const result = await verifyWeb({
    root: dir,
    outDir: root(),
    build: false,
    browser,
    browserTimeoutMs: 50,
  })
  expect(result.text).toContain('browser unavailable: no response')
  expect(result.text).toContain('390px / stuck at newPage')
}, 2_000)

test.each(['once', 'always', 'page error', 'error then hang'] as const)(
  'verifyWeb handles a screenshot hang (%s)',
  async (scenario) => {
    const dir = root()
    const outDir = root()
    writeFileSync(join(dir, 'index.html'), 'hello')
    const pages: number[] = []
    const closed: number[] = []
    const errors = spyOn(console, 'error').mockImplementation(() => {})
    let launches = 0
    const createBrowser = async (): Promise<WebBrowser> => {
      const attempt = ++launches
      return {
        async newPage({ width }) {
          pages.push(width)
          let shots = 0
          return {
            on(event: string, listener: (error: Error) => void) {
              if (event !== 'pageerror') return
              if (scenario === 'page error' || (scenario === 'error then hang' && width === 390))
                listener(new Error('script crashed'))
              if (width === 1280 && attempt === 1 && scenario !== 'page error')
                listener(new Error('abandoned attempt'))
            },
            async goto() {},
            async waitForLoadState() {},
            async waitForTimeout() {},
            async screenshot(options?: { path?: string }) {
              if (
                ++shots === 2 &&
                width === 1280 &&
                scenario !== 'page error' &&
                (attempt === 1 || scenario === 'always' || scenario === 'error then hang')
              )
                return new Promise(() => {})
              const data = Buffer.from(`browser ${attempt}`)
              if (options?.path) writeFileSync(options.path, data)
              return data
            },
            async evaluate(fn: () => unknown) {
              if (String(fn).includes('scrollY')) return shots >= 2
              return {
                brokenImages: [],
                images: 0,
                links: [],
                anchors: [],
                scrollWidth: width,
                innerWidth: width,
              }
            },
            async close() {},
          } as unknown as Page
        },
        async close() {
          closed.push(attempt)
          if (scenario === 'once' && attempt === 1) await new Promise(() => {})
        },
      }
    }
    try {
      const result = await verifyWeb({
        root: dir,
        outDir,
        build: false,
        browser: await createBrowser(),
        createBrowser,
        inspectionTimeoutMs: 35,
        browserTimeoutMs: 200,
        browserCloseTimeoutMs: 20,
      })
      if (scenario === 'once') {
        expect(result.exitCode).toBe(0)
        expect(result.text).toContain('verify-web: PASS')
        expect(result.text).toContain('recovered: 1280px / stuck at screenshot 2')
        expect(result.text).not.toContain('abandoned attempt')
        expect(errors).toHaveBeenCalledWith('recovered: 1280px / stuck at screenshot 2')
        expect(pages).toEqual([390, 1280, 1280])
        expect(closed).toEqual([1, 2])
        expect(readdirSync(outDir).sort()).toEqual([
          '1280-01.png',
          '1280-02.png',
          '390-01.png',
          '390-02.png',
        ])
        expect(readFileSync(join(outDir, '390-01.png'), 'utf8')).toBe('browser 1')
        expect(readFileSync(join(outDir, '1280-01.png'), 'utf8')).toBe('browser 2')
      } else if (scenario === 'error then hang') {
        expect(result.exitCode).toBe(1)
        expect(result.text).toContain('verify-web: FAIL')
        expect(result.text).toContain('script crashed')
        expect(result.text).toContain('1280px / stuck at screenshot 2')
      } else if (scenario === 'always') {
        expect(result.text).toContain('verify-web: SKIPPED')
        expect(result.text).toContain('1280px / stuck at screenshot 2')
        expect(result.text).not.toContain('recovered:')
        expect(pages).toEqual([390, 1280, 1280])
        expect(closed).toEqual([1, 2])
        expect(readdirSync(outDir).sort()).toEqual(['390-01.png', '390-02.png'])
      } else {
        expect(result.exitCode).toBe(1)
        expect(result.text).toContain('verify-web: FAIL')
        expect(result.text).toContain('script crashed')
        expect(pages).toEqual([390, 1280])
        expect(closed).toEqual([1])
      }
    } finally {
      errors.mockRestore()
    }
  },
  900,
)

test('verifyWeb skips non-web projects and diagnoses missing dependencies and build output', async () => {
  const dir = root()
  const options = { root: dir, outDir: root(), build: true }
  expect(await verifyWeb(options)).toEqual({
    exitCode: 0,
    text: 'verify-web: SKIPPED — not a web project',
  })
  manifest(dir, { scripts: { build: 'vite build' }, devDependencies: { vite: '7' } })
  expect((await verifyWeb(options)).text).toContain(
    'ERROR dependencies not installed: run npm install',
  )
  const result = await verifyWeb({ ...options, build: false })
  expect(result.exitCode).toBe(1)
  expect(result.text).toContain('ERROR build produced no index.html in dist/, build/ or out/')
})

test.each(['next', 'nuxt', '@remix-run/react', '@sveltejs/kit', 'astro'])(
  'verifyWeb skips server framework %s',
  async (framework) => {
    const dir = root()
    manifest(dir, { scripts: { build: 'build' }, dependencies: { [framework]: '1' } })
    const result = await verifyWeb({ root: dir, outDir: root(), build: false })
    expect(result.exitCode).toBe(0)
    expect(result.text).toContain(`SKIPPED — ${framework} renders on a server: not verified yet`)
  },
)

test('NORTE.2.9 a Vite project without a build script is built with vite, not served raw', () => {
  const dir = root()
  writeFileSync(join(dir, 'index.html'), '<script type="module" src="/src/main.jsx"></script>')
  manifest(dir, { devDependencies: { vite: '7' } })
  expect(detectWeb(dir)).toEqual({
    kind: 'build',
    pm: 'npm',
    command: [join(dir, 'node_modules', '.bin', 'vite'), 'build', '--outDir', 'dist'],
  })
})

test('waitForVisibleContent espera a que el texto visible aparezca y se estabilice, con tope', async () => {
  const fake = (lengths: Array<number | Error | { length: number; covered: boolean }>) => {
    let call = 0
    const waits: number[] = []
    return {
      page: {
        evaluate: async () => {
          const value = lengths[Math.min(call++, lengths.length - 1)]
          if (value instanceof Error) throw value
          const { length, covered } =
            typeof value === 'number' || value === undefined
              ? { length: value ?? 0, covered: false }
              : value
          return { text: 'x'.repeat(length), covered }
        },
        waitForTimeout: async (ms: number) => {
          waits.push(ms)
        },
      } as unknown as Pick<Page, 'evaluate' | 'waitForTimeout'>,
      calls: () => call,
      waits,
    }
  }
  // Loader: sin texto visible, luego aparece la página y se mantiene.
  const loader = fake([0, 0, 0, 1200, 1200])
  await waitForVisibleContent(loader.page, { pollMs: 10, maxMs: 1_000 })
  expect(loader.calls()).toBe(5)
  // Sin texto nunca: se rinde en el tope.
  const empty = fake([0])
  await waitForVisibleContent(empty.page, { pollMs: 10, maxMs: 50 })
  expect(empty.waits.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(60)
  // Capa fija encima con el texto ya presente: espera a que la capa se vaya.
  const overlay = fake([
    { length: 208, covered: true },
    { length: 208, covered: true },
    { length: 3200, covered: false },
    { length: 3200, covered: false },
  ])
  await waitForVisibleContent(overlay.page, { pollMs: 10, maxMs: 1_000 })
  expect(overlay.calls()).toBe(4)
  // El loader navega y destruye el contexto: se reintenta, no se rinde.
  const navigating = fake([new Error('Execution context was destroyed'), 900, 900])
  await waitForVisibleContent(navigating.page, { pollMs: 10, maxMs: 1_000 })
  expect(navigating.calls()).toBe(3)
  // Página normal: dos lecturas iguales y sigue.
  const ready = fake([800])
  await waitForVisibleContent(ready.page, { pollMs: 10 })
  expect(ready.calls()).toBe(2)
})

test('el motivo va detrás de la lista de capturas: un check solo guarda el final de su salida', () => {
  const { text } = summarize({ ...findings(['1280px blank page']), shots: ['/tmp/1280-01.png'] })
  expect(text.indexOf('ERROR 1280px blank page')).toBeGreaterThan(text.indexOf('1280-01.png'))
})

test('la portada se abre en / y no en /index.html, que con router es una ruta inexistente', () => {
  const pages = taskWebPages(
    ['index.html', 'docs/index.html', 'faq.html', 'myindex.html'],
    () => true,
  )
  expect(pages).toEqual(['/', '/docs/', '/faq.html', '/myindex.html'])
})

test('una web sin favicon.ico no da error por la petición propia del navegador', async () => {
  const dir = root()
  writeFileSync(join(dir, 'index.html'), 'hello')
  const server = serveStatic(dir)
  try {
    expect((await fetch(`${server.url}/favicon.ico`)).status).toBe(204)
    expect((await fetch(`${server.url}/logo.ico`)).status).toBe(404)
  } finally {
    server.stop()
  }
})
