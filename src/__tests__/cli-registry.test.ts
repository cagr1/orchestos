/**
 * G.4.2 — detección genérica de CLIs. Mismo patrón que engine-cascade.test.ts:
 * override directo de Bun.which, sin mock.module (ver
 * [[reference-bun-mock-module-gotcha]]).
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import {
  _resetCliCapabilityCache,
  detectInstalledClis,
  KNOWN_CLIS,
  provisionCliConfigHome,
  readBoundaryFor,
  supportsRestrictedMode,
} from '../run/executors/cli-registry.ts'

const originalWhich = Bun.which
const tempDirs: string[] = []

afterEach(() => {
  Bun.which = originalWhich
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

describe('detectInstalledClis()', () => {
  it('devuelve una entrada por cada CLI del registro, en el mismo orden', () => {
    ;(Bun as any).which = (_bin: string) => null
    const results = detectInstalledClis()
    expect(results).toHaveLength(KNOWN_CLIS.length)
    expect(results.map((r) => r.id)).toEqual(KNOWN_CLIS.map((d) => d.id))
  })

  it('binario presente → installed:true con el path real de Bun.which', () => {
    ;(Bun as any).which = (bin: string) => (bin === 'claude' ? '/usr/local/bin/claude' : null)
    const results = detectInstalledClis()
    const claude = results.find((r) => r.id === 'claude')!
    expect(claude.installed).toBe(true)
    expect(claude.path).toBe('/usr/local/bin/claude')
  })

  it('binario ausente → installed:false, path:null (nunca inventa una ruta)', () => {
    ;(Bun as any).which = (_bin: string) => null
    const results = detectInstalledClis()
    for (const r of results) {
      expect(r.installed).toBe(false)
      expect(r.path).toBeNull()
    }
  })

  it('detecta múltiples CLIs presentes a la vez, independientes entre sí', () => {
    ;(Bun as any).which = (bin: string) =>
      bin === 'claude' || bin === 'opencode' ? `/fake/${bin}` : null
    const results = detectInstalledClis()
    expect(results.find((r) => r.id === 'claude')!.installed).toBe(true)
    expect(results.find((r) => r.id === 'opencode')!.installed).toBe(true)
    expect(results.find((r) => r.id === 'codex')!.installed).toBe(false)
    expect(results.find((r) => r.id === 'kimi')!.installed).toBe(false)
  })

  it('kimi está en el registro aunque no tenga binario real hoy (sigue detectable cuando exista)', () => {
    expect(KNOWN_CLIS.some((d) => d.id === 'kimi')).toBe(true)
  })

  it('provisiona un home runtime dentro del proyecto, con instrucciones mínimas y settings propios', () => {
    const project = tempDir('orchestos-cli-home-')
    const home = provisionCliConfigHome(project, 'claude')

    expect(home.path).toBe(join(project, '.orchestos', 'agent-home', 'claude'))
    expect(home.settingsPath).toBe(join(home.path, 'settings.json'))
    expect(existsSync(join(home.path, 'CLAUDE.md'))).toBe(true)
    expect(readFileSync(join(home.path, 'CLAUDE.md'), 'utf8')).not.toContain('MemoriesMD')
    // H.9.2 (reabierto 2026-09-06) — este assert exigía
    // `permissions.deny: ['Read(//*)']`. Ese patrón NO acotaba la lectura al
    // proyecto: bloqueaba todo, incluido el propio root (sonda 1, PLAN.md §
    // R.2-bis). El test pasaba porque comprobaba que el archivo se ESCRIBIERA,
    // no que la frontera FUNCIONARA — por eso el ítem se cerró roto. La frontera
    // real vive en los flags del spawn (external.ts); este settings queda vacío.
    expect(JSON.parse(readFileSync(home.settingsPath!, 'utf8'))).toEqual({})
  })

  it('USO.83: un git init posterior no versiona el agent-home', () => {
    const project = tempDir('orchestos-cli-home-nogit-')
    writeFileSync(join(project, 'index.html'), '<h1>hola</h1>')
    provisionCliConfigHome(project, 'claude')
    const git = (...args: string[]) =>
      Bun.spawnSync(['git', ...args], { cwd: project, stdout: 'pipe', stderr: 'pipe' })
    expect(git('init').exitCode).toBe(0)
    expect(git('add', '-A').exitCode).toBe(0)
    const staged = git('diff', '--cached', '--name-only').stdout.toString().trim().split('\n')
    expect(staged).toEqual(['index.html'])
  })

  it('enlaza auth.json de Codex sin copiarlo y la provisión es idempotente', () => {
    const project = tempDir('orchestos-codex-project-')
    const userHome = tempDir('orchestos-codex-user-')
    const authSource = join(userHome, '.codex', 'auth.json')
    mkdirSync(join(userHome, '.codex'), { recursive: true })
    writeFileSync(authSource, '{"secret":"test"}')

    const first = provisionCliConfigHome(project, 'codex', userHome)
    const authTarget = join(first.path, 'auth.json')
    expect(lstatSync(authTarget).isSymbolicLink()).toBe(true)
    expect(readFileSync(authTarget, 'utf8')).toBe('{"secret":"test"}')
    const second = provisionCliConfigHome(project, 'codex', userHome)
    expect(second.path).toBe(first.path)
    expect(lstatSync(authTarget).isSymbolicLink()).toBe(true)

    const regularProject = tempDir('orchestos-codex-regular-')
    const regularAuthTarget = join(regularProject, '.orchestos', 'agent-home', 'codex', 'auth.json')
    mkdirSync(join(regularProject, '.orchestos', 'agent-home', 'codex'), { recursive: true })
    writeFileSync(regularAuthTarget, '{"local":"keep-me"}')
    provisionCliConfigHome(regularProject, 'codex', userHome)
    expect(lstatSync(regularAuthTarget).isSymbolicLink()).toBe(false)
    expect(readFileSync(regularAuthTarget, 'utf8')).toBe('{"local":"keep-me"}')

    const missingProject = tempDir('orchestos-codex-missing-')
    const missing = provisionCliConfigHome(missingProject, 'codex', join(tmpdir(), 'no-auth-home'))
    expect(existsSync(join(missing.path, 'auth.json'))).toBe(false)
  })

  it('limpia solo las cachés de plugins de Codex al aprovisionar el home', () => {
    const project = mkdtempSync(join(tmpdir(), 'orchestos-codex-cache-'))
    const home = join(project, '.orchestos', 'agent-home', 'codex')
    const removed = [
      join(home, 'cache', 'remote_plugin_catalog', 'x.json'),
      join(home, 'plugins', 'cache', 'y.pptx'),
    ]
    const kept = [
      join(home, 'cache', 'codex_apps_tools', 'z.json'),
      join(home, 'sessions', 's.jsonl'),
    ]
    for (const file of [...removed, ...kept]) {
      mkdirSync(dirname(file), { recursive: true })
      writeFileSync(file, 'fixture')
    }

    provisionCliConfigHome(project, 'codex', tmpdir(), home)

    expect(removed.some((file) => existsSync(file))).toBe(false)
    expect(kept.every((file) => existsSync(file))).toBe(true)
    rmSync(project, { recursive: true, force: true })
  })

  it('declara frontera de lectura solo para Claude; los demás CLIs quedan en none', () => {
    expect(KNOWN_CLIS.find((cli) => cli.id === 'claude')?.readBoundary).toEqual({
      kind: 'project-root',
      mechanism: 'restricted-flag',
    })
    expect(
      KNOWN_CLIS.filter((cli) => cli.id !== 'claude').every(
        (cli) => cli.readBoundary.kind === 'none',
      ),
    ).toBe(true)
  })
})

// H.9.2 (reabierto 2026-09-06) — la frontera declarada es una intención; lo que
// importa es si el binario instalado la sostiene. Sonda inyectable, nunca spawn
// real dentro del test (misma regla que ToolchainProbe tras el incidente de CI
// del 2026-08-01: un test no debe afirmar sobre el PATH del host).
describe('H.9.2 — capability de frontera verificada contra el binario', () => {
  it('invalida la capability real al reemplazar el ejecutable en la misma ruta', () => {
    const root = mkdtempSync(join(tmpdir(), 'orchestos-capability-'))
    const binary = join(root, 'claude')
    const originalSpawnSync = Bun.spawnSync
    let calls = 0
    try {
      writeFileSync(binary, 'new')
      ;(Bun as any).which = () => binary
      ;(Bun as any).spawnSync = (args: string[]) => {
        calls++
        return {
          exitCode: 0,
          stdout: Buffer.from(
            readFileSync(args[0]!, 'utf8') === 'new' ? '  --restricted  mode' : '  --settings',
          ),
        }
      }
      expect(supportsRestrictedMode('claude')).toBe(true)
      expect(supportsRestrictedMode('claude')).toBe(true)
      expect(calls).toBe(1)
      writeFileSync(binary, 'old-version')
      expect(supportsRestrictedMode('claude')).toBe(false)
      expect(calls).toBe(2)
    } finally {
      Bun.spawnSync = originalSpawnSync
      rmSync(root, { recursive: true, force: true })
    }
  })
  const claude = KNOWN_CLIS.find((c) => c.id === 'claude')!
  // Fragmento textual del `--help` real de Claude Code 2.1.263.
  const helpNuevo = `  --replay-user-messages   Re-emit user messages
  --restricted                          Restricted mode: removes the built-in
                                        tools that run commands or code
  --settings <file-or-json>             Path to a settings JSON file`
  const helpViejo = `  --replay-user-messages   Re-emit user messages
  --settings <file-or-json>             Path to a settings JSON file`

  beforeEach(() => _resetCliCapabilityCache())

  it('cachea un fallo transitorio por 30 s y luego vuelve a sondear', () => {
    let calls = 0
    let now = 0
    const probe = () => (++calls === 1 ? null : helpNuevo)
    const options = { cache: true, now: () => now }
    expect(supportsRestrictedMode(process.execPath, probe, options)).toBe(false)
    now = 10_000
    expect(supportsRestrictedMode(process.execPath, probe, options)).toBe(false)
    expect(calls).toBe(1)
    now = 31_000
    expect(supportsRestrictedMode(process.execPath, probe, options)).toBe(true)
    expect(calls).toBe(2)
  })

  it('cachea un no definitivo aunque la siguiente sonda ofrecería --restricted', () => {
    let calls = 0
    const probe = () => (++calls === 1 ? helpViejo : helpNuevo)
    expect(supportsRestrictedMode(process.execPath, probe, { cache: true })).toBe(false)
    expect(supportsRestrictedMode(process.execPath, probe, { cache: true })).toBe(false)
    expect(calls).toBe(1)
  })

  it('cachea un sí definitivo aunque la siguiente sonda fallaría', () => {
    let calls = 0
    const probe = () => (++calls === 1 ? helpNuevo : null)
    expect(supportsRestrictedMode(process.execPath, probe, { cache: true })).toBe(true)
    expect(supportsRestrictedMode(process.execPath, probe, { cache: true })).toBe(true)
    expect(calls).toBe(1)
  })

  it('binario con --restricted → conserva la frontera project-root', () => {
    expect(readBoundaryFor(claude, () => helpNuevo)).toEqual({
      kind: 'project-root',
      mechanism: 'restricted-flag',
    })
  })

  it('binario SIN --restricted → degrada a none con motivo accionable (fail-closed)', () => {
    const boundary = readBoundaryFor(claude, () => helpViejo)
    expect(boundary.kind).toBe('none')
    expect((boundary as { reason: string }).reason).toContain('2.1.248')
  })

  it('binario ausente o que falla → degrada a none, nunca asume la capability', () => {
    expect(readBoundaryFor(claude, () => null).kind).toBe('none')
  })

  it('no confunde otro flag que contenga el texto con el flag real', () => {
    // Un `--help` que menciona "--restricted" solo dentro de una descripción no
    // acredita el flag: sin esto, cualquier texto suelto abriría la frontera.
    const mencionSuelta = '  --foo   Use this instead of --restricted mode\n'
    expect(readBoundaryFor(claude, () => mencionSuelta).kind).toBe('none')
  })

  it('cachea la sonda REAL, pero nunca una inyectada (un cache que ignora su entrada miente)', () => {
    // Bug encontrado en el gate en vivo del 2026-09-06: con cache indiscriminado,
    // simular un binario viejo devolvía `project-root` porque la llamada anterior
    // (sonda real) ya había cacheado `true` — la degradación fail-closed quedaba
    // silenciosamente desactivada.
    expect(readBoundaryFor(claude, () => helpNuevo).kind).toBe('project-root')
    expect(readBoundaryFor(claude, () => helpViejo).kind).toBe('none')
    expect(readBoundaryFor(claude, () => helpNuevo).kind).toBe('project-root')
  })

  it('un CLI sin frontera declarada no la gana por tener el binario nuevo', () => {
    const codex = KNOWN_CLIS.find((c) => c.id === 'codex')!
    expect(readBoundaryFor(codex, () => helpNuevo).kind).toBe('none')
  })
})

it('action approval is a declared CLI capability; unsupported task engines use full', async () => {
  const { actionApprovalPolicy, KNOWN_CLIS } = await import('../run/executors/cli-registry.ts')
  const { cliForTaskEngine } = await import('../run/executors/task-engines.ts')
  expect(KNOWN_CLIS.filter((cli) => cli.supportsActionApproval).map((cli) => cli.id)).toEqual([
    'claude',
    'codex',
    'opencode',
  ])
  for (const mode of ['supervised', 'auto-edit', 'full'] as const) {
    expect(actionApprovalPolicy('codex', mode)).toMatchObject({
      approvalMode: mode,
      requestedApprovalMode: mode,
      approvalCli: 'Codex',
    })
    expect(actionApprovalPolicy('external', mode)).toMatchObject({
      approvalMode: mode,
      requestedApprovalMode: mode,
      approvalCli: 'Claude Code',
    })
    expect(actionApprovalPolicy('opencode', mode)).toMatchObject({
      approvalMode: mode,
      requestedApprovalMode: mode,
      approvalCli: 'opencode',
    })
    for (const engine of ['single-shot', 'agentic']) {
      expect(actionApprovalPolicy(engine, mode)).toMatchObject({
        approvalMode: 'full',
        requestedApprovalMode: mode,
        approvalCli: ['external', 'opencode'].includes(engine)
          ? KNOWN_CLIS.find((cli) => cli.id === cliForTaskEngine(engine))!.label
          : 'API',
      })
    }
  }
  expect(actionApprovalPolicy('codex').approvalMode).toBe('full')
})
