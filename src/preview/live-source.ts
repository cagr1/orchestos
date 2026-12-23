import type { CDPSession, Page } from 'playwright'
import { parseJson, z } from '../boundary/index.ts'
import { loadOrCreateDashboardToken } from '../dashboard/auth-token.ts'

const control = z.object({ watching: z.boolean() })
const MAX_BUFFERED_BYTES = 1024 * 1024
/** Entre dos llamadas el agente piensa: quitar la vista antes la haría parpadear. */
const IDLE_MS = 10_000
const FRAME_MS = 30

export interface LiveSourceSocket {
  readonly readyState: number
  readonly bufferedAmount: number
  send(data: string | Uint8Array): void
  close(): void
  addEventListener(type: 'message', listener: (event: { data: unknown }) => void): void
  addEventListener(type: 'error' | 'close', listener: () => void): void
}

export type LiveSocketFactory = (url: string, headers: Record<string, string>) => LiveSourceSocket

const connect: LiveSocketFactory = (url, headers) => {
  // lib.dom omits Bun's WebSocket constructor overload for custom headers.
  const BunWebSocket = WebSocket as unknown as {
    new (url: string, options: Bun.WebSocketOptions): WebSocket
  }
  return new BunWebSocket(url, { headers }) as unknown as LiveSourceSocket
}

export interface LiveSource {
  /** Con una herramienta en curso se emite; al acabar, `IDLE_MS` más y el usuario recupera su página. */
  using(active: boolean): void
  close(): void
}

/** Emite la pestaña principal al dashboard mientras alguien mire. Ningún fallo sale de aquí. */
export function openLiveSource(
  page: Page,
  options: {
    port: number
    project: string
    session: string
    socket?: LiveSocketFactory
    idleMs?: number
  },
): LiveSource {
  let socket: LiveSourceSocket
  try {
    socket = (options.socket ?? connect)(
      `ws://127.0.0.1:${options.port}/api/preview-live?role=source&session=${encodeURIComponent(options.session)}`,
      {
        'x-orchestos-token': loadOrCreateDashboardToken(),
        'x-orchestos-project-id': options.project,
      },
    )
  } catch {
    return { using() {}, close() {} }
  }
  let watching = false
  let casting = false
  let closed = false
  let active = true
  let idle: Timer | undefined
  let cdp: CDPSession | undefined
  let queue = Promise.resolve()

  const send = (data: string | Uint8Array) => {
    try {
      if (socket.readyState === 1) socket.send(data)
    } catch {}
  }
  const sendUrl = () => {
    if (watching && active) send(JSON.stringify({ url: page.url() }))
  }
  // Start y stop van en fila: dos cambios seguidos no se cruzan.
  const update = () => {
    queue = queue
      .then(async () => {
        // Una pestaña en blanco taparía la página del usuario sin nada que ver.
        const wanted = watching && active && !closed && page.url() !== 'about:blank'
        if (wanted === casting) return
        if (!cdp) {
          cdp = await page.context().newCDPSession(page)
          const session = cdp
          session.on('Page.screencastFrame', ({ data, sessionId }) => {
            // Chrome espera la confirmación para seguir: demorarla fija ~30 fps sin perder el último fotograma.
            setTimeout(() => {
              void session.send('Page.screencastFrameAck', { sessionId }).catch(() => {})
            }, FRAME_MS)
            if (watching && active && socket.bufferedAmount <= MAX_BUFFERED_BYTES)
              send(Buffer.from(data, 'base64'))
          })
        }
        if (wanted)
          await cdp.send('Page.startScreencast', {
            format: 'jpeg',
            quality: 60,
            maxWidth: 1280,
            maxHeight: 800,
            // Con 2, una página quieta no manda ni el primero.
            everyNthFrame: 1,
          })
        else await cdp.send('Page.stopScreencast')
        casting = wanted
      })
      .catch(() => {})
  }
  const navigated = (frame: unknown) => {
    if (frame !== page.mainFrame()) return
    sendUrl()
    update()
  }
  const close = () => {
    if (closed) return
    closed = true
    clearTimeout(idle)
    watching = false
    page.off('framenavigated', navigated)
    void queue.then(() => cdp?.detach()).catch(() => {})
    try {
      socket.close()
    } catch {}
  }
  page.on('framenavigated', navigated)
  socket.addEventListener('message', ({ data }) => {
    const message = parseJson(control, String(data))
    if (!message.ok || closed) return
    watching = message.data.watching
    sendUrl()
    update()
  })
  socket.addEventListener('error', () => {})
  socket.addEventListener('close', close)
  const using = (on: boolean) => {
    clearTimeout(idle)
    if (closed) return
    if (!on) {
      idle = setTimeout(() => {
        active = false
        send(JSON.stringify({ idle: true }))
        update()
      }, options.idleMs ?? IDLE_MS)
      idle.unref()
      return
    }
    if (active) return
    active = true
    sendUrl()
    update()
  }
  return { using, close }
}
