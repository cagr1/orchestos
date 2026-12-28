import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join, resolve, sep } from 'node:path'
import { parseJson, z } from '../boundary/index.ts'
import { checkStreamHeader, checkText } from '../prompts/run-text.ts'
import type { Check, WebCriterion } from '../tasks/schema.ts'
import type { DeadClick } from '../verify/dead-clicks.ts'
import type { ScenarioOutcome } from '../verify/scenarios.ts'
import { detectWeb } from '../verify/web.ts'
import { classifyCheckFailure } from './check-failure.ts'
import { detectDotnet, dotnetArgs, dotnetEnvironmentFailure, dotnetUnverified } from './dotnet.ts'
import { jsSyntaxCheckForHtmlFile, jsSyntaxCheckForJsFile } from './html-script-check.ts'
import type { RunLogger } from './logger.ts'
import { PathPolicyError, resolveProjectCwd, safeChildEnv } from './path-policy.ts'
import { spawnTree, terminateTree } from './process-tree.ts'

const DEFAULT_TIMEOUT_MS = 60_000
const OUTPUT_LIMIT = 2_000
const TSC_TIMEOUT_MS = 120_000
const PROJECT_SCRIPT_TIMEOUT_MS = 300_000
const JS_CHECK_TIMEOUT_MS = 15_000
const TEST_ASSERTION_CHECK_TIMEOUT_MS = 15_000

