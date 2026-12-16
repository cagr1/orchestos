import { describe, expect, test } from 'bun:test'
import type { Browser } from 'playwright'
import {
  BROWSER_CHANNELS,
  type BrowserChannel,
  type BrowserRuntime,
  browserStatus,
  launchBrowser,
} from './launch.ts'

const fakeBrowser = { close: async () => {} } as unknown as Browser

function runtime(working: BrowserChannel[]): BrowserRuntime & { tried: BrowserChannel[] } {
  const tried: BrowserChannel[] = []
  return {
    tried,
    async launch(channel) {
      tried.push(channel)
      if (!working.includes(channel)) throw new Error(`${channel} missing`)
      return fakeBrowser
    },
    async installed(channel) {
      return working.includes(channel)
    },
  }
}

describe('launchBrowser', () => {
  test('prueba chrome, luego msedge y por último el Chromium de Playwright', async () => {
    expect(BROWSER_CHANNELS).toEqual(['chrome', 'msedge', 'chromium'])
    const rt = runtime(['chromium'])
    const launched = await launchBrowser(rt)
    expect(rt.tried).toEqual(['chrome', 'msedge', 'chromium'])
    expect(launched.channel).toBe('chromium')
    expect(launched.browser).toBe(fakeBrowser)
  })

  test('se queda con el primero que arranca', async () => {
    const rt = runtime(['chrome', 'chromium'])
    expect((await launchBrowser(rt)).channel).toBe('chrome')
    expect(rt.tried).toEqual(['chrome'])
  })

  test('sin ninguno, falla con el motivo de cada intento', async () => {
    const error = await launchBrowser(runtime([])).catch((e: Error) => e)
    expect(error).toBeInstanceOf(Error)
    expect((error as Error).message).toContain('chrome missing')
    expect((error as Error).message).toContain('chromium missing')
  })
})

describe('browserStatus', () => {
  test('informa cuál hay y no lanza nada', async () => {
    const rt = runtime(['msedge'])
    expect(await browserStatus(rt)).toEqual({ available: true, channel: 'msedge' })
    expect(rt.tried).toEqual([])
  })

  test('ninguno: no disponible', async () => {
    expect(await browserStatus(runtime([]))).toEqual({ available: false, channel: null })
  })
})
