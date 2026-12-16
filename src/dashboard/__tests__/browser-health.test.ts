import { describe, expect, test } from 'bun:test'
import { resetBrowserInstall } from '../../browser/install.ts'
import { handleApiHealth } from '../handlers/setup.ts'

type Body = {
  browser: { available: boolean; channel: string | null; install: { state: string } }
}

describe('GET /api/health — navegador', () => {
  test('sin navegador lo informa ausente y sin instalación en curso', async () => {
    resetBrowserInstall()
    const res = await handleApiHealth(process.cwd(), async () => ({
      available: false,
      channel: null,
    }))
    const body = (await res.json()) as Body
    expect(body.browser).toEqual({ available: false, channel: null, install: { state: 'idle' } })
  })

  test('con navegador dice cuál', async () => {
    const res = await handleApiHealth(process.cwd(), async () => ({
      available: true,
      channel: 'chrome',
    }))
    const body = (await res.json()) as Body
    expect(body.browser.available).toBe(true)
    expect(body.browser.channel).toBe('chrome')
  })
})
