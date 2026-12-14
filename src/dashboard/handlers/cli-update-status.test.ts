import { expect, test } from 'bun:test'
import type { CliHealth } from '../../run/executors/cli-health.ts'
import { createCliUpdateStatus, redactUpdateOutput } from './cli-update-status.ts'

const url = new URL('http://localhost/api/cli-updates')
const state: CliHealth = {
  id: 'codex',
  installed: true,
  path: '/bin/codex',
  version: '1.0.0',
  auth: 'ok',
  checkedAt: 0,
  functional: true,
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 0))
test('returns immediately while health waits, then publishes the refresh', async () => {
  let release: (states: CliHealth[]) => void = () => {}
  const health = new Promise<CliHealth[]>((resolve) => {
    release = resolve
  })
  const read = createCliUpdateStatus({
    health: () => health,
    detect: () => ({
      method: 'unknown',
      command: null,
      realPath: '/bin/codex',
      latest: { kind: 'npm', pkg: '@openai/codex' },
    }),
    latest: async () => '2.0.0',
    now: () => 123,
  })
  expect(await read(url).json()).toEqual({ checking: true, checkedAt: null, clis: [] })
  release([state, { ...state, id: 'other' }, { ...state, id: 'claude', installed: false }])
  await settle()
  expect(await read(url).json()).toEqual({
    checking: false,
    checkedAt: 123,
    clis: [
      {
        id: 'codex',
        label: 'Codex',
        version: '1.0.0',
        latestVersion: '2.0.0',
        updateAvailable: true,
        method: 'unknown',
        canUpdate: false,
        reason:
          "OrchestOS can't tell how Codex was installed (/bin/codex). Update it the way you installed it.",
      },
    ],
  })
})
test('stale and forced checks deduplicate in-flight refreshes; invalidation triggers another', async () => {
  let now = 0
  let calls = 0
  const read = createCliUpdateStatus({
    health: async () => {
      calls++
      return [state]
    },
    detect: () => ({
      method: 'standalone',
      command: ['/bin/codex', 'update'],
      realPath: '/bin/codex',
      latest: null,
    }),
    now: () => now,
  })
  read(url)
  read(url)
  expect(calls).toBe(1)
  await settle()
  expect((await read(url).json()).checking).toBe(false)
  now = 30 * 60_000
  expect((await read(url).json()).checking).toBe(true)
  read(url)
  expect(calls).toBe(2)
  await settle()
  expect((await read(new URL(`${url}?refresh=1`)).json()).checking).toBe(true)
  expect(calls).toBe(3)
  await settle()
  read.invalidate()
  expect((await read(url).json()).checking).toBe(true)
  expect(calls).toBe(4)
  await settle()
})

test('refreshNow publishes a fresh health snapshot while an older refresh is pending', async () => {
  const releases: Array<(states: CliHealth[]) => void> = []
  const read = createCliUpdateStatus({
    health: () => new Promise<CliHealth[]>((resolve) => releases.push(resolve)),
    detect: () => ({
      method: 'standalone',
      command: ['/bin/codex', 'update'],
      realPath: '/bin/codex',
      latest: null,
    }),
    now: () => 456,
  })

  read(url)
  expect(releases).toHaveLength(1)
  const fresh = { ...state, version: '2.0.0' }
  const refresh = read.refreshNow()
  expect(releases).toHaveLength(2)
  const releaseFresh = releases[1]
  if (!releaseFresh) throw new Error('fresh refresh was not started')
  releaseFresh([fresh])
  await refresh
  expect(await read(url).json()).toMatchObject({
    checking: false,
    checkedAt: 456,
    clis: [{ id: 'codex', version: '2.0.0' }],
  })
  const releaseStale = releases[0]
  if (!releaseStale) throw new Error('stale refresh was not started')
  releaseStale([state])
  await settle()
  expect(await read(url).json()).toMatchObject({ clis: [{ id: 'codex', version: '2.0.0' }] })
})

test('the last failed update stays in the snapshot while the update is pending; success clears it', async () => {
  let version = '1.0.0'
  const read = createCliUpdateStatus({
    health: async () => [{ ...state, version }],
    detect: () => ({
      method: 'npm',
      command: ['npm', 'i', '-g', '@openai/codex'],
      realPath: '/bin/codex',
      latest: { kind: 'npm', pkg: '@openai/codex' },
    }),
    latest: async () => '2.0.0',
    now: () => 7,
  })
  await read.refreshNow()
  read.record('codex', false, `${'x'.repeat(5_000)}EACCES`, '1.0.0')
  const failed = (await read(url).json()).clis[0]
  expect(failed.lastFailure.at).toBe(7)
  expect(failed.lastFailure.output).toHaveLength(4_000)
  expect(failed.lastFailure.output).toEndWith('EACCES')
  version = '2.0.0'
  await read.refreshNow()
  expect((await read(url).json()).clis[0].lastFailure).toBeUndefined()
  version = '1.0.0'
  read.record('codex', true, '', '1.0.0')
  await read.refreshNow()
  expect((await read(url).json()).clis[0].lastFailure).toBeUndefined()
})

test('a failure recorded before an outside install does not come back with the next release', async () => {
  let version = '1.0.0'
  let latest = '2.0.0'
  const read = createCliUpdateStatus({
    health: async () => [{ ...state, version }],
    detect: () => ({
      method: 'npm',
      command: ['npm', 'i', '-g', '@openai/codex'],
      realPath: '/bin/codex',
      latest: { kind: 'npm', pkg: '@openai/codex' },
    }),
    latest: async () => latest,
  })
  await read.refreshNow()
  read.record(
    'codex',
    false,
    'npm ERR! Authorization: Bearer QA_FAKE_TOKEN\n_authToken=npm_x',
    '1.0.0',
  )
  const output = (await read(url).json()).clis[0].lastFailure.output
  expect(output).not.toContain('QA_FAKE_TOKEN')
  expect(output).not.toContain('npm_x')
  version = '2.0.0'
  latest = '3.0.0'
  await read.refreshNow()
  expect((await read(url).json()).clis[0].lastFailure).toBeUndefined()
})

test('update output loses credentials in headers, JSON and registry URLs', () => {
  const out = redactUpdateOutput(
    [
      'Authorization: Basic cWE6Zml4dHVyZQ==',
      '{"authorization":"Basic cWE6Zml4dHVyZQ=="}',
      JSON.stringify({ authorization: 'Digest username="qa", response="cWE6Zml4dHVyZQ=="' }),
      'GET https://ci:cWE6Zml4dHVyZQ==@registry.invalid/pkg',
      'npm ERR! code EACCES',
    ].join('\n'),
  )
  expect(out).toContain('npm ERR! code EACCES')
  expect(out).not.toContain('cWE6Zml4dHVyZQ==')
})
