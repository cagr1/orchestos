import { constants, existsSync, realpathSync } from 'node:fs'
import {
  lstat,
  mkdir,
  mkdtemp,
  open,
  readdir,
  readlink,
  realpath,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { buildProfile } from '../detect/profile.ts'
import { redactSensitive } from '../security/secrets.ts'
import {
  detectDotnet,
  dotnetEnvironmentFailure,
  dotnetUnverified,
  findDotnetSdk,
  fitDotnetOutput,
  isolatedDotnetArgs,
  parseListeningPorts,
} from './dotnet.ts'
import { killTree, spawnTree } from './process-tree.ts'
import { openSandboxProcesses, type SandboxProcesses } from './sandbox-processes.ts'

export const VERIFICATION_CHECKS = ['build', 'test', 'lint'] as const
export type VerificationCheck = (typeof VERIFICATION_CHECKS)[number]

export const VERIFICATION_TIMEOUT_MS = 120_000
const OUTPUT_CHARS = 8_000
const CAPTURE_CHARS = 64_000
const DOTNET_CAPTURE_CHARS = 2_000_000
const DRAIN_MS = 2_000
const PROBE_MS = 10_000
const CANARY_MS = 2_000
const MAX_COPY_BYTES = 1024 ** 3
const MAX_COPY_ENTRIES = 150_000
const SANDBOX_EXEC = '/usr/bin/sandbox-exec'

export function verificationSandboxAvailable(
  platform: string = process.platform,
  pathExists: (path: string) => boolean = existsSync,
): boolean {
  return platform === 'darwin' && pathExists(SANDBOX_EXEC)
}

export interface VerificationResult {
  command: string
  exitCode: number
  timedOut: boolean
  cancelled: boolean
  output: string
  verifierFailure?: string
}

/** Motivo por el que no se ejecutó nada; su mensaje puede mostrarse al agente. */
export class VerificationDenied extends Error {}

const SECRET_NAMES =
  /^(\.git|\.env(\..*)?|\.envrc|\.npmrc|\.yarnrc(\.yml)?|\.netrc|\.pypirc|\.ssh|\.aws|\.gnupg|\.claude|\.codex|\.orchestos|orchestos\.config\.ya?ml)$/i
// Fuera de node_modules: dentro, nombres como `credentials/` son código de paquetes.
const PROJECT_SECRET_NAMES =
  /(\.(pem|key|p12|pfx|keystore|jks|db|sqlite3?)$)|^(id_(rsa|dsa|ecdsa|ed25519).*|secrets?(\..*)?|credentials(\..*)?|service[-_]?account.*\.json)$/i

function within(root: string, path: string): boolean {
  const rel = relative(root, path)
  return rel === '' || (!isAbsolute(rel) && rel !== '..' && !rel.startsWith(`..${sep}`))
}

function isProtected(rel: string): boolean {
  const parts = rel.split(sep)
  const dependency = parts.includes('node_modules')
  return parts.some(
    (part) => SECRET_NAMES.test(part) || (!dependency && PROJECT_SECRET_NAMES.test(part)),
  )
}

/**
 * Copia de trabajo sin rutas protegidas. Los enlaces solo se recrean si apuntan a algo también copiable
 * del proyecto; los ficheros con varios enlaces duros pueden ser un alias de un secreto ajeno y se omiten.
 */
export async function copyWorkspace(
  root: string,
  destination: string,
  signal?: AbortSignal,
): Promise<void> {
  const source = await realpath(root)
  let bytes = 0
  let entries = 0
  const visit = async (rel: string): Promise<void> => {
    await mkdir(join(destination, rel), { recursive: true })
    for (const name of await readdir(join(source, rel))) {
      signal?.throwIfAborted()
      const child = join(rel, name)
      if (isProtected(child)) continue
      if (++entries > MAX_COPY_ENTRIES)
        throw new VerificationDenied('project is too large to isolate (too many files)')
      const from = join(source, child)
      const to = join(destination, child)
      const info = await lstat(from)
      if (info.isDirectory()) await visit(child)
      else if (info.isSymbolicLink()) {
        const target = await realpath(from).catch(() => null)
        if (!target || !within(source, target) || isProtected(relative(source, target))) continue
        const link = await readlink(from)
        const rewritten = isAbsolute(link)
          ? relative(dirname(to), join(destination, relative(source, target)))
          : link
        if (within(destination, resolve(dirname(to), rewritten))) await symlink(rewritten, to)
      } else if (info.isFile() && info.nlink === 1) {
        bytes += info.size
        if (bytes > MAX_COPY_BYTES)
          throw new VerificationDenied('project is too large to isolate (over 1 GiB)')
        // El padre se revalida y el fichero se abre sin seguir enlaces: el árbol puede cambiar mientras se copia.
        if ((await realpath(dirname(from))) !== dirname(from)) continue
        const input = await open(from, constants.O_RDONLY | constants.O_NOFOLLOW)
        try {
          const actual = await input.stat()
          if (!actual.isFile() || actual.nlink !== 1) continue
          const output = await open(to, 'wx', actual.mode & 0o777)
          try {
            await output.writeFile(await input.readFile())
          } finally {
            await output.close()
          }
        } finally {
          await input.close()
        }
      }
    }
  }
  await visit('')
}

interface Toolchain {
  argv: string[]
  /** Carpetas completas legibles y ejecutables. */
  readable: string[]
  /** Ficheros sueltos: de una instalación de Node no se abre ningún prefijo. */
  readableFiles: string[]
  path: string[]
  node: string | null
  bun: string
  env?: Record<string, string>
  /** Puertos locales en uso antes de empezar; con valor, el resto de localhost queda abierto. */
  busyPorts?: number[]
}

export function resolveToolchain(
  manager: 'bun' | 'npm',
  check: VerificationCheck,
  locate: (binary: string) => string | null = (binary) => Bun.which(binary),
  bunPath: string = process.execPath,
): Toolchain {
  const bun = realpathSync(bunPath)
  const nodePath = locate('node')
  const node = nodePath ? realpathSync(nodePath) : null
  // Un script de npm puede llamar a bun: el binario está disponible con cualquier gestor.
  const readableFiles = [bun, ...(node ? [node] : [])]
  // `bun` llega al PATH por un enlace propio en el temporal: el binario puede llamarse distinto (`bun.exe`).
  const path = [...(node ? [dirname(node)] : []), '/usr/bin', '/bin']
  if (manager === 'bun')
    return { argv: [bun, 'run', check], readable: [], readableFiles, path, node, bun }
  const npm = locate('npm')
  if (!node || !npm) throw new VerificationDenied('npm is not installed')
  const cli = realpathSync(npm)
  const npmPackage = dirname(dirname(cli))
  if (basename(npmPackage) !== 'npm' || basename(dirname(npmPackage)) !== 'node_modules')
    throw new VerificationDenied('this npm installation cannot be isolated (unknown layout)')
  return {
    argv: [node, cli, 'run', check],
    readable: [npmPackage],
    // El enlace `npm` del PATH, para scripts que llaman a otro script.
    readableFiles: [...readableFiles, npm],
    path,
    node,
    bun,
  }
}

async function busyPorts(): Promise<number[]> {
  const proc = Bun.spawn(['/usr/sbin/netstat', '-an', '-p', 'tcp'], { stderr: 'ignore' })
  const output = await new Response(proc.stdout).text()
  if ((await proc.exited) !== 0)
    throw new VerificationDenied('the local ports in use cannot be listed')
  return parseListeningPorts(output)
}

export async function resolveDotnet(
  project: string,
  check: VerificationCheck,
  sdk: string | null = findDotnetSdk(homedir()),
): Promise<(Toolchain & { command: string }) | null> {
  const dotnet = check === 'lint' ? null : detectDotnet(project)
  if (!dotnet || check === 'lint') return null
  const target = dotnet.targets[0]
  if (!target || dotnet.targets.length > 1)
    throw new VerificationDenied(`several .NET solutions or projects: ${dotnet.targets.join(', ')}`)
  if (check === 'test' && !dotnet.hasTests)
    throw new VerificationDenied('the .NET solution has no test project')
  if (check === 'test' && dotnet.testingPlatform)
    throw new VerificationDenied('the Microsoft.Testing.Platform runner is not supported yet')
  if (!sdk) throw new VerificationDenied('the .NET SDK is not installed')
  const packages = process.env.NUGET_PACKAGES ?? join(homedir(), '.nuget/packages')
  const args = isolatedDotnetArgs(check, target)
  return {
    command: `dotnet ${args.join(' ')}`,
    argv: [join(sdk, 'dotnet'), ...args],
    readable: [sdk, ...(existsSync(packages) ? [realpathSync(packages)] : [])],
    readableFiles: [realpathSync(process.execPath)],
    path: [sdk, '/usr/bin', '/bin'],
    node: null,
    bun: realpathSync(process.execPath),
    env: {
      DOTNET_ROOT: sdk,
      NUGET_PACKAGES: packages,
      NuGetAudit: 'false',
      DOTNET_CLI_UI_LANGUAGE: 'en',
      DOTNET_CLI_TELEMETRY_OPTOUT: '1',
      DOTNET_NOLOGO: '1',
      // Sus sockets duales no encajan en las reglas `tcp4` del aislamiento.
      DOTNET_SYSTEM_NET_DISABLEIPV6: '1',
      DOTNET_GENERATE_ASPNET_CERTIFICATE: 'false',
      UseSharedCompilation: 'false',
    },
    // VSTest habla con el proceso de pruebas por un puerto local al azar.
    ...(check === 'test' ? { busyPorts: await busyPorts() } : {}),
  }
}

const quote = (path: string) => `"${path.replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"`

export function verificationSandboxProfile(
  workspace: string,
  readable: string[] = [],
  readableFiles: string[] = [],
  marker?: string,
  busy?: number[],
): string {
  const subpaths = (paths: string[]) => paths.map((path) => `(subpath ${quote(path)})`).join(' ')
  const literals = (paths: string[]) => paths.map((path) => `(literal ${quote(path)})`).join(' ')
  const parents = (path: string): string[] =>
    dirname(path) === '/' ? [] : [dirname(path), ...parents(dirname(path))]
  const metadata = new Set([
    '/',
    '/var',
    '/tmp',
    '/etc',
    ...[workspace, ...readable, ...readableFiles].flatMap(parents),
  ])
  const system = ['/System', '/usr', '/bin', '/private/var/db/dyld', '/private/var/select']
  const devices = ['/dev/null', '/dev/urandom', '/dev/random']
  const tools = `${subpaths(readable)} ${literals(readableFiles)}`
  return [
    '(version 1)',
    '(deny default)',
    '(allow process-fork)',
    `(allow process-exec ${subpaths(['/bin', '/usr/bin', workspace])} ${tools})`,
    '(allow sysctl-read)',
    `(allow file-read-metadata ${literals([...metadata])})`,
    // bun abre los padres del cwd; solo los del temporal, nunca los que llevan al HOME.
    `(allow file-read-data ${literals(parents(workspace))})`,
    `(allow file-read* (literal "/") ${subpaths(system)} ${literals(devices)})`,
    '(deny file-read* (subpath "/usr/local"))',
    `(allow file-read* ${subpaths([workspace])} ${tools})`,
    `(allow file-write* ${subpaths([workspace])} (literal "/dev/null"))`,
    // Marca de sandbox-processes.ts: solo datos, el script no puede borrarla ni renombrarla.
    ...(marker ? [`(allow file-write-data (literal ${quote(marker)}))`] : []),
    // Solo `tcp4`: con `tcp`, macOS ignora la denegación de un puerto concreto tras permitirlos todos.
    ...(busy
      ? [
          '(allow network-bind network-inbound (local tcp4 "localhost:*"))',
          '(allow network-outbound (remote tcp4 "localhost:*"))',
          ...busy.map((port) => `(deny network-outbound (remote tcp4 "localhost:${port}"))`),
        ]
      : []),
    '(allow signal (target same-sandbox))',
    '(allow process-info* (target same-sandbox))',
  ].join('\n')
}

// Al recortar o cancelar, una clave privada puede perder la cabecera o el pie y escapar a la redacción común.
const PEM_END = /-----END [A-Z0-9\s]*PRIVATE KEY-----/
const PEM_OPEN =
  /-----BEGIN [A-Z0-9\s]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9\s]*PRIVATE KEY-----|$)/g

