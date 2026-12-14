import { afterAll, expect, test } from 'bun:test'
import {
  chmodSync,
  copyFileSync,
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  captureOutput,
  copyWorkspace,
  redactPartialKeys,
  resolveToolchain,
  runVerification,
  VerificationDenied,
  verificationSandboxAvailable,
  verificationSandboxProfile,
} from './verification.ts'

const roots: string[] = []
afterAll(() => roots.forEach((root) => rmSync(root, { recursive: true, force: true })))

function folder(): string {
  const root = mkdtempSync(join(tmpdir(), 'orchestos-verification-test-'))
  roots.push(root)
  return root
}

function project(scripts: Record<string, string>, files: Record<string, string> = {}): string {
  const root = folder()
  writeFileSync(join(root, 'bun.lock'), '')
  writeFileSync(join(root, 'package.json'), JSON.stringify({ scripts }))
  for (const [name, content] of Object.entries(files)) writeFileSync(join(root, name), content)
  return root
}

test.skipIf(process.platform === 'win32')(
  'la copia omite secretos, enlaces que salen del proyecto y enlaces duros',
  async () => {
    const outside = folder()
    writeFileSync(join(outside, 'secret'), 'S')
    const root = folder()
    for (const name of [
      '.env',
      '.npmrc',
      'server.pem',
      'credentials.json',
      'orchestos.config.yaml',
      'kept.ts',
    ])
      writeFileSync(join(root, name), 'x')
    mkdirSync(join(root, 'node_modules/pkg/credentials'), { recursive: true })
    writeFileSync(join(root, 'node_modules/pkg/credentials/index.js'), 'x')
    symlinkSync(join(outside, 'secret'), join(root, 'escape'))
    symlinkSync(outside, join(root, 'escape-dir'))
    symlinkSync('.env', join(root, 'env-alias'))
    symlinkSync(join(root, 'kept.ts'), join(root, 'alias.ts'))
    linkSync(join(outside, 'secret'), join(root, 'hard'))
    const copy = join(folder(), 'project')
    await copyWorkspace(root, copy)
    expect(readdirSync(copy).sort()).toEqual(['alias.ts', 'kept.ts', 'node_modules'])
    expect(existsSync(join(copy, 'node_modules/pkg/credentials/index.js'))).toBe(true)
  },
)

test('sin sandbox no ejecuta nada', async () => {
  const root = project({ test: 'echo ran' })
  await expect(runVerification(root, 'test', { sandboxAvailable: () => false })).rejects.toThrow(
    VerificationDenied,
  )
  expect(verificationSandboxAvailable('linux', () => true)).toBe(false)
  expect(verificationSandboxAvailable('darwin', () => false)).toBe(false)
})

test('un check sin script en el perfil se deniega', async () => {
  const root = project({ test: 'echo ran' })
  await expect(runVerification(root, 'lint', { sandboxAvailable: () => true })).rejects.toThrow(
    'no "lint" script',
  )
})

const sandboxed = test.skipIf(!verificationSandboxAvailable())

sandboxed('éxito, fallo y corrección sin tocar el proyecto', async () => {
  const root = project(
    { test: 'bun test', build: 'echo built > out.txt', lint: 'exit 3' },
    { 'a.test.ts': "import {test,expect} from 'bun:test'\ntest('a',()=>expect(1).toBe(2))\n" },
  )
  expect((await runVerification(root, 'test')).exitCode).toBe(1)
  writeFileSync(
    join(root, 'a.test.ts'),
    "import {test,expect} from 'bun:test'\ntest('a',()=>expect(1).toBe(1))\n",
  )
  expect((await runVerification(root, 'test')).exitCode).toBe(0)
  expect((await runVerification(root, 'lint')).exitCode).toBe(3)
  expect((await runVerification(root, 'build')).exitCode).toBe(0)
  expect(existsSync(join(root, 'out.txt'))).toBe(false)
})

