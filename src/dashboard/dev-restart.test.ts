import { afterEach, beforeEach, expect, test } from 'bun:test'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  devPortOwner,
  devPortProbe,
  listDevProcesses,
  startDevProcess,
  stopDevProcesses,
} from './dev-processes.ts'
import { restoreDevServers, shutdownForUpdate } from './dev-restart.ts'

const realProbe = devPortProbe.inUse
const previousHome = process.env.ORCHESTOS_HOME
let home = ''
let busy = new Set<number>()
const saved = () => join(home, '.orchestos', 'dev-servers-restart.json')
const find = (id: string) => (id === 'gone' ? null : { path: home })

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'dev-restart-'))
  process.env.ORCHESTOS_HOME = home
  busy = new Set()
  devPortProbe.inUse = async (port) => busy.has(port)
})
afterEach(async () => {
  await stopDevProcesses()
  devPortProbe.inUse = realProbe
  if (previousHome === undefined) delete process.env.ORCHESTOS_HOME
  else process.env.ORCHESTOS_HOME = previousHome
  rmSync(home, { recursive: true, force: true })
})

const write = (value: unknown) => {
  mkdirSync(join(home, '.orchestos'), { recursive: true })
  writeFileSync(saved(), typeof value === 'string' ? value : JSON.stringify(value))
}
const server = (project: string, port: number, command = 'sleep 30') => ({
  project,
  root: home,
  command,
  port,
})

// Windows no conserva modos POSIX 0600 en archivos.
test.skipIf(process.platform === 'win32')(
  'only the Update shutdown saves live servers',
  async () => {
    await startDevProcess('a', home, { command: 'sleep 30' }, 'agent')
    expect(existsSync(saved())).toBe(false)
    await new Promise<void>((done) => shutdownForUpdate(stopDevProcesses, () => done()))
    const file = JSON.parse(readFileSync(saved(), 'utf8'))
    expect(file.servers).toEqual([
      { project: 'a', root: home, command: 'sleep 30', origin: 'agent', port: 5173 },
    ])
    expect(statSync(saved()).mode & 0o777).toBe(0o600)
  },
)

test('restores on the same port once the old process releases it, deleting the file first', async () => {
  write({ savedAt: Date.now(), servers: [server('a', 5180)] })
  busy.add(5180)
  const restored = restoreDevServers(find, 2_000)
  expect(existsSync(saved())).toBe(false)
  await Bun.sleep(250)
  expect(listDevProcesses('a')).toEqual([])
  busy.delete(5180)
  await restored
  expect(devPortOwner('b', 5180).foreign).toBe(true)
})

test('a server that fails does not stop the other', async () => {
  write({
    savedAt: Date.now(),
    servers: [server('a', 5180, ''), server('b', 5181)],
  })
  await restoreDevServers(find, 0)
  expect(listDevProcesses('a')).toEqual([])
  expect(listDevProcesses('b')).toHaveLength(1)
})

test('ignores a stale, corrupt or removed-project file and deletes it', async () => {
  for (const value of [
    { savedAt: Date.now() - 180_000, servers: [server('a', 5180)] },
    '{broken',
    { savedAt: Date.now(), servers: [server('gone', 5180)] },
    { savedAt: Date.now(), servers: [{ ...server('a', 5180), root: join(home, 'x') }] },
  ]) {
    write(value)
    await restoreDevServers(find, 0)
    expect(existsSync(saved())).toBe(false)
    expect(listDevProcesses('a')).toEqual([])
    expect(listDevProcesses('gone')).toEqual([])
  }
})

test('a Start queued by the user while restoring is not replaced', async () => {
  write({ savedAt: Date.now(), servers: [server('a', 5180, 'sleep 31')] })
  busy.add(5180)
  const restored = restoreDevServers(find, 2_000)
  let release = () => {}
  const held = new Promise<void>((done) => {
    release = done
  })
  devPortProbe.inUse = async (port) => {
    if (port === 5173) await held
    return busy.has(port)
  }
  const manual = startDevProcess('a', home, { command: 'sleep 32' })
  busy.delete(5180)
  await Bun.sleep(250)
  release()
  await Promise.all([manual, restored])
  expect(listDevProcesses('a').map(({ command }) => command)).toEqual(['sleep 32'])
})
