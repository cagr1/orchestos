import { afterEach, describe, expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  brokenBinaryError,
  directCommand,
  killTree,
  spawnCli,
  spawnTree,
  terminateTree,
  treeSpawnOptions,
} from './process-tree.ts'

const roots: string[] = []
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})
function root() {
  const dir = mkdtempSync(join(tmpdir(), 'aud22-tree-'))
  roots.push(dir)
  return dir
}
function gone(pid: number) {
  expect(() => process.kill(pid, 0)).toThrow('No such process')
}
test.skipIf(process.platform === 'win32')(
  'terminateTree kills the child and grandchild',
  async () => {
    const dir = root()
    const script = join(dir, 'cli')
    writeFileSync(script, '#!/bin/sh\n/bin/sleep 300 &\necho $! > grandchild\nwait\n', {
      mode: 0o755,
    })
    const proc = spawnTree([script], { cwd: dir, stdout: 'ignore', stderr: 'ignore' })
    try {
      for (let i = 0; i < 400 && !Bun.file(join(dir, 'grandchild')).size; i++) await Bun.sleep(10)
      expect(Bun.file(join(dir, 'grandchild')).size).toBeGreaterThan(0)
      const pid = Number(readFileSync(join(dir, 'grandchild'), 'utf8'))
      await terminateTree(proc, 100)
      await Bun.sleep(100)
      gone(proc.pid)
      gone(pid)
    } finally {
      try {
        process.kill(-proc.pid, 'SIGKILL')
      } catch {}
    }
  },
  8000,
)
test.skipIf(process.platform === 'win32')(
  'exiting before graceMs still kills a grandchild that ignores SIGTERM',
  async () => {
    const dir = root()
    const script = join(dir, 'cli')
    writeFileSync(
      script,
      "#!/bin/sh\n(trap '' TERM; exec /bin/sleep 30) >/dev/null 2>&1 &\necho $!\nwait\n",
      {
        mode: 0o755,
      },
    )
    const tree = join(import.meta.dir, 'process-tree.ts')
    const code = `import { spawnTree, terminateTree } from ${JSON.stringify(tree)}
const p = spawnTree([${JSON.stringify(script)}], { stdout: 'pipe', stderr: 'ignore' })
const r = p.stdout.getReader(); const { value } = await r.read(); console.log(new TextDecoder().decode(value).trim())
await Bun.sleep(100); await terminateTree(p, 5000)`
    const out = Bun.spawnSync([process.execPath, '-e', code], { cwd: dir, timeout: 4000 })
    const pid = Number(out.stdout.toString().trim())
    expect(pid).toBeGreaterThan(0)
    await Bun.sleep(200)
    gone(pid)
  },
)
test.skipIf(process.platform === 'win32')(
  'terminateTree escalates when SIGTERM is ignored',
  async () => {
    const dir = root()
    const script = join(dir, 'cli')
    writeFileSync(
      script,
      "#!/bin/sh\ntrap '' TERM\necho ready > ready\nwhile :; do /bin/sleep 1; done\n",
      { mode: 0o755 },
    )
    const proc = spawnTree([script], { cwd: dir, stdout: 'ignore', stderr: 'ignore' })
    try {
      for (let i = 0; i < 400 && !Bun.file(join(dir, 'ready')).size; i++) await Bun.sleep(10)
      expect(Bun.file(join(dir, 'ready')).size).toBeGreaterThan(0)
      const start = Date.now()
      await terminateTree(proc, 100)
      expect(Date.now() - start).toBeLessThan(1100)
      gone(proc.pid)
    } finally {
      try {
        process.kill(-proc.pid, 'SIGKILL')
      } catch {}
    }
  },
  8000,
)

test.skipIf(process.platform === 'win32')(
  'terminateTree kills a grandchild that ignores SIGTERM after the leader exits',
  async () => {
    const dir = root()
    const script = join(dir, 'cli')
    writeFileSync(
      script,
      "#!/bin/sh\n(trap '' TERM; exec /bin/sleep 300) &\necho $! > grandchild\nwait\n",
      { mode: 0o755 },
    )
    const proc = spawnTree([script], { cwd: dir, stdout: 'ignore', stderr: 'ignore' })
    try {
      for (let i = 0; i < 400 && !Bun.file(join(dir, 'grandchild')).size; i++) await Bun.sleep(10)
      expect(Bun.file(join(dir, 'grandchild')).size).toBeGreaterThan(0)
      const pid = Number(readFileSync(join(dir, 'grandchild'), 'utf8'))
      await terminateTree(proc, 100)
      await Bun.sleep(300)
      gone(proc.pid)
      gone(pid)
    } finally {
      try {
        process.kill(-proc.pid, 'SIGKILL')
      } catch {}
    }
  },
  8000,
)

