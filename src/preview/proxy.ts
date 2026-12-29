import { fileURLToPath } from 'node:url'
import type { ServerWebSocket } from 'bun'
import { localPreviewUrl } from './local-url'

let pickerBuild: Promise<string> | undefined
function pickerScript(): Promise<string> {
  pickerBuild ??= Bun.build({
    entrypoints: [fileURLToPath(new URL('./picker.ts', import.meta.url))],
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

function httpPreviewUrl(input: string): string | null {
  try {
    const url = new URL(input.trim())
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : null
  } catch {
    return null
  }
}

function previewTarget(target: string, external: boolean): string {
  const validated = external ? httpPreviewUrl(target) : localPreviewUrl(target)
  if (!validated) throw new Error(`Preview target must be ${external ? 'an' : 'a local'} HTTP URL`)
  return validated
}

/** Also the form JSON writes inside a script: `https:\/\/site`. */
function ownAddress(text: string, origin: string, proxyOrigin: string): string {
  const escaped = (value: string) => value.replaceAll('/', '\\/')
  const swap = (body: string, from: string, to: string) =>
    body.replace(
      new RegExp(
        `(?<![?&][\\w.-]{1,40}=)${from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w.:@-])`,
        'gi',
      ),
      () => to,
    )
  return swap(swap(text, origin, proxyOrigin), escaped(origin), escaped(proxyOrigin))
}

/**
 * Module scripts, fonts and `fetch` go through CORS: a page naming its own origin in full
 * (WordPress, Laravel) would have them blocked, as the page lives at the proxy's address.
 * Images and links work from there and keep the real address.
 */
function ownAssetsThroughProxy(html: string, page: URL, proxyOrigin: string): string {
  const reroute = (name: string) => ({
    element(element: HTMLRewriterTypes.Element) {
      const value = element.getAttribute(name)?.trim()
      if (!value || !URL.canParse(value, page)) return
      const url = new URL(value, page)
      if (url.origin !== page.origin) return
      if (/^(https?:)?\/\//i.test(value))
        element.setAttribute(name, proxyOrigin + url.pathname + url.search + url.hash)
      // The file behind it may be rewritten too.
      element.removeAttribute('integrity')
    },
  })
  let inline = ''
  return new HTMLRewriter()
    .on('base[href]', reroute('href'))
    .on('script[src]', reroute('src'))
    .on('link[rel~="stylesheet" i][href]', reroute('href'))
    .on('link[rel~="modulepreload" i][href]', reroute('href'))
    .on('link[rel~="preload" i][crossorigin][href]:not([as="image" i])', reroute('href'))
    .on('script:not([src]):not([type="application/ld+json"]), style', {
      text(chunk) {
        inline += chunk.text
        if (!chunk.lastInTextNode) {
          chunk.remove()
          return
        }
        chunk.replace(ownAddress(inline, page.origin, proxyOrigin), { html: true })
        inline = ''
      },
    })
    .transform(html)
}

function rewritableAsset(type: string | null): boolean {
  return (
    !!type &&
    /^(text\/css|(text|application)\/(x-)?javascript)\b/i.test(type) &&
    !/charset=(?!"?utf-8)/i.test(type)
  )
}

export async function startPreviewProxy(
  target: string,
  { external = false }: { external?: boolean } = {},
): Promise<{ url: string; stop(): void }> {
  const origin = new URL(previewTarget(target, external)).origin
  const sockets = new Set<ServerWebSocket<SocketData>>()
  const server = Bun.serve<SocketData>({
    hostname: '127.0.0.1',
    port: 0,
    // HTML is buffered to inject the picker; a slow upstream (GitHub: >10 s) outlives Bun's 10 s default.
    idleTimeout: 120,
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
          headers: { 'content-type': 'text/javascript; charset=utf-8' },
        })
      const headers = new Headers(req.headers)
      headers.delete('host')
      // Uncompressed pages are much slower from big sites (GitHub: ~10 s vs ~1.5 s); fetch decodes on its own.
      if (external) headers.set('accept-encoding', 'gzip, deflate, br')
      else headers.set('accept-encoding', 'identity')
      if (external) {
        headers.delete('cookie')
        if (headers.has('origin')) headers.set('origin', origin)
        const referer = headers.get('referer')
        if (referer)
          try {
            const from = new URL(referer)
            headers.set('referer', new URL(from.pathname + from.search, origin).href)
          } catch {
            headers.delete('referer')
          }
      }
      try {
        const response = await fetch(destination, {
          method: req.method,
          headers,
          body: req.method === 'GET' || req.method === 'HEAD' ? undefined : await req.arrayBuffer(),
          redirect: 'manual',
        })
        const resultHeaders = new Headers(response.headers)
        resultHeaders.delete('x-orchestos-preview-unavailable')
        if (external) {
          // The body below is already decoded by fetch.
          resultHeaders.delete('content-encoding')
          resultHeaders.delete('content-length')
        }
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
        if (external) {
          // The injected picker and same-origin requests over plain http break the upstream policy.
          resultHeaders.delete('content-security-policy')
          resultHeaders.delete('content-security-policy-report-only')
          resultHeaders.delete('strict-transport-security')
          resultHeaders.delete('set-cookie')
          const location = response.headers.get('location')
          if (location && response.status >= 300 && response.status < 400)
            try {
              const next = new URL(location, destination)
              if (next.origin === origin)
                resultHeaders.set(
                  'location',
                  new URL(next.pathname + next.search + next.hash, incoming.origin).href,
                )
              else {
                const message = JSON.stringify({
                  type: 'orchestos:retarget',
                  href: next.href,
                }).replace(/</g, '\\u003c')
                return new Response(
                  `<!doctype html><script>parent.postMessage(${message}, '*')</script>`,
                  { headers: { 'content-type': 'text/html; charset=utf-8' } },
                )
              }
            } catch {
              /* An unparsable Location goes through untouched. */
            }
        }
        if (response.headers.get('content-type')?.includes('text/html') && req.method !== 'HEAD') {
          const source = await response.text()
          const html = external
            ? ownAssetsThroughProxy(source, destination, incoming.origin)
            : source
          const script = `<script>window.__orchestosStatus=${response.status};${external ? `window.__orchestosUpstream=${JSON.stringify(origin)};` : ''}</script><script src="/__orchestos/picker.js"></script>`
          const injected = /<\/head\s*>/i.test(html)
            ? html.replace(/<\/head\s*>/i, `${script}$&`)
            : script + html
          resultHeaders.delete('content-length')
          resultHeaders.delete('content-encoding')
          return new Response(injected, { status: response.status, headers: resultHeaders })
        }
        if (
          external &&
          response.status === 200 &&
          req.method === 'GET' &&
          rewritableAsset(response.headers.get('content-type'))
        ) {
          const bytes = await response.arrayBuffer()
          let text: string
          try {
            text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
          } catch {
            return new Response(bytes, { status: 200, headers: resultHeaders })
          }
          resultHeaders.delete('etag')
          resultHeaders.delete('accept-ranges')
          return new Response(ownAddress(text, origin, incoming.origin), {
            status: 200,
            headers: resultHeaders,
          })
        }
        return new Response(response.body, { status: response.status, headers: resultHeaders })
      } catch {
        const iframe = req.method === 'GET' && req.headers.get('sec-fetch-dest') === 'iframe'
        return new Response(
          iframe
            ? '<!doctype html><script>parent.postMessage({type:"orchestos:location",href:location.href,unavailable:true},"*")</script>'
            : 'Preview target unavailable',
          {
            status: 502,
            headers: {
              'content-type': iframe ? 'text/html; charset=utf-8' : 'text/plain;charset=UTF-8',
              'cache-control': 'no-store',
              'x-orchestos-preview-unavailable': '1',
            },
          },
        )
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

// One proxy per site: the browser history of a preview points at the ports of the sites it left.
const MAX_PROJECT_PROXIES = 24
const proxies = new Map<string, Map<string, Awaited<ReturnType<typeof startPreviewProxy>>>>()
// Serialize replacements so simultaneous requests cannot orphan a listening proxy.
let pending = Promise.resolve()
export function projectPreviewProxy(
  projectId: string,
  target: string,
  { external = false }: { external?: boolean } = {},
): Promise<string> {
  const next = pending.then(async () => {
    const normalized = previewTarget(target, external)
    const sites = proxies.get(projectId) ?? new Map()
    proxies.set(projectId, sites)
    const site = `${external} ${new URL(normalized).origin}`
    const proxy = sites.get(site) ?? (await startPreviewProxy(normalized, { external }))
    // Reinserting keeps the least recently opened site first.
    sites.delete(site)
    sites.set(site, proxy)
    for (const [oldest, stale] of sites) {
      if (sites.size <= MAX_PROJECT_PROXIES) break
      stale.stop()
      sites.delete(oldest)
    }
    return proxy.url
  })
  pending = next.then(
    () => {},
    () => {},
  )
  return next
}

export function isProjectPreviewProxy(projectId: string, address: string): boolean {
  if (!URL.canParse(address)) return false
  const { origin } = new URL(address)
  return [...(proxies.get(projectId)?.values() ?? [])].some((proxy) => proxy.url === origin)
}

export async function stopProjectPreviewProxies(projectId: string): Promise<void> {
  await pending
  for (const proxy of proxies.get(projectId)?.values() ?? []) proxy.stop()
  proxies.delete(projectId)
}

export async function stopPreviewProxies(): Promise<void> {
  await pending
  for (const sites of proxies.values()) for (const proxy of sites.values()) proxy.stop()
  proxies.clear()
}