export function redactPartialKeys(text: string): string {
  const end = PEM_END.exec(text)
  const orphan = end && !text.slice(0, end.index).includes('-----BEGIN ')
  const rest = orphan ? `[REDACTED]${text.slice(end.index + end[0].length)}` : text
  return rest.replace(PEM_OPEN, '[REDACTED]')
}

const KEY_MARK = /-----(BEGIN|END) [A-Z0-9\s]*PRIVATE KEY/g

/** Guarda el final del flujo; si el recorte cae dentro de una clave, la cabecera se repone para redactarla. */
export function captureOutput(stream: ReadableStream<Uint8Array>, limit = CAPTURE_CHARS) {
  const reader = stream.getReader()
  const decoder = new TextDecoder()
  let text = ''
  let insideKey = false
  const done = (async () => {
    for (;;) {
      const next = await reader.read()
      if (next.done) return
      const joined = text + decoder.decode(next.value, { stream: true })
      const cut = Math.max(0, joined.length - limit)
      for (const mark of joined.matchAll(KEY_MARK))
        if (mark.index < cut) insideKey = mark[1] === 'BEGIN'
      text = joined.slice(cut)
    }
  })().catch(() => {})
  return {
    done,
    cancel: () => void reader.cancel().catch(() => {}),
    text: () => redactPartialKeys(`${insideKey ? '-----BEGIN PRIVATE KEY-----\n' : ''}${text}`),
  }
}

