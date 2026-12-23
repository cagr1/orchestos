import { expect, test } from 'bun:test'
import type { Browser } from 'playwright'
import { captureSnapshot } from './capture.ts'

const snapshot = {
  html: '<!doctype html><p>open menu</p>',
  width: 640,
  height: 480,
  scale: 2,
  scroll: { x: 0, y: 900 },
}

type Route = {
  request: () => { isNavigationRequest: () => boolean }
  continue: () => Promise<void>
  fulfill: (response: unknown) => Promise<void>
}

function fakeBrowser(fail?: 'goto' | 'load' | 'screenshot') {
  const seen = {
    context: null as unknown,
    fulfilled: [] as unknown[],
    continued: 0,
    evaluated: null as unknown,
    closed: 0,
  }
  let handler: (route: Route) => Promise<void> = async () => {}
  const request = (navigation: boolean) =>
    handler({
      request: () => ({ isNavigationRequest: () => navigation }),
      continue: async () => {
        seen.continued++
      },
      fulfill: async (response) => {
        seen.fulfilled.push(response)
      },
    })
  const page = {
    route: async (_: string, next: typeof handler) => {
      handler = next
    },
    goto: async () => {
      if (fail === 'goto') throw new Error('goto failed')
      await request(true)
      await request(false)
      // An iframe inside the page navigates too, and must get its own document.
      await request(true)
    },
    waitForLoadState: async () => {
      if (fail === 'load') throw new Error('load timed out')
    },
    evaluate: async (_: unknown, argument: unknown) => {
      seen.evaluated = argument
    },
    screenshot: async () => {
      if (fail === 'screenshot') throw new Error('screenshot failed')
      return new Uint8Array([1, 2, 3])
    },
  }
  const browser = {
    newContext: async (options: unknown) => {
      seen.context = options
      return { newPage: async () => page }
    },
    close: async () => {
      seen.closed++
    },
  } as unknown as Browser
  return { seen, launch: async () => ({ browser }) }
}

test('USO.112 paints the snapshot at its own address, size and scroll, without scripts', async () => {
  const { seen, launch } = fakeBrowser()
  const image = await captureSnapshot('http://127.0.0.1:1/', snapshot, launch)
  expect([...image]).toEqual([1, 2, 3])
  expect(seen.context).toMatchObject({
    viewport: { width: 640, height: 480 },
    deviceScaleFactor: 2,
  })
  expect(seen.fulfilled).toEqual([
    {
      contentType: 'text/html; charset=utf-8',
      headers: { 'content-security-policy': "script-src 'none'" },
      body: snapshot.html,
    },
  ])
  expect(seen.continued).toBe(2)
  expect(seen.evaluated).toMatchObject({ x: 0, y: 900 })
  expect(seen.closed).toBe(1)
})

test('USO.112 a resource that never loads still gives an image', async () => {
  const { seen, launch } = fakeBrowser('load')
  expect(await captureSnapshot('http://127.0.0.1:1/', snapshot, launch)).toHaveLength(3)
  expect(seen.closed).toBe(1)
})

for (const step of ['goto', 'screenshot'] as const)
  test(`USO.112 closes the browser when ${step} fails`, async () => {
    const { seen, launch } = fakeBrowser(step)
    await expect(captureSnapshot('http://127.0.0.1:1/', snapshot, launch)).rejects.toThrow(step)
    expect(seen.closed).toBe(1)
  })
