import { afterEach, expect, test } from 'bun:test'
import { Script } from 'node:vm'
import {
  isProjectPreviewProxy,
  projectPreviewProxy,
  startPreviewProxy,
  stopProjectPreviewProxies,
} from './proxy'

const stops: (() => void)[] = []
afterEach(() => {
  for (const stop of stops.splice(0)) stop()
})

test('proxy injects HTML, preserves assets and requests, and removes framing restrictions', async () => {
  const target = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    async fetch(req) {
      const path = new URL(req.url).pathname
      if (path === '/echo')
        return new Response(
          `${req.method}:${new URL(req.url).search}:${await req.text()}:${req.headers.get('accept-encoding')}`,
        )
      return new Response(
        path === '/nohead'
          ? '<main>Hello</main>'
          : path === '/asset' || path === '/script'
            ? 'body{}'
            : '<head></head><h1>Hello</h1>',
        {
          headers: {
            'content-type':
              path === '/asset' ? 'text/css' : path === '/script' ? 'text/javascript' : 'text/html',
            'x-frame-options': 'DENY',
            'content-security-policy': "default-src 'self'; frame-ancestors 'none'; img-src *",
          },
        },
      )
    },
  })
  stops.push(() => target.stop(true))
  const proxy = await startPreviewProxy(target.url.href)
  stops.push(proxy.stop)
  for (const path of ['/', '/nohead']) {
    const response = await fetch(new URL(path, proxy.url))
    const html = await response.text()
    expect(html.match(/<script src="\/__orchestos\/picker.js"><\/script>/g)).toHaveLength(1)
    expect(response.headers.get('x-frame-options')).toBeNull()
    expect(response.headers.get('content-security-policy')).toBe("default-src 'self'; img-src *")
  }
  expect(await (await fetch(new URL('/asset', proxy.url))).text()).toBe('body{}')
  expect(await (await fetch(new URL('/script', proxy.url))).text()).toBe('body{}')
  const script = await fetch(new URL('/__orchestos/picker.js', proxy.url))
  expect(script.headers.get('content-type')).toContain('text/javascript')
  const source = await script.text()
  expect(source).toContain('orchestos:pick')
  expect(() => new Script(source)).not.toThrow()
  expect(
    await (await fetch(new URL('/echo?q=1', proxy.url), { method: 'POST', body: 'hello' })).text(),
  ).toBe('POST:?q=1:hello:identity')
})

test('proxy rejects nonlocal targets', async () => {
  await expect(startPreviewProxy('https://example.com')).rejects.toThrow()
})

test('proxy distinguishes a stopped target from an upstream 502', async () => {
  const target = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch: () =>
      new Response('upstream error', {
        status: 502,
        headers: { 'x-orchestos-preview-unavailable': '1' },
      }),
  })
  const proxy = await startPreviewProxy(target.url.href)
  stops.push(proxy.stop, () => target.stop(true))
  const upstream = await fetch(proxy.url)
  expect(upstream.status).toBe(502)
  expect(upstream.headers.get('x-orchestos-preview-unavailable')).toBeNull()
  expect(await upstream.text()).toBe('upstream error')

  target.stop(true)
  const stopped = await fetch(proxy.url)
  expect(stopped.status).toBe(502)
  expect(await stopped.text()).toBe('Preview target unavailable')
  expect(stopped.headers.get('x-orchestos-preview-unavailable')).toBe('1')

  const frame = await fetch(`${proxy.url}/shop?q=1`, {
    headers: { 'sec-fetch-dest': 'iframe' },
  })
  expect(frame.status).toBe(502)
  expect(frame.headers.get('x-orchestos-preview-unavailable')).toBe('1')
  const script = (await frame.text()).match(/<script>([\s\S]*)<\/script>/)?.[1]
  if (!script) throw new Error('Missing unavailable notification')
  const href = `${proxy.url}/shop?q=1#cart`
  const messages: unknown[] = []
  new Script(script).runInNewContext({
    location: { href },
    parent: { postMessage: (message: unknown) => messages.push(message) },
  })
  expect(messages).toEqual([{ type: 'orchestos:location', href, unavailable: true }])
})

test('proxy relays websocket messages with vite-hmr subprotocol', async () => {
  const target = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch(req, server) {
      if (server.upgrade(req, { headers: { 'sec-websocket-protocol': 'vite-hmr' } })) return
      return new Response('Upgrade required', { status: 426 })
    },
    websocket: {
      message(ws, message) {
        ws.send(message)
      },
    },
  })
  stops.push(() => target.stop(true))
  const proxy = await startPreviewProxy(target.url.href)
  stops.push(proxy.stop)
  const socket = new WebSocket(proxy.url.replace('http:', 'ws:'), 'vite-hmr')
  stops.push(() => socket.close())
  const received = await new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('WebSocket timeout')), 3000)
    socket.onopen = () => socket.send('HMR')
    socket.onmessage = (event) => {
      clearTimeout(timer)
      resolve(event.data)
    }
    socket.onerror = () => {
      clearTimeout(timer)
      reject(new Error('WebSocket failed'))
    }
  })
  expect(socket.protocol).toBe('vite-hmr')
  expect(received).toBe('HMR')
})