export interface VerificationOptions {
  signal?: AbortSignal
  timeoutMs?: number
  sandboxAvailable?: () => boolean
  trackProcesses?: typeof openSandboxProcesses
  /** Binario de bun que se expone a los scripts; por defecto, el del dashboard. */
  bunPath?: string
  /** Carpeta del SDK de .NET; `null` equivale a no tenerlo. */
  dotnetSdk?: string | null
}

// Si el dashboard sale a mitad de un check, no quedan procesos sueltos.
const running = new Set<SandboxProcesses>()
process.once('exit', () => {
  for (const processes of running) processes.sweep()
})

/** Comprueba con un proceso propio que el kernel permite reconocer a los de este sandbox. */
async function canTrack(processes: SandboxProcesses, profile: string): Promise<boolean> {
  const canary = Bun.spawn([SANDBOX_EXEC, '-p', profile, '/bin/sleep', '10'], {
    env: {},
    stdin: 'ignore',
    stdout: 'ignore',
    stderr: 'ignore',
  })
  try {
    const deadline = Date.now() + CANARY_MS
    while (!processes.contains(canary.pid)) {
      if (Date.now() > deadline || canary.exitCode !== null) return false
      await Bun.sleep(10)
    }
    return true
  } finally {
    canary.kill('SIGKILL')
    await canary.exited
  }
}