sandboxed('sin HOME, secretos, red, escrituras fuera ni señales a otros procesos', async () => {
  const outside = folder()
  writeFileSync(join(outside, 'secret'), 'outside-secret')
  const server = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => new Response('net') })
  const victim = Bun.spawn(['/bin/sleep', '30'])
  try {
    const root = project(
      { test: 'bun probe.ts' },
      {
        '.env': 'TOKEN=inside-secret',
        'probe.ts': `
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
const attempt = async (name: string, fn: () => unknown) => {
  try { await fn(); console.log(name, 'ALLOWED') } catch { console.log(name, 'denied') }
}
await attempt('outside', () => readFileSync(${JSON.stringify(join(outside, 'secret'))}))
await attempt('home', () => readdirSync(${JSON.stringify(homedir())}))
await attempt('write', () => writeFileSync(${JSON.stringify(join(outside, 'written'))}, 'x'))
await attempt('network', () => fetch('http://127.0.0.1:${server.port}'))
await attempt('signal', () => process.kill(${victim.pid}, 'SIGKILL'))
console.log('dotenv', existsSync('.env'), process.env.TOKEN ?? 'unset')
console.log('env', Object.keys(process.env).includes('USER'))
`,
      },
    )
    const result = await runVerification(root, 'test')
    expect(result.exitCode).toBe(0)
    for (const name of ['outside', 'home', 'write', 'network', 'signal'])
      expect(result.output).toContain(`${name} denied`)
    expect(result.output).toContain('dotenv false unset')
    expect(result.output).toContain('env false')
    expect(victim.killed).toBe(false)
    expect(existsSync(join(outside, 'written'))).toBe(false)
  } finally {
    victim.kill()
    server.stop(true)
  }
})

sandboxed(
  'timeout y cancelación matan el grupo; la salida queda acotada y redactada',
  async () => {
    const root = project(
      { test: 'sleep 30 & sleep 30', build: 'bun noisy.ts' },
      {
        'noisy.ts': `console.log('x'.repeat(100000)); console.log('sk-' + 'ant-api03-' + 'a'.repeat(95))`,
      },
    )
    const timed = await runVerification(root, 'test', { timeoutMs: 1500 })
    expect(timed).toMatchObject({ timedOut: true, cancelled: false })
    const controller = new AbortController()
    setTimeout(() => controller.abort(), 1500)
    const cancelled = await runVerification(root, 'test', { signal: controller.signal })
    expect(cancelled).toMatchObject({ timedOut: false, cancelled: true })
    const noisy = await runVerification(root, 'build')
    expect(noisy.output.length).toBeLessThanOrEqual(8000)
    expect(noisy.output).toContain('[REDACTED')
  },
  20_000,
)

function fakeNode(npmLayout = 'lib/node_modules/npm') {
  const prefix = realpathSync(folder())
  mkdirSync(join(prefix, 'bin'))
  mkdirSync(join(prefix, npmLayout, 'bin'), { recursive: true })
  writeFileSync(join(prefix, 'bin/node'), '')
  writeFileSync(join(prefix, npmLayout, 'bin/npm-cli.js'), '')
  symlinkSync(join(prefix, npmLayout, 'bin/npm-cli.js'), join(prefix, 'bin/npm'))
  return { prefix, locate: (name: string) => join(prefix, 'bin', name) }
}

test.skipIf(process.platform === 'win32')(
  'de una instalación de Node no se abre el prefijo',
  () => {
    const { prefix, locate } = fakeNode()
    for (const manager of ['bun', 'npm'] as const) {
      const tools = resolveToolchain(manager, 'test', locate)
      const profile = verificationSandboxProfile('/tmp/x', tools.readable, tools.readableFiles)
      expect(profile).not.toContain(`(subpath "${prefix}")`)
      expect(profile).not.toContain(`(subpath "${prefix}/lib")`)
      expect(profile).toContain(`(literal "${prefix}/bin/node")`)
    }
    expect(resolveToolchain('npm', 'test', locate).readable).toEqual([
      join(prefix, 'lib/node_modules/npm'),
    ])
    expect(() => resolveToolchain('npm', 'test', fakeNode('share/tool').locate)).toThrow(
      'cannot be isolated',
    )
  },
)

sandboxed('un script llama a bun aunque el binario del dashboard no se llame bun', async () => {
  // El paquete npm `bun` instala `bun.exe`; `bun run` lo antepone al PATH del dashboard.
  const bin = join(folder(), 'bun.exe')
  try {
    linkSync(realpathSync(process.execPath), bin)
  } catch {
    copyFileSync(realpathSync(process.execPath), bin)
    chmodSync(bin, 0o755)
  }
  const root = project(
    { test: 'bun test' },
    { 'a.test.ts': "import {test,expect} from 'bun:test'\ntest('a',()=>expect(1).toBe(1))\n" },
  )
  const result = await runVerification(root, 'test', { bunPath: bin })
  expect(result.output).not.toContain('command not found')
  expect(result.exitCode).toBe(0)
})

sandboxed('sin seguimiento de procesos no ejecuta nada', async () => {
  const root = project({ test: 'echo ran' })
  await expect(runVerification(root, 'test', { trackProcesses: () => null })).rejects.toThrow(
    'cannot be tracked',
  )
})

