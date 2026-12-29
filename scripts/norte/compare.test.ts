import { expect, test } from 'bun:test'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { access, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { compare, gapsBetween, parseArgs } from './compare.mjs'
import { captureFresh, claudeMetrics, pinExecutor, soloArgs } from './compare-live.mjs'
import { stop } from './run.mjs'

test('repite por lado si la segunda duración supera el 50 %, se interrumpe y reanuda en serie', async () => {
  const temp = await mkdtemp(path.join(tmpdir(), 'compare-test-'))
  try {
    const output = path.join(temp, 'output')
    const options = parseArgs(['--only', '5'])
    const calls: string[] = []
    const clones: string[] = []
    let active = false
    const interrupted = new AbortController()
    const input = {
      output,
      options,
      tempRoot: temp,
      execute: async (run: { side: string; attempt: number; temp: string; dir: string }) => {
        expect(active).toBe(false)
        active = true
        calls.push(`${run.side}${run.attempt}`)
        clones.push(run.temp)
        await mkdir(path.join(run.temp, 'clone'))
        await writeFile(path.join(run.dir, 'steps.json'), '[]')
        if (run.side === 'A' && run.attempt === 1) interrupted.abort(new Error('interrumpida'))
        active = false
        return { complete: true, elapsed_ms: run.side === 'A' && run.attempt === 2 ? 1501 : 1000 }
      },
    }

    await expect(compare({ ...input, signal: interrupted.signal })).rejects.toThrow('interrumpida')
    expect(calls).toEqual(['A1'])
    expect(JSON.parse(await readFile(path.join(output, '5-A-1/result.json'), 'utf8'))).toEqual({
      complete: true,
      elapsed_ms: 1000,
    })

    await compare(input)
    expect(calls).toEqual(['A1', 'A2', 'A3', 'B1', 'B2'])
    await compare(input)
    expect(calls).toHaveLength(5)
    for (const clone of clones)
      await expect(access(clone)).rejects.toMatchObject({ code: 'ENOENT' })
  } finally {
    await rm(temp, { recursive: true, force: true })
  }
})

test('conserva la evidencia parcial y elimina el clon si un agente falla', async () => {
  const temp = await mkdtemp(path.join(tmpdir(), 'compare-failure-'))
  try {
    const output = path.join(temp, 'output')
    const options = parseArgs(['--only', '5', '--side', 'B', '--runs', '1'])
    const input = { output, options, tempRoot: temp }
    await expect(
      compare({
        ...input,
        async execute(run: { dir: string }) {
          await writeFile(path.join(run.dir, 'partial.log'), 'parcial')
          throw new Error('simulado')
        },
      }),
    ).rejects.toThrow('simulado')
    expect(await readdir(temp)).toEqual(['output'])

    await compare({
      ...input,
      async execute() {
        return { complete: true, elapsed_ms: 42 }
      },
    })
    const archive = (await readdir(output)).find((name) => name.startsWith('.interrumpida-'))
    expect(archive).toBeDefined()
    expect(await readFile(path.join(output, String(archive), '5-B-1/partial.log'), 'utf8')).toBe(
      'parcial',
    )
  } finally {
    await rm(temp, { recursive: true, force: true })
  }
})

test('marca silencios de más de veinte segundos e incluye el inicio y fin de una herramienta', () => {
  const start = Date.parse('2026-12-21T00:00:00Z')
  const steps = [{ started_at: '2026-12-21T00:00:20.000Z', duration_ms: 21_000 }]
  expect(gapsBetween(start, start + 62_000, [], steps)).toEqual([
    { started_at: '2026-12-21T00:00:20.000Z', duration_ms: 21_000 },
    { started_at: '2026-12-21T00:00:41.000Z', duration_ms: 21_000 },
  ])
  expect(gapsBetween(start, start + 62_000, [start + 25_000, start + 51_000], steps)).toEqual([])
})

test('mantiene null para los campos ausentes y conserva un cero informado por Claude', () => {
  expect(
    claudeMetrics({ usage: { input_tokens: 23, cache_read_input_tokens: 0 } }, 'fixture'),
  ).toEqual({
    agent: 'claude',
    role: 'orchestrator',
    model: 'fixture',
    input_tokens: 23,
    cache_read_tokens: 0,
    cache_write_tokens: null,
    output_tokens: null,
    cost_usd: null,
  })
  expect(() => parseArgs(['--only', '1,7'])).toThrow('Argumento inválido')
  expect(() => parseArgs(['--runs'])).toThrow('Argumento inválido')
})

// El test depende de la señal POSIX SIGTERM y de grupos de procesos.
test.skipIf(process.platform === 'win32')(
  'detiene el proceso y el grupo del agente simulado',
  async () => {
    const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], {
      detached: true,
      stdio: 'ignore',
    })
    await once(child, 'spawn')
    const pid = child.pid
    if (!pid) throw new Error('El agente simulado no obtuvo PID')
    await stop(child)
    expect(child.signalCode).toBe('SIGTERM')
    expect(() => process.kill(-pid, 0)).toThrow()
  },
)

test('Claude Code solo corre sin los recortes de OrchestOS', () => {
  const args = soloArgs('claude-opus-5-6', null)
  for (const flag of ['--tools', '--disallowedTools', '--strict-mcp-config', '--settings'])
    expect(args).not.toContain(flag)
  expect(args[args.indexOf('--allowedTools') + 1]).toContain('Bash')
})

test('un navegador que no responde se corta, se nombra y se reintenta con otro', async () => {
  const never = new Promise<never>(() => {})
  const errors: string[] = []
  let opened = 0
  const launch = async () => ({ id: ++opened, close: () => (opened === 1 ? never : null) })
  const shot = await captureFresh(
    launch as never,
    'captura /',
    (browser: { id: number }) => (browser.id === 1 ? never : Promise.resolve('web-390.png')),
    (error: Error) => errors.push(error.message),
    20,
  )
  expect(shot).toBe('web-390.png')
  expect(opened).toBe(2)
  expect(errors).toEqual([
    'Navegador atascado en captura / (20 ms)',
    'Navegador atascado en captura /: cerrar (20 ms)',
  ])
})

test('el pedido que delega usa el mismo ejecutor aunque el orquestador cambie de nivel', () => {
  const role = (name: string, model: string) =>
    `  ${name}:\n    agent: claude\n    model: ${model}\n`
  const tail = role('executor_judgment', 'criterio') + role('reviewer', 'qa')
  expect(pinExecutor(`roles:\n${role('executor', 'mecanico')}${tail}`)).toBe(
    `roles:\n${role('executor', 'criterio')}${tail}`,
  )
  expect(() => pinExecutor('roles:\n')).toThrow('No se pudo fijar el ejecutor')
})
