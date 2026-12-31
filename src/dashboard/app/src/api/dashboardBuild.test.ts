import { afterEach, describe, expect, it } from 'bun:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { DashboardUpdatesNotice } from '../components/layout/DashboardUpdatesEntry'
import { setLanguage } from '../i18n'
import {
  type DashboardBuildResponse,
  getDashboardBuild,
  staleBuild,
  updateDashboard,
  waitForDashboardRestart,
} from './dashboardBuild'

const originalFetch = globalThis.fetch
afterEach(() => {
  globalThis.fetch = originalFetch
})

const current: DashboardBuildResponse = {
  startedAt: '2026-11-17T00:00:00.000Z',
  startCommit: 'same',
  headCommit: 'same',
  behind: 0,
  version: '0.2217',
  update: { safe: true },
}

describe('dashboard build client', () => {
  it('fetches build metadata and passes the abort signal', async () => {
    const controller = new AbortController()
    globalThis.fetch = (async (path, init) => {
      expect(path).toBe('/api/dashboard/build')
      expect(init?.signal).toBe(controller.signal)
      return Response.json(current)
    }) as typeof fetch
    expect(await getDashboardBuild(controller.signal)).toEqual(current)
  })

  it('rejects an unsuccessful response', async () => {
    globalThis.fetch = (async () => new Response(null, { status: 503 })) as unknown as typeof fetch
    await expect(getDashboardBuild()).rejects.toThrow('Request failed (503)')
  })

  it('posts the update and reads the old start time and restart log', async () => {
    const signal = new AbortController().signal
    const accepted = { startedAt: current.startedAt, log: '/fake/.orchestos/dashboard.log' }
    globalThis.fetch = (async (path, init) => {
      expect(path).toBe('/api/dashboard/update')
      expect(init).toEqual({ method: 'POST', signal })
      return Response.json(accepted, { status: 202 })
    }) as typeof fetch
    expect(await updateDashboard(signal)).toEqual(accepted)
  })

  it('propagates the update error from the server', async () => {
    globalThis.fetch = (async () =>
      Response.json(
        { error: 'local changes would be overwritten' },
        { status: 500 },
      )) as unknown as typeof fetch
    await expect(updateDashboard(new AbortController().signal)).rejects.toThrow(
      'local changes would be overwritten',
    )
  })

  it('waits for a different dashboard start time across a disconnect', async () => {
    const responses = [
      Response.json(current),
      new Response(null, { status: 503 }),
      Response.json({ ...current, startedAt: '2026-11-17T00:00:01.000Z' }),
    ]
    globalThis.fetch = (async () => responses.shift()) as unknown as typeof fetch
    expect(await waitForDashboardRestart(current.startedAt, new AbortController().signal)).toBe(
      true,
    )
    expect(responses).toHaveLength(0)
  })

  it('stops polling when cancelled', async () => {
    const controller = new AbortController()
    controller.abort()
    expect(await waitForDashboardRestart(current.startedAt, controller.signal)).toBe(false)
  })
})

describe('staleBuild', () => {
  it('returns shortened commits only when both SHAs exist and differ', () => {
    expect(
      staleBuild({ ...current, startCommit: 'a'.repeat(40), headCommit: 'b'.repeat(40) }),
    ).toEqual({ from: 'aaaaaaa', to: 'bbbbbbb' })
    // Compare the complete SHA, even when the displayed prefixes happen to match.
    expect(staleBuild({ ...current, startCommit: 'abcdefg1', headCommit: 'abcdefg2' })).toEqual({
      from: 'abcdefg',
      to: 'abcdefg',
    })
  })

  it('returns null for matching or missing commits', () => {
    for (const [startCommit, headCommit] of [
      ['same', 'same'],
      [null, 'head'],
      ['start', null],
      [null, null],
    ]) {
      expect(
        staleBuild({
          ...current,
          startCommit: startCommit ?? null,
          headCommit: headCommit ?? null,
        }),
      ).toBeNull()
    }
  })
})

describe('dashboard update entry', () => {
  afterEach(() => setLanguage('en'))

  function render(info: DashboardBuildResponse | null, updating = false, dismissed = false) {
    return renderToStaticMarkup(
      createElement(DashboardUpdatesNotice, {
        info,
        dismissed,
        onDismiss() {},
        updating,
        error: null,
        onUpdate() {},
      }),
    )
  }

  it('is hidden without a pending version', () => {
    expect(render(null)).toBe('')
    expect(render(current)).toBe('')
  })

  it('names the update by version, without commit ids', () => {
    const html = render({ ...current, behind: 3, version: '0.2220' })
    expect(html).toContain('OrchestOS 0.2220 available')
    expect(html).not.toContain('same')
    expect(html).toContain('>Update</span>')
    expect(html).not.toContain('disabled=""')
  })

  it('offers restart for a stale build and disables the action with a reason', async () => {
    await setLanguage('es')
    const html = render({
      ...current,
      headCommit: 'new',
      update: { safe: false, reason: 'A chat turn is active.' },
    })
    expect(html).toContain('OrchestOS 0.2217')
    expect(html).toContain('Actualizar')
    expect(html).toContain('disabled=""')
    expect(html).toContain('Hay un turno de chat activo.')
  })

  it('disables the action while the update is in progress', async () => {
    await setLanguage('es')
    const html = render({ ...current, behind: 3, version: null }, true)
    expect(html).toContain('Actualización disponible')
    expect(html).toContain('Actualizando…')
    expect(html).toContain('disabled=""')
  })
  it('floats as a notification and stays hidden once dismissed', () => {
    const pending = { ...current, behind: 3, version: '0.2220' }
    expect(render(pending)).toContain('fixed bottom-24 left-4')
    expect(render(pending, false, true)).toBe('')
    expect(render(pending, true, true)).toContain('Updating…')
  })
})
