import { spawn } from 'node:child_process'
import { closeSync, mkdirSync, openSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { orchestosDir } from '../config/orchestos-home.ts'

/** Lo imprime el proceso nuevo cuando ya cargó el código y solo espera el puerto (`--wait-free-port`). */
export const RESTART_READY = '[dashboard] restart ready, waiting for port'

/**
 * Lanza el dashboard que reemplaza a este y espera a que cargue: si sale antes (código roto, dependencia faltante),
 * falla aquí y el dashboard actual sigue vivo.
 */
export async function launchDashboardRestart(
  root: string,
  port: number,
  readyTimeoutMs = 30_000,
  directory = orchestosDir(),
): Promise<{ log: string; cancel: () => void }> {
  mkdirSync(directory, { recursive: true })
  const log = join(directory, 'dashboard.log')
  const fd = openSync(log, 'a', 0o600)
  const offset = statSync(log).size
  let child: ReturnType<typeof spawn>
  try {
    child = spawn(
      process.execPath,
      [
        join(root, 'src', 'cli.ts'),
        'dashboard',
        '--port',
        String(port),
        '--no-open',
        '--wait-free-port',
      ],
      { cwd: root, detached: true, stdio: ['ignore', fd, fd], windowsHide: true },
    )
    await new Promise<void>((resolve, reject) => {
      child.once('spawn', resolve)
      child.once('error', reject)
    })
  } finally {
    closeSync(fd)
  }
  let exited: number | null = null
  child.once('exit', (code) => {
    exited = code ?? 1
  })
  const output = () => readFileSync(log).subarray(offset).toString('utf-8')
  const deadline = Date.now() + readyTimeoutMs
  while (!output().includes(RESTART_READY)) {
    if (exited !== null || Date.now() >= deadline) {
      if (exited === null) child.kill()
      throw new Error(`The new dashboard did not start. Log: ${log}\n${output().slice(-1500)}`)
    }
    await Bun.sleep(100)
  }
  child.unref()
  return { log, cancel: () => child.kill() }
}

export async function waitForDashboardPort(port: number, timeoutMs = 15_000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    try {
      const socket = Bun.listen({ hostname: '127.0.0.1', port, socket: { data() {} } })
      socket.stop(true)
      return
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EADDRINUSE') throw error
      const remaining = deadline - Date.now()
      if (remaining <= 0) throw new Error(`Dashboard port ${port} is still in use`)
      await Bun.sleep(Math.min(100, remaining))
    }
  }
}