function commandArgument(value: string): string {
  if (value.includes('"') && !value.includes("'")) return `'${value}'`
  if (/\s|'/.test(value)) return `"${value}"`
  return value
}

function commandAvailable(command: string, args: string[]): boolean {
  try {
    return Bun.spawnSync([command, ...args]).exitCode === 0
  } catch {
    return false
  }
}

/** Checks deterministas derivados del perfil de lenguaje, cuando el proyecto
 * tiene el manifiesto correspondiente y el toolchain está disponible. La
 * ausencia se reporta antes como missing/blocked por roadmap-context.ts. */
export function roadmapChecksFor(output: string[], effectiveRoot: string): Check[] {
  const checks: Check[] = []
  if (
    output.some((p) => p.endsWith('.rs')) &&
    existsSync(join(effectiveRoot, 'Cargo.toml')) &&
    commandAvailable('cargo', ['--version'])
  ) {
    checks.push({ cmd: 'cargo test', timeout_ms: DEFAULT_TIMEOUT_MS })
  }
  if (
    output.some((p) => p.endsWith('.go')) &&
    existsSync(join(effectiveRoot, 'go.mod')) &&
    commandAvailable('go', ['version'])
  ) {
    checks.push({ cmd: 'go test ./...', timeout_ms: DEFAULT_TIMEOUT_MS })
  }
  return checks
}

function testAssertionCheckFor(path: string): Check {
  const checker = resolve(import.meta.dir, '../../scripts/check-test-assertions.ts')
  return {
    cmd: `${commandArgument(process.execPath)} run ${commandArgument(checker)} ${commandArgument(path)}`,
    timeout_ms: TEST_ASSERTION_CHECK_TIMEOUT_MS,
    trusted: true,
  }
}

export function webVerifyChecksFor(
  root: string,
  outDir: string,
  built: boolean,
  criteria: Array<{ index: number; criterion: WebCriterion }> = [],
  pages?: string[],
  pageOutputs?: string[],
): Check[] {
  // Con criterios web la sonda corre aunque no haya sitio: así falla con motivo en vez de omitirse.
  if (detectWeb(root).kind === 'none' && criteria.length === 0) return []
  const checker = resolve(import.meta.dir, '../../scripts/verify-web.ts')
  const encoded = (flag: string, value: unknown[]) =>
    ` --${flag} b64:${Buffer.from(JSON.stringify(value)).toString('base64')}`
  return [
    {
      cmd: `${commandArgument(process.execPath)} run ${commandArgument(checker)} --root ${commandArgument(root)} --out ${commandArgument(outDir)}${built ? ' --no-build' : ''}${criteria.length ? encoded('criteria', criteria) : ''}${pages?.length ? encoded('pages', pages) : ''}${pageOutputs?.length ? encoded('page-outputs', pageOutputs) : ''}`,
      timeout_ms: 600_000,
      trusted: true,
    },
  ]
}

export function packageManagerFor(root: string): string {
  return existsSync(join(root, 'bun.lock')) || existsSync(join(root, 'bun.lockb'))
    ? 'bun'
    : existsSync(join(root, 'pnpm-lock.yaml'))
      ? 'pnpm'
      : existsSync(join(root, 'yarn.lock'))
        ? 'yarn'
        : 'npm'
}

export function projectScriptChecksFor(effectiveRoot: string): Check[] {
  const schema = z.object({ scripts: z.record(z.string(), z.unknown()).optional() })
  try {
    const parsed = parseJson(schema, readFileSync(join(effectiveRoot, 'package.json'), 'utf-8'))
    if (!parsed.ok || !parsed.data.scripts) return []
    const scripts = parsed.data.scripts
    const pm = packageManagerFor(effectiveRoot)
    const checks: Check[] = []
    if (typeof scripts.build === 'string' && scripts.build.trim()) {
      checks.push({ cmd: `${pm} run build`, timeout_ms: PROJECT_SCRIPT_TIMEOUT_MS })
    }
    if (
      typeof scripts.test === 'string' &&
      scripts.test.trim() &&
      !scripts.test.includes('no test specified')
    ) {
      checks.push({ cmd: `${pm} run test`, timeout_ms: PROJECT_SCRIPT_TIMEOUT_MS })
    }
    return checks
  } catch {
    return []
  }
}

/**
 * D3 finding (Mes 14, 2026-06-25): a task with no explicit `checks:` only gets
 * validated by the LLM QA judge (qa.ts), which approved a generated test file that
 * didn't even compile (wrong test framework import, missing Task fields). These are
 * sensible defaults for code-output tasks that don't declare their own checks —
 * explicit `checks:` always wins (this is never consulted if the task has any).
 *
 * A.5 (Mes 22 / IDEAS #36): cierra el hueco análogo para JS embebido en `.html`/`.js`
 * que dejó pasar el bug de Mes 20/C.1 — `:` en vez de `+` en una concatenación dentro
 * de `<script>` no lo detectaron ni `tsc` (cubre `.ts/.tsx`) ni el QA-LLM. Se valida
 * con `node --check` sobre el código extraído, sin ejecutar — mismo principio que
 * `tsc --noEmit`.
 *
 * Los checks de TS/JS-test siguen gateados por la presencia de `node_modules` (un
 * worktree fresco sin deps no debe producir fails falsos por módulos no resueltos);
 * los checks de sintaxis JS NO — `node --check` solo parsea, no carga deps.
 * ERP.4.6 (2026-10-13): `tsc --noEmit` también requiere `tsconfig.json`; sin él,
 * TypeScript muestra la ayuda y sale con error, haciendo fallar tareas válidas.
 * USO.61.2 (2026-12-01): los scripts build/test del proyecto sustituyen los defaults de Bun.
 */
export function defaultChecksFor(output: string[], effectiveRoot: string): Check[] {
  const checks: Check[] = []
  const hasNodeModules = existsSync(join(effectiveRoot, 'node_modules'))

  if (hasNodeModules) {
    const scripts = projectScriptChecksFor(effectiveRoot)
    if (scripts.length > 0) {
      checks.push(...scripts)
    } else {
      if (
        existsSync(join(effectiveRoot, 'tsconfig.json')) &&
        output.some((p) => p.endsWith('.ts') || p.endsWith('.tsx'))
      ) {
        checks.push({ cmd: 'bunx tsc --noEmit', timeout_ms: TSC_TIMEOUT_MS })
      }
      for (const p of output) {
        if (p.endsWith('.test.ts') || p.endsWith('.test.tsx')) {
          checks.push({ cmd: `bun test ${commandArgument(p)}` })
        }
      }
    }
  }

  // K.3 — a test file with zero assertions passes `bun test` vacuously. This
  // static check is independent of node_modules and therefore also runs in a
  // fresh worktree. Missing files are left to the output contract check.
  for (const p of output) {
    if (
      (p.endsWith('.test.ts') || p.endsWith('.test.tsx')) &&
      existsSync(resolve(effectiveRoot, p))
    ) {
      checks.push(testAssertionCheckFor(p))
    }
  }

  // A.5 — checks de sintaxis JS (no requieren node_modules).
  // Para `.js` standalone y para `<script>` inline en `.html`. Si el archivo no existe
  // cuando se computan los checks, no emitimos nada (el contrato / filesystem lo flaggea
  // por otra vía — no agregar ruido acá).
  for (const p of output) {
    const abs = resolve(effectiveRoot, p)
    if (p.endsWith('.js')) {
      if (existsSync(abs)) {
        checks.push(jsSyntaxCheckForJsFile(abs, JS_CHECK_TIMEOUT_MS))
      }
      continue
    }
    if (p.endsWith('.html')) {
      if (!existsSync(abs)) continue
      try {
        const content = readFileSync(abs, 'utf-8')
        const built = jsSyntaxCheckForHtmlFile(abs, content, { timeoutMs: JS_CHECK_TIMEOUT_MS })
        if (built) checks.push(...built.checks)
      } catch {
        // Permisos o lectura parcial — pasamos; el contrato es la red principal.
      }
    }
  }

  if (output.some((p) => /\.(cs|fs|vb|razor|cshtml|csproj|fsproj|vbproj)$/i.test(p))) {
    const dotnet = detectDotnet(effectiveRoot)
    const target = dotnet?.targets.length === 1 ? dotnet.targets[0] : undefined
    if (dotnet && target) {
      const args = dotnetArgs(
        dotnet.hasTests && !dotnet.testingPlatform ? 'test' : 'build',
        commandArgument(target),
      )
      checks.push({ cmd: `dotnet ${args.join(' ')}`, timeout_ms: PROJECT_SCRIPT_TIMEOUT_MS })
    }
  }

  checks.push(...roadmapChecksFor(output, effectiveRoot))

  return checks
}

export interface CheckResult {
  cmd: string
  verifyShots?: string[]
  /** Solo para mostrar: nunca entra en texto para un modelo. */
  scenarios?: ScenarioOutcome[]
  /** Solo para mostrar, como `scenarios`. */
  deadClicks?: DeadClick[]
  /** Versión observada del ejecutable antes del check, cuando se puede consultar. */
  version?: string
  exitCode: number
  /** Salida esperada cuando no es 0; se guarda con el run. */
  expectExit?: number
  stdout: string
  stderr: string
  elapsedMs: number
  timedOut: boolean
  verifierFailure?: string
}

/** Bounded measured failure, retaining the end of stderr before stdout. */
export function formatCheckFailure(result: CheckResult, expectedExit: number): string {
  const cmd = result.cmd.length > 300 ? `${result.cmd.slice(0, 300)}…` : result.cmd
  let text = result.timedOut
    ? checkText('timed-out', { elapsedMs: String(result.elapsedMs), cmd })
    : checkText('failed', {
        cmd,
        exitCode: String(result.exitCode),
        expected: String(expectedExit),
      })
  for (const [name, stream] of [
    ['stderr', result.stderr],
    ['stdout', result.stdout],
  ]) {
    if (!stream) continue
    const header = checkStreamHeader(String(name))
    const available = 1800 - text.length - header.length
    if (available > 0) text += header + stream.slice(-available)
  }
  return text
}

export async function runChecks(
  checks: Check[],
  projectRoot: string,
  logger: RunLogger,
): Promise<CheckResult[]> {
  const results: CheckResult[] = []
  for (const check of checks) {
    const result = await runOneCheck(check, projectRoot)
    if (check.expect_exit) result.expectExit = check.expect_exit
    results.push(result)

    const expected = check.expect_exit ?? 0
    if (result.timedOut) {
      logger.error(`CHECK timeout: ${check.cmd}`)
    } else if (result.exitCode !== expected) {
      const reason = result.stderr.trim().split('\n').pop()?.trim()
      logger.error(
        `CHECK failed: ${check.cmd} exit=${result.exitCode} expected=${expected}${reason ? ` — ${reason.slice(0, 200)}` : ''}`,
      )
    }
  }
  return results
}

const TOOLCHAIN_ENV = [
  'JAVA_HOME',
  'GOPATH',
  'GOROOT',
  'CARGO_HOME',
  'RUSTUP_HOME',
  'DOTNET_ROOT',
  'NUGET_PACKAGES',
  'VIRTUAL_ENV',
  'PYTHONPATH',
  'ANDROID_HOME',
]

export interface RunCheckOptions {
  /** Mata el árbol del comando. */
  signal?: AbortSignal
  /** Conserva las variables que ubican el toolchain del proyecto. */
  toolchainEnv?: boolean
  /** Caracteres finales que se conservan de cada salida. */
  outputLimit?: number
}

export async function runOneCheck(
  check: Check,
  projectRoot: string,
  options?: RunCheckOptions,
): Promise<CheckResult> {
  const argv = splitCommand(check.cmd)
  const command = argv[0]
  const args = argv.slice(1)
  const timeoutMs = check.timeout_ms ?? DEFAULT_TIMEOUT_MS
  const started = performance.now()

  let cwd: string
  try {
    cwd = resolveProjectCwd(projectRoot, check.cwd ?? '.')
  } catch (e) {
    const message = e instanceof PathPolicyError ? e.message : 'invalid command cwd'
    const failure = e instanceof Error ? classifyCheckFailure(e) : 'executor'
    return failureResult(
      check.cmd,
      message,
      started,
      false,
      failure === 'executor' ? undefined : failure.verifier,
    )
  }

  if (!command) {
    return failureResult(check.cmd, 'empty command', started, false)
  }

  if (!check.trusted) {
    const realRoot = realpathSync.native(projectRoot)
    for (const arg of args) {
      for (const value of pathValuesInArgument(arg)) {
        if (!looksLikePath(value)) continue
        const candidate = resolveCommandPath(value, cwd)
        const realCandidate = realPathOrResolved(candidate)
        if (!isWithinRoot(realCandidate, realRoot)) {
          const reason = `path outside project: ${arg}`
          return failureResult(check.cmd, reason, started, false, reason)
        }
      }
    }
  }

  // La sonda corre fuera de la señal y del tiempo límite: quien pide cualquiera de los dos no la quiere.
  const version = options ? undefined : commandVersion(command)

  let timedOut = false
  try {
    options?.signal?.throwIfAborted()
    const proc = spawnTree([command, ...args], {
      cwd,
      env: {
        ...safeChildEnv(process.env, options?.toolchainEnv ? TOOLCHAIN_ENV : []),
        CI: '1',
        ...(command === 'dotnet' ? { DOTNET_CLI_UI_LANGUAGE: 'en' } : {}),
      },
      stdout: 'pipe',
      stderr: 'pipe',
    })

    const timer = setTimeout(() => {
      timedOut = true
      void terminateTree(proc)
    }, timeoutMs)
    const stop = () => void terminateTree(proc)
    options?.signal?.addEventListener('abort', stop, { once: true })

    const [exitCode, stdout, stderr] = await Promise.all([
      proc.exited,
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
    ])
    clearTimeout(timer)
    options?.signal?.removeEventListener('abort', stop)

    const text = `${stdout}\n${stderr}`
    const dotnet = command === 'dotnet' && !timedOut
    const environment = dotnet ? dotnetEnvironmentFailure(exitCode, text) : null
    // `dotnet test` sale con 0 si la solución no incluye ningún proyecto de pruebas.
    const empty = dotnet && args[0] === 'test' && exitCode === 0
    const unverified = empty ? dotnetUnverified('test', exitCode, text) : null

    return {
      cmd: check.cmd,
      version,
      exitCode: unverified ? 1 : exitCode,
      ...(environment ? { verifierFailure: environment } : {}),
      stdout: tail(stdout, options?.outputLimit),
      stderr: tail(unverified ? `${stderr}\n${unverified}` : stderr, options?.outputLimit),
      elapsedMs: Math.round(performance.now() - started),
      timedOut,
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    const failure = error instanceof Error && !timedOut ? classifyCheckFailure(error) : 'executor'
    return failureResult(
      check.cmd,
      message,
      started,
      timedOut,
      failure === 'executor' ? undefined : failure.verifier,
    )
  }
}

function looksLikePath(value: string): boolean {
  return (
    value.startsWith('/') || value.startsWith('~') || value.startsWith('.') || value.includes('/')
  )
}

function pathValuesInArgument(arg: string): string[] {
  const values = [arg]
  const equals = arg.indexOf('=')
  if (equals >= 0) values.push(arg.slice(equals + 1))
  if (arg.startsWith('-') && !arg.startsWith('--') && arg.length > 2) values.push(arg.slice(2))
  return values
}

function resolveCommandPath(value: string, cwd: string): string {
  if (value === '~') return homedir()
  if (value.startsWith('~/')) return resolve(homedir(), value.slice(2))
  return resolve(cwd, value)
}

// .native en todo el archivo: como resolveProjectCwd, expande los nombres cortos 8.3 de Windows.
function realPathOrResolved(path: string): string {
  try {
    return realpathSync.native(path)
  } catch {
    let parent = dirname(path)
    try {
      parent = realpathSync.native(parent)
    } catch {
      return resolve(path)
    }
    return resolve(parent, basename(path))
  }
}

function isWithinRoot(path: string, root: string): boolean {
  return path === root || path.startsWith(`${root}${sep}`)
}

export function splitCommand(cmd: string): string[] {
  const parts: string[] = []
  const re = /"([^"]*)"|'([^']*)'|[^\s]+/g
  for (const match of cmd.matchAll(re)) {
    parts.push(match[1] ?? match[2] ?? match[0])
  }
  return parts
}

function tail(text: string, limit = OUTPUT_LIMIT): string {
  return text.length > limit ? text.slice(-limit) : text
}

function failureResult(
  cmd: string,
  message: string,
  started: number,
  timedOut: boolean,
  verifierFailure?: string,
): CheckResult {
  return {
    cmd,
    exitCode: 1,
    stdout: '',
    stderr: tail(message),
    elapsedMs: Math.round(performance.now() - started),
    timedOut,
    ...(verifierFailure ? { verifierFailure: tail(verifierFailure) } : {}),
  }
}

function commandVersion(command: string): string | undefined {
  const executable = command === 'bunx' ? 'bun' : command
  const args = executable === 'go' ? ['version'] : ['--version']
  try {
    const proc = Bun.spawnSync([executable, ...args])
    if (proc.exitCode !== 0) return undefined
    return proc.stdout.toString().trim() || undefined
  } catch {
    return undefined
  }
}