export async function runVerification(
  root: string,
  check: VerificationCheck,
  options: VerificationOptions = {},
): Promise<VerificationResult> {
  if (!(options.sandboxAvailable ?? verificationSandboxAvailable)())
    throw new VerificationDenied('no isolation sandbox on this system (macOS sandbox-exec only)')
  const project = await realpath(root)
  if (within(project, await realpath(homedir())))
    throw new VerificationDenied('the project folder contains the user home')
  const commands = (await buildProfile(project)).commands
  const manager = (['bun', 'npm'] as const).find((pm) => commands.includes(`${pm} run ${check}`))
  const dotnet = manager ? null : await resolveDotnet(project, check, options.dotnetSdk)
  if (!manager && !dotnet)
    throw new VerificationDenied(`the project profile has no "${check}" script`)
  const toolchain = dotnet ?? resolveToolchain(manager ?? 'bun', check, undefined, options.bunPath)
  const command = dotnet?.command ?? `${manager} run ${check}`

  const timeout = AbortSignal.timeout(options.timeoutMs ?? VERIFICATION_TIMEOUT_MS)
  const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout
  const stopped = (output: string, exitCode: number, preparing = false): VerificationResult => {
    const cancelled = !!options.signal?.aborted
    const timedOut = !cancelled && timeout.aborted
    return {
      command,
      exitCode,
      timedOut,
      cancelled,
      output,
      ...(timedOut && preparing ? { verifierFailure: 'verification setup timed out' } : {}),
    }
  }
  const temporary = await realpath(await mkdtemp(join(tmpdir(), 'orchestos-verify-')))
  const marks = { inside: `${temporary}.inside`, outside: `${temporary}.outside` }
  let processes: SandboxProcesses | null = null
  try {
    const work = join(temporary, 'project')
    for (const dir of ['home', 'tmp', 'bin']) await mkdir(join(temporary, dir))
    await symlink(toolchain.bun, join(temporary, 'bin', 'bun'))
    for (const mark of Object.values(marks)) await writeFile(mark, '', { flag: 'wx' })
    try {
      await copyWorkspace(project, work, signal)
      signal.throwIfAborted()
    } catch (error) {
      if (signal.aborted) return stopped('', 1, true)
      throw error
    }
    const env = {
      HOME: join(temporary, 'home'),
      TMPDIR: join(temporary, 'tmp'),
      PATH: [join(temporary, 'bin'), ...toolchain.path].join(':'),
      CI: '1',
      ...toolchain.env,
      ...(dotnet ? { DOTNET_CLI_HOME: join(temporary, 'home') } : {}),
    }
    const profileFor = () =>
      verificationSandboxProfile(
        temporary,
        toolchain.readable,
        toolchain.readableFiles,
        marks.inside,
        toolchain.busyPorts,
      )

    processes = (options.trackProcesses ?? openSandboxProcesses)(marks)
    if (!processes || !(await canTrack(processes, profileFor())))
      throw new VerificationDenied('the processes of the script cannot be tracked on this system')
    running.add(processes)
    const tracked = processes

    let note = ''
    if (toolchain.node) {
      const entry = manager === 'npm' ? toolchain.argv.slice(0, 2) : [toolchain.node]
      const probe = Bun.spawn([SANDBOX_EXEC, '-p', profileFor(), ...entry, '--version'], {
        cwd: work,
        env,
        stdin: 'ignore',
        stdout: 'ignore',
        stderr: 'ignore',
        signal: AbortSignal.any([signal, AbortSignal.timeout(PROBE_MS)]),
        killSignal: 'SIGKILL',
      })
      const runs = (await probe.exited) === 0
      if (signal.aborted) return stopped('', 1, true)
      if (!runs) {
        const reason =
          'this node installation cannot be isolated (it needs files beyond its own binary and npm)'
        if (manager === 'npm') throw new VerificationDenied(reason)
        toolchain.readableFiles = toolchain.readableFiles.filter((file) => file !== toolchain.node)
        env.PATH = [join(temporary, 'bin'), ...toolchain.path]
          .filter((dir) => dir !== dirname(toolchain.node ?? ''))
          .join(':')
        note = `node is not available: ${reason}\n`
      }
    }

    if (dotnet) {
      // `global.json` puede exigir un SDK que no está: es del entorno, no del código.
      const probe = Bun.spawn(
        [SANDBOX_EXEC, '-p', profileFor(), toolchain.argv[0] ?? '', '--version'],
        {
          cwd: work,
          env,
          stdin: 'ignore',
          stdout: 'ignore',
          stderr: 'pipe',
          signal: AbortSignal.any([signal, AbortSignal.timeout(PROBE_MS)]),
          killSignal: 'SIGKILL',
        },
      )
      const problem = await new Response(probe.stderr).text()
      const runs = (await probe.exited) === 0
      if (signal.aborted) return stopped('', 1, true)
      if (!runs) {
        throw new VerificationDenied(
          dotnetEnvironmentFailure(1, problem) ?? 'this .NET installation cannot be isolated',
        )
      }
    }

    if (signal.aborted) return stopped('', 1, true)
    const proc = spawnTree([SANDBOX_EXEC, '-p', profileFor(), ...toolchain.argv], {
      cwd: work,
      env,
      stdin: 'ignore',
      stdout: 'pipe',
      stderr: 'pipe',
    })
    // El grupo cubre al lanzador antes de entrar en el sandbox; el barrido, a quien salga del grupo.
    const kill = () => {
      killTree(proc, 'SIGKILL')
      return tracked.sweep()
    }
    signal.addEventListener('abort', kill, { once: true })
    if (signal.aborted) kill()
    const stdout = captureOutput(proc.stdout, dotnet ? DOTNET_CAPTURE_CHARS : undefined)
    const stderr = captureOutput(proc.stderr)
    const exitCode = await proc.exited
    signal.removeEventListener('abort', kill)
    const clean = kill()
    const drain = setTimeout(() => {
      stdout.cancel()
      stderr.cancel()
    }, DRAIN_MS)
    await Promise.all([stdout.done, stderr.done])
    clearTimeout(drain)
    if (!clean) throw new Error('some processes started by the script could not be stopped')
    const full = redactSensitive(
      redactPartialKeys(
        [stdout.text(), stderr.text()]
          .filter(Boolean)
          .join('\n')
          .replaceAll(work, '.')
          .replaceAll(temporary, '<tmp>'),
      ),
    )
    if (dotnet && check !== 'lint' && !signal.aborted) {
      const unverified = dotnetUnverified(check, exitCode, full)
      if (unverified) throw new VerificationDenied(unverified)
    }
    const output = dotnet ? fitDotnetOutput(full, OUTPUT_CHARS) : full.slice(-OUTPUT_CHARS)
    return stopped(note + output, exitCode)
  } finally {
    // Si quedan procesos sin parar, se conservan las marcas: el barrido de salida aún los reconoce.
    const swept = !processes || processes.sweep()
    if (processes && swept) running.delete(processes)
    for (const path of swept ? [temporary, ...Object.values(marks)] : [temporary])
      await rm(path, { recursive: true, force: true })
  }
}
