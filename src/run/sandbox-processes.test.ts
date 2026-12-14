import { expect, test } from 'bun:test'
import { openSandboxProcesses } from './sandbox-processes.ts'

const alive = (pid: number) => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

test.skipIf(process.platform === 'win32')(
  'si la lista de procesos falla a mitad, lo ya congelado no queda suspendido',
  async () => {
    const child = Bun.spawn(['sleep', '60'], { stdio: ['ignore', 'ignore', 'ignore'] })
    let listings = 0
    const processes = openSandboxProcesses(
      { inside: '/in', outside: '/out' },
      {
        // Primera lista con el hijo; las siguientes fallan.
        pids: () => (listings++ === 0 ? [child.pid] : null),
        check: (pid: number, path: Buffer) =>
          pid === child.pid && path.toString().startsWith('/in') ? 0 : 1,
      },
    )
    try {
      expect(processes?.sweep()).toBe(false)
      await Promise.race([child.exited, Bun.sleep(2000)])
      expect(alive(child.pid)).toBe(false)
    } finally {
      if (alive(child.pid)) process.kill(child.pid, 'SIGKILL')
    }
  },
)
