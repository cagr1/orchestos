import { beforeEach, describe, expect, test } from 'bun:test'
import {
  type BrowserInstallRunner,
  browserInstallState,
  resetBrowserInstall,
  startBrowserInstall,
} from './install.ts'

beforeEach(resetBrowserInstall)

describe('instalación del navegador', () => {
  test('instala el Chromium de Playwright con el runner inyectado y deja el resultado', async () => {
    const calls: string[][] = []
    let release: (value: { exitCode: number; output: string }) => void = () => {}
    const runner: BrowserInstallRunner = (command) => {
      calls.push(command)
      return new Promise((resolve) => {
        release = resolve
      })
    }
    const done = startBrowserInstall(runner)
    expect(browserInstallState().state).toBe('running')
    expect(startBrowserInstall(runner)).toBe(done)
    release({ exitCode: 0, output: 'ok' })
    await done
    expect(calls).toHaveLength(1)
    expect(calls[0]!.slice(-3)).toEqual(['playwright', 'install', 'chromium'])
    expect(browserInstallState()).toEqual({ state: 'done' })
  })

  test('un fallo deja el mensaje y permite reintentar', async () => {
    await startBrowserInstall(async () => ({ exitCode: 1, output: 'no network' }))
    expect(browserInstallState()).toEqual({ state: 'failed', message: 'no network' })
    await startBrowserInstall(async () => ({ exitCode: 0, output: '' }))
    expect(browserInstallState().state).toBe('done')
  })
})
