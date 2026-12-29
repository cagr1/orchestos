import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { SpawnOptions, Subprocess } from 'bun'

interface TreeProcess {
  pid?: number
  kill(signal: NodeJS.Signals): unknown
}
const trees = new Set<TreeProcess>()

/**
 * POSIX: `detached` crea un grupo propio para matar el árbol con `kill(-pid)`.
 * Windows: `detached` lanza sin consola y el nieto de un `.cmd` de npm (codex.cmd → node) abre una consola visible
 * (medido en el PC de User, WIN.6c). Allí el árbol se mata con `taskkill /T` y no hace falta el grupo.
 */
export function treeSpawnOptions(platform: NodeJS.Platform = process.platform): {
  detached: boolean
  windowsHide?: boolean
} {
  return platform === 'win32' ? { detached: false, windowsHide: true } : { detached: true }
}

/** Messages for a CLI that exists but cannot start (e.g. a half-installed npm package without its native binary). */
export function brokenBinaryError(binary: string, error: unknown): unknown {
  const code = (error as NodeJS.ErrnoException | undefined)?.code
  if (code !== 'ENOEXEC' && code !== 'EACCES') return error
  const name = binary.split(/[\\/]/).at(-1) || binary
  return Object.assign(
    new Error(
      `${name} is not installed correctly (${binary} cannot be executed). Reinstall it in Settings → Providers.`,
    ),
    { code, broken: true },
  )
}

/**
 * npm installs a CLI on Windows as a `.cmd` shim. Bun refuses prompt characters (`"`, `&`, newlines) towards a
 * `.cmd` and node refuses to spawn it at all, so the program behind the shim is launched directly.
 */
export function directCommand(
  argv: string[],
  path = process.env.PATH ?? '',
  platform = process.platform,
): string[] {
  const [name, ...args] = argv
  if (platform !== 'win32' || !name) return argv
  const shim = /[\\/]/.test(name) ? name : Bun.which(name, { PATH: path })
  if (!shim || !/\.cmd$/i.test(shim) || !existsSync(shim)) return argv
  const source = readFileSync(shim, 'utf8')
  const wrapped = /^@?"([^"%]+\.exe)"\s+(?:"([^"%]+)"\s+)?%\*\s*$/im.exec(source)
  if (wrapped) return [...wrapped.slice(1).filter(Boolean), ...args]
  const target = /"%(?:~dp0|dp0%)\\([^"]+)"\s+%\*/.exec(source)?.[1]
  if (!target) {
    if (args.some((arg) => /[\r\n]/.test(arg)))
      throw new Error(
        `${shim} is a batch file: Windows cuts a multi-line prompt at its first line. Point the CLI to its .exe, or remove {prompt} from its arguments to send it by stdin.`,
      )
    return argv
  }
  const folder = dirname(shim)
  const program = join(folder, target.replaceAll('\\', '/'))
  if (/\.exe$/i.test(program)) return [program, ...args]
  const ownNode = join(folder, 'node.exe')
  const node = existsSync(ownNode) ? ownNode : Bun.which('node', { PATH: path })
  return node ? [node, program, ...args] : argv
}

export function spawnTree<
  const In extends SpawnOptions.Writable = 'ignore',
  const Out extends SpawnOptions.Readable = 'pipe',
  const Err extends SpawnOptions.Readable = 'inherit',
>(argv: string[], opts: SpawnOptions.SpawnOptions<In, Out, Err>): Subprocess<In, Out, Err> {
  const proc = Bun.spawn(directCommand(argv, opts.env?.PATH), { ...opts, ...treeSpawnOptions() })
  trees.add(proc)
  void proc.exited.then(() => trees.delete(proc))
  return proc
}

/** `spawnTree` for an agent CLI: a binary that exists but cannot start becomes a reinstall message. */
export function spawnCli<
  const In extends SpawnOptions.Writable = 'ignore',
  const Out extends SpawnOptions.Readable = 'pipe',
  const Err extends SpawnOptions.Readable = 'inherit',
>(argv: string[], opts: SpawnOptions.SpawnOptions<In, Out, Err>): Subprocess<In, Out, Err> {
  try {
    return spawnTree(argv, opts)
  } catch (error) {
    throw brokenBinaryError(argv[0] ?? '', error)
  }
}

export function killTree(proc: TreeProcess, signal: NodeJS.Signals): void {
  if (process.platform === 'win32' && proc.pid !== undefined) {
    // Windows no tiene grupos ni SIGTERM: `kill(-pid)` da ESRCH y `proc.kill` deja huérfano al node.exe que lanza un
    // `.cmd` de npm. taskkill /T recorre el árbol por PID padre (medido en windows-latest, WIN.6).
    const result = Bun.spawnSync(['taskkill', '/PID', String(proc.pid), '/T', '/F'], {
      stdout: 'ignore',
      stderr: 'ignore',
    })
    if (result.exitCode !== 0) proc.kill(signal)
    return
  }
  try {
    if (proc.pid === undefined) {
      proc.kill(signal)
      return
    }
    process.kill(-proc.pid, signal)
  } catch (error) {
    // macOS da EPERM al grupo cuyos miembros ya son zombis; tirarlo mató el `task run` de NORTE 10 al reintentar.
    const code = (error as NodeJS.ErrnoException).code
    if (code !== 'ESRCH' && code !== 'EPERM') throw error
    proc.kill(signal)
  }
}

export async function terminateTree(
  proc: TreeProcess & { exited: Promise<number> },
  graceMs = 2000,
): Promise<number> {
  let exited = false
  void proc.exited.then(() => {
    exited = true
  })
  killTree(proc, 'SIGTERM')
  // Vencido el plazo: líder vivo → SIGKILL a todo; líder muerto → solo al grupo (nietos que ignoraron SIGTERM).
  const pgid = proc.pid
  if (pgid !== undefined) terminatingGroups.add(pgid)
  const timer = setTimeout(() => {
    if (pgid !== undefined) terminatingGroups.delete(pgid)
    if (!exited) return killTree(proc, 'SIGKILL')
    if (pgid !== undefined) killGroup(pgid)
  }, graceMs)
  timer.unref()
  return proc.exited
}

/** SIGTERM enviado y SIGKILL pendiente: si el proceso sale antes del plazo, `exit` mata estos grupos. */
const terminatingGroups = new Set<number>()
function killGroup(pgid: number): void {
  try {
    process.kill(-pgid, 'SIGKILL')
  } catch {
    /* grupo ya vacío */
  }
}

export function killAllTrees(): void {
  for (const proc of trees) killTree(proc, 'SIGKILL')
  for (const pgid of terminatingGroups) killGroup(pgid)
  terminatingGroups.clear()
}
process.once('exit', killAllTrees)
