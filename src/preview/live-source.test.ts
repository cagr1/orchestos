import { expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PreviewSession } from '../mcp/preview.ts'
import type { LiveSourceSocket } from './live-source.ts'

function fakes() {
  const commands: string[] = []
  const sent: (string | Uint8Array)[] = []
  const listeners = new Map<string, (event: { data: unknown }) => void>()
  let onFrame: (event: { data: string; sessionId: number }) => void = () => {}
  let url = 'about:blank'
  let navigated: (frame: unknown) => void = () => {}
  const main = {}
  let socketClosed = false
  const socket = {
    readyState: 1,
    bufferedAmount: 0,
    send: (data: string | Uint8Array) => {
      sent.push(data)
    },
    close: () => {
      socketClosed = true
    },
    addEventListener: (type: string, listener: (event: { data: unknown }) => void) => {
      listeners.set(type, listener)
    },
  }
  const cdp = {
    on: (_name: string, listener: typeof onFrame) => {
      onFrame = listener
    },
    send: async (method: string) => {
      commands.push(method)
    },
    detach: async () => {
      commands.push('detach')
    },
  }
  const context = {
    route: async () => {},
    on: () => {},
    newCDPSession: async () => cdp,
  }
  const page = {
    url: () => url,
    mainFrame: () => main,
    context: () => context,
    on: (name: string, listener: typeof navigated) => {
      if (name === 'framenavigated') navigated = listener
    },
    off: () => {},
    viewportSize: () => ({ width: 1280, height: 800 }),
    goto: async (next: string) => {
      url = next
      navigated(main)
      return { status: () => 200 }
    },
    title: async () => 'Fake',
  }
  return {
    commands,
    sent,
    socket: socket as unknown as LiveSourceSocket & { readyState: number; bufferedAmount: number },
    closed: () => socketClosed,
    watch: (watching: boolean) =>
      listeners.get('message')?.({ data: JSON.stringify({ watching }) }),
    frame: () => onFrame({ data: Buffer.from('jpeg').toString('base64'), sessionId: 1 }),
    factory: async () => ({ browser: { close: async () => {} }, page: page as never }),
  }
}

test('emits the main tab only while watched, survives a dead socket and cleans up', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'orchestos-live-'))
  const fake = fakes()
  let target = ''
  const session = new PreviewSession(dir, fake.factory, {
    ownerPort: 4999,
    session: 'chat-1',
    liveSocket: (url) => {
      target = url
      return fake.socket
    },
  })
  const open = () => session.call('preview_navigate', { url: 'http://localhost:3000/' })
  try {
    expect((await open()).isError).toBe(false)
    await Bun.sleep(5)
    expect(target).toBe('ws://127.0.0.1:4999/api/preview-live?role=source&session=chat-1')
    expect(fake.commands).toEqual([])
    expect(fake.sent).toEqual([])

    fake.watch(true)
    await Bun.sleep(5)
    expect(fake.commands).toEqual(['Page.startScreencast'])
    fake.frame()
    expect(fake.sent).toEqual([
      JSON.stringify({ url: 'http://localhost:3000/' }),
      Buffer.from('jpeg'),
    ])
    fake.socket.bufferedAmount = 2 * 1024 * 1024
    fake.frame()
    expect(fake.sent).toHaveLength(2)

    fake.watch(false)
    await Bun.sleep(5)
    expect(fake.commands.at(-1)).toBe('Page.stopScreencast')

    fake.socket.send = () => {
      throw new Error('socket down')
    }
    fake.socket.bufferedAmount = 0
    fake.watch(true)
    expect((await open()).isError).toBe(false)

    await session.close()
    await Bun.sleep(5)
    expect(fake.closed()).toBe(true)
    expect(fake.commands.at(-1)).toBe('detach')
  } finally {
    await session.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a socket that cannot be created leaves the tools untouched', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'orchestos-live-'))
  const session = new PreviewSession(dir, fakes().factory, {
    ownerPort: 4999,
    session: 'chat-1',
    liveSocket: () => {
      throw new Error('no dashboard')
    },
  })
  try {
    const result = await session.call('preview_navigate', { url: 'http://localhost:3000/' })
    expect(result.isError).toBe(false)
  } finally {
    await session.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('the user gets the page back once the agent stops using it, and the view returns with the next call', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'orchestos-live-'))
  const fake = fakes()
  const session = new PreviewSession(dir, fake.factory, {
    ownerPort: 4999,
    session: 'chat-1',
    liveSocket: () => fake.socket,
    liveIdleMs: 20,
  })
  const open = () => session.call('preview_navigate', { url: 'http://localhost:3000/' })
  try {
    await open()
    fake.watch(true)
    await Bun.sleep(60)
    expect(fake.sent.at(-1)).toBe(JSON.stringify({ idle: true }))
    expect(fake.commands).toEqual(['Page.startScreencast', 'Page.stopScreencast'])
    await open()
    await Bun.sleep(5)
    expect(fake.commands.at(-1)).toBe('Page.startScreencast')
  } finally {
    await session.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
