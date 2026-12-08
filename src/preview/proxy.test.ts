import { afterEach, expect, test } from 'bun:test'
import { Script } from 'node:vm'
import { startPreviewProxy } from './proxy'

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
