import type { ServerWebSocket } from 'bun'
import { localPreviewUrl } from './local-url'

let pickerBuild: Promise<string> | undefined
function pickerScript(): Promise<string> {
  pickerBuild ??= Bun.build({
    entrypoints: [new URL('./picker.ts', import.meta.url).pathname],
    target: 'browser',
    format: 'iife',
  }).then(async (build) => {
    if (!build.success || !build.outputs[0]) throw new Error('Picker build failed')
    return build.outputs[0].text()
  })
  return pickerBuild
}

type SocketData = {
  url: string
  protocols: string[]
  upstream?: WebSocket
  queue: (string | Uint8Array<ArrayBuffer>)[]
  closed?: boolean
}

export async function startPreviewProxy(target: string): Promise<{ url: string; stop(): void }> {
  const validated = localPreviewUrl(target)
  if (!validated) throw new Error('Preview target must be a local HTTP URL')
  const origin = new URL(validated).origin
  const sockets = new Set<ServerWebSocket<SocketData>>()
  const server = Bun.serve<SocketData>({
    hostname: '127.0.0.1',
    port: 0,
    async fetch(req, server) {
      const incoming = new URL(req.url)
      const destination = new URL(origin)
      destination.pathname = incoming.pathname
      destination.search = incoming.search
      if (req.headers.get('upgrade')?.toLowerCase() === 'websocket') {
        const protocol = req.headers.get('sec-websocket-protocol')
        destination.protocol = destination.protocol === 'https:' ? 'wss:' : 'ws:'
        if (
          server.upgrade(req, {
            headers: protocol ? { 'sec-websocket-protocol': protocol } : {},
            data: {
              url: destination.href,
              protocols: protocol?.split(',').map((value) => value.trim()) ?? [],
              queue: [],
            },
          })
        )
          return
        return new Response('WebSocket upgrade failed', { status: 400 })
      }
      if (req.method === 'GET' && incoming.pathname === '/__orchestos/picker.js')
        return new Response(await pickerScript(), {
          headers: { 'content-type': 'text/javascript' },
        })
      const headers = new Headers(req.headers)
      headers.delete('host')
      headers.set('accept-encoding', 'identity')
      try {
        const response = await fetch(destination, {
          method: req.method,
          headers,
          body: req.method === 'GET' || req.method === 'HEAD' ? undefined : await req.arrayBuffer(),
          redirect: 'manual',
        })
        const resultHeaders = new Headers(response.headers)
        resultHeaders.delete('x-frame-options')
        const policy = resultHeaders.get('content-security-policy')
        if (policy)
          resultHeaders.set(
            'content-security-policy',
            policy
              .split(';')
              .filter((part) => !/^\s*frame-ancestors(?:\s|$)/i.test(part))
              .map((part) => part.trim())
              .filter(Boolean)
              .join('; '),
          )
        if (response.headers.get('content-type')?.includes('text/html') && req.method !== 'HEAD') {
          const html = await response.text()
          const script = '<script src="/__orchestos/picker.js"></script>'
          const injected = /<\/head\s*>/i.test(html)
            ? html.replace(/<\/head\s*>/i, `${script}$&`)
            : script + html
          resultHeaders.delete('content-length')
          resultHeaders.delete('content-encoding')
          return new Response(injected, { status: response.status, headers: resultHeaders })
        }
        return new Response(response.body, { status: response.status, headers: resultHeaders })
      } catch {
        return new Response('Preview target unavailable', { status: 502 })
      }
    },
    websocket: {
      open(ws) {
        sockets.add(ws)
        const upstream = new WebSocket(ws.data.url, ws.data.protocols)
        ws.data.upstream = upstream
        upstream.binaryType = 'arraybuffer'
        upstream.onopen = () => {
          if (ws.data.closed) {
            upstream.close()
            return
          }
          for (const message of ws.data.queue.splice(0)) upstream.send(message)
        }
        upstream.onmessage = (event) => ws.send(event.data)
        upstream.onclose = () => ws.close()
        upstream.onerror = () => ws.close()
      },
      message(ws, message) {
        const payload = typeof message === 'string' ? message : new Uint8Array(message)
        if (ws.data.upstream?.readyState === WebSocket.OPEN) ws.data.upstream.send(payload)
        else ws.data.queue.push(payload)
      },
      close(ws) {
        sockets.delete(ws)
        ws.data.closed = true
        ws.data.upstream?.close()
      },
    },
  })
  return {
    url: `http://127.0.0.1:${server.port}`,
    stop() {
      for (const socket of sockets) {
        socket.data.upstream?.close()
        socket.close()
      }
      server.stop(true)
    },
  }
}

const proxies = new Map<
  string,
  { target: string; proxy: Awaited<ReturnType<typeof startPreviewProxy>> }
>()
// Serialize replacements so simultaneous requests cannot orphan a listening proxy.
let pending = Promise.resolve()
export function projectPreviewProxy(projectId: string, target: string): Promise<string> {
  const next = pending.then(async () => {
    const normalized = localPreviewUrl(target)
    if (!normalized) throw new Error('Preview target must be a local HTTP URL')
    const current = proxies.get(projectId)
    if (current?.target === normalized) return current.proxy.url
    current?.proxy.stop()
    proxies.delete(projectId)
    const proxy = await startPreviewProxy(normalized)
    proxies.set(projectId, { target: normalized, proxy })
    return proxy.url
  })
  pending = next.then(
    () => {},
    () => {},
  )
  return next
}

export async function stopPreviewProxies(): Promise<void> {
  await pending
  for (const { proxy } of proxies.values()) proxy.stop()
  proxies.clear()
}