sandboxed(
  'los hijos con grupo propio no sobreviven al final, al timeout ni a la cancelación',
  async () => {
    // Cada hijo desacoplado anota su PID; `bystander` es ajeno y debe seguir vivo.
    const detaching = `
import { spawn, spawnSync } from 'node:child_process'
const child = spawn('/bin/sleep', ['60'], { detached: true, stdio: 'ignore' })
child.unref()
const nested = spawnSync('/usr/bin/sandbox-exec', ['-p', '(version 1)(allow default)', '/usr/bin/true'])
console.log('child', child.pid, 'nested', nested.status === 0 ? 'ALLOWED' : 'denied')
if (process.argv[2] === 'hang') await Bun.sleep(60000)
`
    const root = project(
      { test: 'bun escape.ts', build: 'bun escape.ts hang' },
      { 'escape.ts': detaching },
    )
    const bystander = Bun.spawn(['/bin/sleep', '60'])
    const alive = (pid: number) => {
      try {
        process.kill(pid, 0)
        return true
      } catch {
        return false
      }
    }
    const pids: number[] = []
    const gone = async (output: string) => {
      const pid = Number(output.match(/child (\d+)/)?.[1])
      expect(pid).toBeGreaterThan(1)
      pids.push(pid)
      for (let i = 0; i < 100 && alive(pid); i++) await Bun.sleep(20)
      expect(alive(pid)).toBe(false)
    }
    try {
      const normal = await runVerification(root, 'test')
      expect(normal.exitCode).toBe(0)
      expect(normal.output).toContain('nested denied')
      await gone(normal.output)
      const timed = await runVerification(root, 'build', { timeoutMs: 3000 })
      expect(timed.timedOut).toBe(true)
      await gone(timed.output)
      const controller = new AbortController()
      setTimeout(() => controller.abort(), 3000)
      const cancelled = await runVerification(root, 'build', { signal: controller.signal })
      expect(cancelled.cancelled).toBe(true)
      await gone(cancelled.output)
      expect(alive(bystander.pid)).toBe(true)
    } finally {
      bystander.kill()
      for (const pid of pids) if (alive(pid)) process.kill(pid, 'SIGKILL')
    }
  },
  30_000,
)

sandboxed.skipIf(!Bun.which('node') || !Bun.which('npm'))(
  'un proyecto npm con el Node de esta máquina ejecuta o se deniega con motivo',
  async () => {
    const root = folder()
    writeFileSync(join(root, 'package-lock.json'), '{}')
    writeFileSync(
      join(root, 'package.json'),
      JSON.stringify({ scripts: { test: 'npm run inner', inner: 'node -e "console.log(41+1)"' } }),
    )
    try {
      const result = await runVerification(root, 'test')
      expect(result.output).toContain('42')
      expect(result.exitCode).toBe(0)
    } catch (error) {
      expect(error).toBeInstanceOf(VerificationDenied)
      expect((error as Error).message).toContain('cannot be isolated')
    }
  },
  20_000,
)

test('una clave privada recortada, sin pie o sin tipo no llega al agente', () => {
  const tail = `${'A'.repeat(100)}MARKER\n-----END RSA PRIVATE KEY-----\nafter`
  expect(redactPartialKeys(tail)).toBe('[REDACTED]\nafter')
  expect(redactPartialKeys('ok\n-----BEGIN RSA PRIVATE KEY-----\nMARKER')).toBe('ok\n[REDACTED]')
  expect(
    redactPartialKeys(
      ['-----BEGIN ', 'PRIVATE KEY-----\nMARKER\n-----END ', 'PRIVATE KEY-----\nafter'].join(''),
    ),
  ).toBe('[REDACTED]\nafter')
  expect(redactPartialKeys('plain output')).toBe('plain output')
})

async function captured(chunks: string[]): Promise<string> {
  const encoder = new TextEncoder()
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk))
      controller.close()
    },
  })
  const capture = captureOutput(stream)
  await capture.done
  return capture.text()
}

test('una clave partida entre fragmentos o recortada sin pie no llega al agente', async () => {
  const split = await captured(['-----BEGIN PRIVATE KEY-----\nQUFBQUFB\n', 'QkJCQkJC\n'])
  expect(split).not.toContain('QkJC')
  expect(split).not.toContain('QUFB')
  const long = await captured([
    'ok\n-----BEGIN RSA PRIVATE KEY-----\n',
    'A'.repeat(70_000),
    'MARKER',
  ])
  expect(long).not.toContain('MARKER')
  expect(await captured(['plain', ' output'])).toBe('plain output')
})
