import { afterEach, expect, spyOn, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from 'playwright'
import {
  detectWeb,
  inspect,
  outputDir,
  serveStatic,
  summarize,
  verifyWeb,
  type WebBrowser,
  type WebFindings,
} from './web.ts'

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

function fakeBrowser(pageScreens = 1) {
  const events = new Map<string, (...args: any[]) => void>()
  const requests: string[] = []
  const screenshots: string[] = []
  let position = 0
  let scrolls = 0
  let width = 0
  let closed = 0
  const page = {
    on(event: string, listener: (...args: any[]) => void) {
      events.set(event, listener)
    },
    async goto(url: string) {
      events.get('console')?.({ type: () => 'error', text: () => 'fixture error' })
      events.get('pageerror')?.(new Error('fixture exception'))
      events.get('response')?.({ url: () => `${url}/bad.jpg`, status: () => 404 })
      events.get('response')?.({ url: () => 'https://external.test/bad.jpg', status: () => 404 })
      for (const errorText of ['net::ERR_FAILED', 'net::ERR_ABORTED']) {
        events.get('requestfailed')?.({
          url: () => `${url}/failed.jpg`,
          failure: () => ({ errorText }),
        })
      }
    },
    async waitForLoadState() {
      throw new Error('networkidle timeout')
    },
    async waitForTimeout() {},
    async screenshot({ path }: { path: string }) {
      screenshots.push(path)
    },
    async evaluate(fn: () => unknown, distance?: number) {
      if (distance !== undefined) {
        position++
        scrolls++
        return undefined
      }
      if (String(fn).includes('scrollY')) return position >= pageScreens - 1
      return {
        brokenImages: ['/broken.jpg'],
        images: 7,
        links: ['/about', '/about#more', '#only', 'https://external.test/'],
        anchors: ['#nope'],
        scrollWidth: width + 100,
        innerWidth: width,
        blank: true,
      }
    },
    request: {
      async get(url: string) {
        requests.push(url)
        return { status: () => 404, async dispose() {} }
      },
    },
    async close() {
      closed++
    },
  }
  const browser: WebBrowser = {
    async newPage(viewport) {
      position = 0
      width = viewport.width
      return page as unknown as Page
    },
    async close() {
      closed++
    },
  }
  return { browser, requests, screenshots, closed: () => closed, scrolls: () => scrolls }
}

test('inspect traverses both viewports, records findings, checks unique same-origin paths only on desktop', async () => {
  const fake = fakeBrowser()
  const result = await inspect('http://127.0.0.1:1234', root(), fake.browser)
  const text = summarize(result).text
  expect(fake.screenshots.map((path) => path.split('/').pop())).toEqual([
    '390-01.png',
    '1280-01.png',
  ])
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
