import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { Browser } from 'playwright'

/** Orden de preferencia: el del usuario primero, el de Playwright como último recurso. */
export const BROWSER_CHANNELS = ['chrome', 'msedge', 'chromium'] as const
export type BrowserChannel = (typeof BROWSER_CHANNELS)[number]

/** Código de salida de `verify-web` cuando el navegador no arranca: es del sistema, no de la tarea. */
export const BROWSER_UNAVAILABLE_EXIT = 69

export interface BrowserRuntime {
  launch(channel: BrowserChannel): Promise<Browser>
  /** Sin lanzar nada: ¿existe el ejecutable de ese canal? */
  installed(channel: BrowserChannel): Promise<boolean>
}

export interface BrowserStatus {
  available: boolean
  channel: BrowserChannel | null
}

function systemBrowserPaths(channel: 'chrome' | 'msedge'): string[] {
  if (process.platform === 'darwin')
    return [
      channel === 'chrome'
        ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
        : '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    ]
  if (process.platform === 'win32') {
    const roots = [
      process.env.PROGRAMFILES,
      process.env['PROGRAMFILES(X86)'],
      process.env.LOCALAPPDATA,
    ]
    const tail =
      channel === 'chrome'
        ? join('Google', 'Chrome', 'Application', 'chrome.exe')
        : join('Microsoft', 'Edge', 'Application', 'msedge.exe')
    return roots.filter((root): root is string => !!root).map((root) => join(root, tail))
  }
  return channel === 'chrome'
    ? [
        '/usr/bin/google-chrome',
        '/usr/bin/google-chrome-stable',
        join(homedir(), '.local/bin/chrome'),
      ]
    : ['/usr/bin/microsoft-edge', '/usr/bin/microsoft-edge-stable']
}

export const playwrightRuntime: BrowserRuntime = {
  async launch(channel) {
    const { chromium } = await import('playwright')
    return chromium.launch({ headless: true, ...(channel === 'chromium' ? {} : { channel }) })
  },
  async installed(channel) {
    if (channel !== 'chromium') return systemBrowserPaths(channel).some((path) => existsSync(path))
    const { chromium } = await import('playwright')
    return existsSync(chromium.executablePath())
  },
}

/** Lanza el primer navegador que arranque y dice cuál usó. */
export async function launchBrowser(
  runtime: BrowserRuntime = playwrightRuntime,
): Promise<{ browser: Browser; channel: BrowserChannel }> {
  const failures: string[] = []
  for (const channel of BROWSER_CHANNELS) {
    try {
      return { browser: await runtime.launch(channel), channel }
    } catch (error) {
      failures.push(`${channel}: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  throw new Error(failures.join('\n'))
}

export async function browserStatus(
  runtime: BrowserRuntime = playwrightRuntime,
): Promise<BrowserStatus> {
  for (const channel of BROWSER_CHANNELS) {
    try {
      if (await runtime.installed(channel)) return { available: true, channel }
    } catch {}
  }
  return { available: false, channel: null }
}