test('external proxy strips policies and cookies and retargets cross-origin redirects', async () => {
  const seen: { origin: string | null; referer: string | null; cookie: string | null }[] = []
  const target = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch(req) {
      const url = new URL(req.url)
      seen.push({
        origin: req.headers.get('origin'),
        referer: req.headers.get('referer'),
        cookie: req.headers.get('cookie'),
      })
      if (url.pathname === '/same')
        return new Response(null, { status: 302, headers: { location: `${url.origin}/next?a=1` } })
      if (url.pathname === '/other')
        return new Response(null, { status: 302, headers: { location: 'https://example.com/x' } })
      const headers = new Headers({
        'content-type': 'text/html',
        'x-frame-options': 'DENY',
        'content-security-policy': "script-src 'self'; upgrade-insecure-requests",
        'content-security-policy-report-only': "default-src 'none'",
        'strict-transport-security': 'max-age=31536000',
      })
      headers.append('set-cookie', 'sid=1; Domain=example.com; Path=/; Secure; SameSite=None')
      headers.append('set-cookie', 'pref=2; Path=/; HttpOnly')
      return new Response('<head></head><h1>Hello</h1>', { headers })
    },
  })
  stops.push(() => target.stop(true))
  const upstream = target.url.origin
  const proxy = await startPreviewProxy(target.url.href, { external: true })
  stops.push(proxy.stop)
  const response = await fetch(new URL('/', proxy.url), {
    headers: { origin: proxy.url, referer: `${proxy.url}/from?q=1`, cookie: 'other-site=secret' },
  })
  expect(seen.at(-1)).toEqual({ origin: upstream, referer: `${upstream}/from?q=1`, cookie: null })
  for (const name of [
    'x-frame-options',
    'content-security-policy',
    'content-security-policy-report-only',
    'strict-transport-security',
  ])
    expect(response.headers.get(name)).toBeNull()
  expect(response.headers.getSetCookie()).toEqual([])
  const html = await response.text()
  expect(html).toContain(
    `<script>window.__orchestosStatus=200;window.__orchestosUpstream=${JSON.stringify(upstream)};</script><script src="/__orchestos/picker.js"></script>`,
  )
  const same = await fetch(new URL('/same', proxy.url), { redirect: 'manual' })
  expect(same.headers.get('location')).toBe(`${proxy.url}/next?a=1`)
  const other = await fetch(new URL('/other', proxy.url), { redirect: 'manual' })
  expect(other.status).toBe(200)
  expect(other.headers.get('content-type')).toContain('text/html')
  expect(other.headers.get('location')).toBeNull()
  const retarget = await other.text()
  expect(retarget).toContain('orchestos:retarget')
  expect(retarget).toContain('https://example.com/x')
})

test('local proxy still forwards request and response cookies', async () => {
  const target = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch(req) {
      return new Response(req.headers.get('cookie'), {
        headers: { 'set-cookie': 'local=1; Path=/; HttpOnly' },
      })
    },
  })
  stops.push(() => target.stop(true))
  const proxy = await startPreviewProxy(target.url.href)
  stops.push(proxy.stop)
  const response = await fetch(proxy.url, { headers: { cookie: 'local=secret' } })
  expect(await response.text()).toBe('local=secret')
  expect(response.headers.getSetCookie()).toEqual(['local=1; Path=/; HttpOnly'])
})

test('external proxy discards upstream Set-Cookie', async () => {
  const target = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch() {
      return new Response('ok', { headers: { 'set-cookie': 'sid=1; Domain=example.com; Secure' } })
    },
  })
  stops.push(() => target.stop(true))
  const proxy = await startPreviewProxy(target.url.href, { external: true })
  stops.push(proxy.stop)
  expect((await fetch(proxy.url)).headers.getSetCookie()).toEqual([])
})

test('external cross-origin redirects return a retarget HTML page', async () => {
  const target = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch() {
      return new Response(null, { status: 302, headers: { location: '//example.com/next?q=1' } })
    },
  })
  stops.push(() => target.stop(true))
  const proxy = await startPreviewProxy(target.url.href, { external: true })
  stops.push(proxy.stop)
  const response = await fetch(proxy.url, { redirect: 'manual' })
  expect(response.status).toBe(200)
  expect(response.headers.get('content-type')).toContain('text/html')
  const html = await response.text()
  expect(html).toContain('orchestos:retarget')
  expect(html).toContain('http://example.com/next?q=1')
  const messages: unknown[] = []
  const script = html.match(/<script>([\s\S]*)<\/script>/)?.[1]
  if (!script) throw new Error('Missing retarget script')
  new Script(script).runInNewContext({
    parent: { postMessage: (...args: unknown[]) => messages.push(args) },
  })
  expect(messages).toEqual([
    [{ type: 'orchestos:retarget', href: 'http://example.com/next?q=1' }, '*'],
  ])
})

test('external proxy rejects non-HTTP targets', async () => {
  for (const target of ['file:///etc/passwd', 'javascript:alert(1)', 'data:text/html,x'])
    await expect(startPreviewProxy(target, { external: true })).rejects.toThrow()
})