test('WIN.6c — en Windows no se lanza detached (abriría una consola visible) y se oculta la ventana', () => {
  expect(treeSpawnOptions('win32')).toEqual({ detached: false, windowsHide: true })
  expect(treeSpawnOptions('darwin')).toEqual({ detached: true })
  expect(treeSpawnOptions('linux')).toEqual({ detached: true })
})

test('a group macOS refuses to signal (EPERM) falls back to the process instead of throwing', () => {
  if (process.platform === 'win32') return
  const original = process.kill
  const signals: string[] = []
  process.kill = (() => {
    throw Object.assign(new Error('kill() failed: EPERM'), { code: 'EPERM' })
  }) as typeof process.kill
  try {
    expect(() =>
      killTree({ pid: 4242, kill: (signal) => signals.push(signal) }, 'SIGKILL'),
    ).not.toThrow()
  } finally {
    process.kill = original
  }
  expect(signals).toEqual(['SIGKILL'])
})

test.skipIf(process.platform === 'win32')(
  'a binary that cannot be executed reports a reinstall message instead of ENOEXEC',
  () => {
    const dir = root()
    const binary = join(dir, 'claude')
    writeFileSync(binary, 'echo "claude native binary not installed"\n', { mode: 0o755 })
    let thrown: unknown
    try {
      spawnCli([binary, '--version'], { stdout: 'pipe' })
    } catch (error) {
      thrown = error
    }
    expect(thrown).toMatchObject({ code: 'ENOEXEC', broken: true })
    expect((thrown as Error).message).toBe(
      `claude is not installed correctly (${binary} cannot be executed). Reinstall it in Settings → Providers.`,
    )
  },
)

test.skipIf(process.platform === 'win32')(
  'a project script without exec permission keeps its own error outside agent CLIs',
  () => {
    const dir = root()
    const script = join(dir, 'test.sh')
    writeFileSync(script, '#!/bin/sh\necho ok\n', { mode: 0o644 })
    expect(() => spawnTree([script], { stdout: 'pipe' })).toThrow(/EACCES/)
  },
)

test('other spawn errors pass through untouched', () => {
  const original = Object.assign(new Error('nope'), { code: 'ENOENT' })
  expect(brokenBinaryError('/x/claude', original)).toBe(original)
})

describe('directCommand', () => {
  const shim = (target: string) => {
    const folder = mkdtempSync(join(tmpdir(), 'orchestos-shim-'))
    const path = join(folder, 'tool.cmd')
    writeFileSync(path, `@ECHO off\r\n"%_prog%"  "%dp0%\\${target}" %*\r\n`)
    writeFileSync(join(folder, 'node.exe'), '')
    return { folder, path }
  }
  const prompt = 'line "one"\nline & two'

  test('launches the program behind an npm shim on Windows', () => {
    const js = shim('node_modules\\tool\\cli.js')
    const exe = shim('node_modules\\tool\\tool.exe')
    const [node, script, ...rest] = directCommand([js.path, prompt], '', 'win32')
    expect([node, script].map((path) => path!.replaceAll('/', '\\').split('\\').at(-1))).toEqual([
      'node.exe',
      'cli.js',
    ])
    expect(rest).toEqual([prompt])
    expect(directCommand([exe.path, prompt], '', 'win32').at(0)).toEndWith('tool.exe')
    for (const { folder } of [js, exe]) rmSync(folder, { recursive: true, force: true })
  })

  test('leaves every other command alone', () => {
    const { folder, path } = shim('cli.js')
    expect(directCommand([path, 'a'], '', 'darwin')).toEqual([path, 'a'])
    expect(directCommand(['/bin/tool', 'a'], '', 'win32')).toEqual(['/bin/tool', 'a'])
    writeFileSync(path, '@echo custom wrapper')
    expect(directCommand([path, 'a'], '', 'win32')).toEqual([path, 'a'])
    expect(() => directCommand([path, 'a\nb'], '', 'win32')).toThrow('batch file')
    writeFileSync(path, '@echo off\r\n"C:\\bun.exe" "C:\\my cli.ts" %*\r\n')
    expect(directCommand([path, 'a\nb'], '', 'win32')).toEqual([
      'C:\\bun.exe',
      'C:\\my cli.ts',
      'a\nb',
    ])
    rmSync(folder, { recursive: true, force: true })
  })
})
