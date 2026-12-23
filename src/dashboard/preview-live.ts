import { parseJson, z } from '../boundary/index.ts'

const notice = z.union([z.object({ url: z.string() }), z.object({ idle: z.literal(true) })])

export interface LiveSocket {
  send(data: string | Uint8Array): unknown
  close(code?: number): void
}

export type LiveRole = 'source' | 'viewer'

export const MAX_LIVE_FRAME_BYTES = 2 * 1024 * 1024

interface Channel {
  source?: LiveSocket
  viewers: Set<LiveSocket>
  url?: string
  frame?: Uint8Array
}

/** Una fuente y N visores por proyecto y sesión; en memoria queda solo lo último emitido. */
export class PreviewLiveRegistry {
  private channels = new Map<string, Channel>()

  private channel(project: string, session: string) {
    const key = JSON.stringify([project, session])
    let channel = this.channels.get(key)
    if (!channel) {
      channel = { viewers: new Set() }
      this.channels.set(key, channel)
    }
    return channel
  }

  private drop(channel: Channel) {
    channel.url = undefined
    channel.frame = undefined
    for (const viewer of channel.viewers) viewer.send(JSON.stringify({ live: false }))
  }

  join(project: string, session: string, role: LiveRole, socket: LiveSocket) {
    const channel = this.channel(project, session)
    if (role === 'source') {
      const previous = channel.source
      channel.source = socket
      if (previous) {
        this.drop(channel)
        previous.close(1000)
      }
      if (channel.viewers.size) socket.send(JSON.stringify({ watching: true }))
      return
    }
    channel.viewers.add(socket)
    if (channel.url) socket.send(JSON.stringify({ url: channel.url }))
    if (channel.frame) socket.send(channel.frame)
    if (channel.viewers.size === 1) channel.source?.send(JSON.stringify({ watching: true }))
  }

  /** Solo la fuente vigente publica; lo que mande un visor se ignora. */
  publish(project: string, session: string, socket: LiveSocket, data: string | Uint8Array) {
    const channel = this.channels.get(JSON.stringify([project, session]))
    if (!channel || channel.source !== socket) return
    if (typeof data === 'string') {
      const message = parseJson(notice, data)
      if (!message.ok) return
      if ('idle' in message.data) {
        this.drop(channel)
        return
      }
      channel.url = message.data.url
      for (const viewer of channel.viewers) viewer.send(JSON.stringify(message.data))
      return
    }
    if (data.byteLength > MAX_LIVE_FRAME_BYTES) return
    // Bun reutiliza el buffer del mensaje.
    channel.frame = new Uint8Array(data)
    for (const viewer of channel.viewers) viewer.send(channel.frame)
  }

  leave(project: string, session: string, socket: LiveSocket) {
    const key = JSON.stringify([project, session])
    const channel = this.channels.get(key)
    if (!channel) return
    if (channel.source === socket) {
      channel.source = undefined
      this.drop(channel)
    } else if (channel.viewers.delete(socket) && !channel.viewers.size) {
      // Sin visores la fuente deja de emitir: lo guardado quedaría viejo.
      channel.frame = undefined
      channel.source?.send(JSON.stringify({ watching: false }))
    }
    if (!channel.source && !channel.viewers.size) this.channels.delete(key)
  }
}
