import { existsSync, realpathSync, statSync } from 'node:fs'
import { whichCli } from '../run/executors/cli-discovery.ts'
import { killTree, treeSpawnOptions } from '../run/process-tree.ts'

type TerminalOptions = {
  cwd: string
  cols: number
  rows: number
  command?: string[]
  /** Variables extra para el proceso (p. ej. `PORT` del servidor de desarrollo). */
  env?: Record<string, string>
  fingerprint?: (path: string) => string | null
  onData: (data: Uint8Array) => void
  onExit: (code: number, details: { binaryChanged: boolean }) => void
}

type TerminalSession = {
  readonly pid: number
  write(data: string): void
  resize(cols: number, rows: number): void
  close(): Promise<void>
}

const sessions = new Set<TerminalSession>()

export function resolveOpenCodeCommand(
  which: (name: string) => string | null = whichCli,
): string[] {
  const binary = which('opencode')
  if (!binary) throw new Error('OpenCode no está instalado (no se encontró "opencode" en el PATH)')
  return [binary, '--standalone']
}

export function resolveShellCommand(
  env: Record<string, string | undefined> = process.env,
  exists: (path: string) => boolean = (path) => existsSync(path),
  platform: NodeJS.Platform = process.platform,
  which: (name: string) => string | null = whichCli,
): string[] {
  if (platform === 'win32') {
    // Windows no tiene /bin/sh: PowerShell 7, luego el de serie, luego cmd.
    const powershell = which('pwsh') ?? which('powershell')
    return powershell ? [powershell, '-NoLogo'] : [env.COMSPEC || 'cmd.exe']
  }
  const candidates = [env.SHELL, '/bin/zsh', '/bin/sh'].filter(
    (value): value is string => !!value && value.startsWith('/'),
  )
  const shell = candidates.find((candidate) => exists(candidate)) ?? '/bin/sh'
  return [shell, '-l']
}

function clamp(value: number, min: number, max: number, fallback: number): number {
  return Number.isFinite(value) ? Math.max(min, Math.min(max, Math.floor(value))) : fallback
}

function binaryFingerprint(path: string): string | null {
  try {
    const realPath = realpathSync(path)
    const { mtimeMs, size } = statSync(realPath)
    return JSON.stringify([realPath, mtimeMs, size])
  } catch {
    return null
  }
}

// USO.68 (2026-12-01): zsh started directly on Bun's PTY ends up without a controlling terminal (TPGID 0), so
// Ctrl+C echoes "^C" but no process gets SIGINT. Starting through /bin/sh first keeps the PTY as controlling
// terminal; `exec` hands it to the real command, which stays in the foreground.
export function withControllingTty(command: string[], platform = process.platform): string[] {
  if (platform === 'win32' || command[0] === '/bin/sh') return command
  return ['/bin/sh', '-c', 'exec "$0" "$@"', ...command]
}

export function createTerminalSession(options: TerminalOptions): TerminalSession {
  const command = options.command ?? resolveOpenCodeCommand()
  const fingerprint = options.fingerprint ?? binaryFingerprint
  const initialFingerprint = fingerprint(command[0]!)
  const terminal = new Bun.Terminal({
    cols: clamp(options.cols, 2, 500, 80),
    rows: clamp(options.rows, 2, 200, 24),
    data: (_terminal, data) => options.onData(data),
  })
  let child: ReturnType<typeof Bun.spawn>
  let exited = false
  let terminalClosed = false
  let closing: Promise<void> | null = null
  const env: Record<string, string | undefined> = {
    ...process.env,
    ...options.env,
    TERM: 'xterm-256color',
    COLORTERM: 'truecolor',
  }
  delete env.ORCHESTOS_ROLE
  delete env.AGENT_WRITER_TOKEN
  child = Bun.spawn(withControllingTty(command), {
    cwd: options.cwd,
    env,
    terminal,
    // POSIX: its own session makes the PTY its controlling terminal, so `resize` reaches it as SIGWINCH (without
    // it OpenCode never redrew at the new width) and `killTree` can kill the whole group.
    ...treeSpawnOptions(),
  })
  const session: TerminalSession = {
    pid: child.pid,
    write(data) {
      if (!exited) terminal.write(data)
    },
    resize(cols, rows) {
      if (exited) return
      terminal.resize(clamp(cols, 2, 500, 80), clamp(rows, 2, 200, 24))
      // `opencode --standalone` drops the PTY as controlling terminal, so the kernel's SIGWINCH never reaches it
      // (measured 2026-11-19: it kept drawing 80 columns in a 119-column xterm). Tell it directly.
      if (process.platform !== 'win32')
        try {
          process.kill(child.pid, 'SIGWINCH')
        } catch {
          /* already gone */
        }
    },
    close() {
      if (closing) return closing
      closing = (async () => {
        if (!exited) {
          killTree(child, 'SIGTERM')
          await Promise.race([
            child.exited,
            Bun.sleep(2000).then(() => {
              if (!exited) killTree(child, 'SIGKILL')
            }),
          ])
          if (!exited) await child.exited
        }
        if (!terminalClosed) {
          terminalClosed = true
          terminal.close()
        }
        sessions.delete(session)
      })()
      return closing
    },
  }
  sessions.add(session)
  void child.exited.then((code) => {
    exited = true
    if (!terminalClosed) {
      terminalClosed = true
      terminal.close()
    }
    sessions.delete(session)
    const finalFingerprint = fingerprint(command[0]!)
    options.onExit(code, {
      binaryChanged:
        initialFingerprint !== null &&
        finalFingerprint !== null &&
        initialFingerprint !== finalFingerprint,
    })
  })
  return session
}

export async function stopTerminalSessions(): Promise<void> {
  await Promise.all([...sessions].map((session) => session.close()))
}