test('VIS.5.1 external proxy asks for compression and serves the decoded body', async () => {
  let encoding: string | null = null
  const upstream = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch(req) {
      encoding = req.headers.get('accept-encoding')
      return new Response(Bun.gzipSync(new TextEncoder().encode('body { color: red }')), {
        headers: { 'content-type': 'text/css', 'content-encoding': 'gzip' },
      })
    },
  })
  const proxy = await startPreviewProxy(`http://0.0.0.0:${upstream.port}/`, { external: true })
  try {
    const response = await fetch(`${proxy.url}/site.css`)
    expect(encoding).not.toBe('identity')
    expect(response.headers.get('content-encoding')).toBeNull()
    expect(await response.text()).toBe('body { color: red }')
  } finally {
    proxy.stop()
    upstream.stop(true)
  }
})

test('VIS.6.3 proxy tells the picker the document status so only successful pages count', async () => {
  const target = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch(req) {
      const status = Number(new URL(req.url).pathname.slice(1)) || 200
      return new Response('<head></head><p>page</p>', {
        status,
        headers: { 'content-type': 'text/html' },
      })
    },
  })
  stops.push(() => target.stop(true))
  const proxy = await startPreviewProxy(target.url.href)
  stops.push(proxy.stop)
  for (const status of [200, 404, 500]) {
    const html = await (await fetch(new URL(`/${status}`, proxy.url))).text()
    expect(html).toContain(`<script>window.__orchestosStatus=${status};</script>`)
  }
})

test('USO.113: a ninth site does not close the proxy of the first one', async () => {
  const sites = Array.from({ length: 9 }, (_, i) =>
    Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Response(`site ${i}`) }),
  )
  try {
    const addresses: string[] = []
    for (const site of sites)
      addresses.push(await projectPreviewProxy('nine', `http://127.0.0.1:${site.port}/`))
    for (const address of addresses) expect(isProjectPreviewProxy('nine', address)).toBe(true)
  } finally {
    stopProjectPreviewProxies('nine')
    for (const site of sites) site.stop(true)
  }
})

test('an external page that names its own origin in full gets its scripts and fonts through the proxy', async () => {
  const target = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch(req) {
      const { origin, host, pathname } = new URL(req.url)
      if (pathname === '/site.css')
        return new Response(`@font-face{src:url(${origin}/a.woff2)}`, {
          headers: { 'content-type': 'text/css' },
        })
      if (pathname === '/latin.css')
        return new Response(new Uint8Array([0x22, 0xe9, 0x22]), {
          headers: { 'content-type': 'text/css' },
        })
      if (pathname === '/app.js')
        return new Response(
          `const base="${origin}/build/",home="${origin}",other="${origin}0/x",to="https://cdn.example/?to=${origin}/p"`,
          {
            headers: { 'content-type': 'text/javascript; charset=utf-8' },
          },
        )
      return new Response(
        `<head><script type="importmap">{"imports":{"x":"${origin.replaceAll('/', '\\/')}\\/x.js"}}</script>
        <script type="module" src="${origin}/app.js?v=1" integrity="x"></script>
        <link rel="modulepreload" href="//${host}/chunk.js"><link rel="stylesheet" href="${origin}/site.css">
        <link rel="canonical" href="${origin}/"><script src="https://cdn.example/lib.js" integrity="y"></script>
        </head><a href="${origin}/about">About</a>`,
        { headers: { 'content-type': 'text/html' } },
      )
    },
  })
  stops.push(() => target.stop(true))
  const own = target.url.origin
  const proxy = await startPreviewProxy(target.url.href, { external: true })
  stops.push(proxy.stop)
  const html = await (await fetch(proxy.url)).text()
  expect(html).toContain(`<script type="module" src="${proxy.url}/app.js?v=1">`)
  expect(html).toContain(`href="${proxy.url}/chunk.js"`)
  expect(html).toContain(`href="${proxy.url}/site.css"`)
  expect(html).toContain(`<link rel="canonical" href="${own}/">`)
  expect(html).toContain('<script src="https://cdn.example/lib.js" integrity="y">')
  expect(html).toContain(`<a href="${own}/about">`)
  const css = await (await fetch(`${proxy.url}/site.css`)).text()
  expect(css).toBe(`@font-face{src:url(${proxy.url}/a.woff2)}`)
  const latin = await (await fetch(`${proxy.url}/latin.css`)).arrayBuffer()
  expect([...new Uint8Array(latin)]).toEqual([0x22, 0xe9, 0x22])
  const script = await (await fetch(`${proxy.url}/app.js`)).text()
  expect(script).toBe(
    `const base="${proxy.url}/build/",home="${proxy.url}",other="${own}0/x",to="https://cdn.example/?to=${own}/p"`,
  )
  expect(html).toContain(`{"imports":{"x":"${proxy.url.replaceAll('/', '\\/')}\\/x.js"}}`)
  const local = await startPreviewProxy(target.url.href)
  stops.push(local.stop)
  expect(await (await fetch(local.url)).text()).toContain(`src="${own}/app.js?v=1"`)
})
