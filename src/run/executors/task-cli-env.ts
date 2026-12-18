import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync, statSync, unlinkSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { parseJson, z } from '../../boundary/index.ts'
import { cliChildEnv } from '../path-policy.ts'

const writerLockSchema = z.object({ session: z.string(), agent: z.string() })
const prefix = 'orchestos-task:'

function worktreeLockPath(cwd: string): string | null {
  if (!statSync(join(cwd, '.git'), { throwIfNoEntry: false })?.isFile()) return null
  const gitDir = execFileSync('git', ['rev-parse', '--absolute-git-dir'], {
    cwd,
    encoding: 'utf8',
  }).trim()
  return join(gitDir, 'agent-writer.lock')
}

/** Candados que tomó este proceso, por worktree: solo esos se sueltan. */
const claimed = new Map<string, string>()

/**
 * Suelta el candado que tomó la tarea al terminar el agente: si no, un intento fallido con cambios sin commitear
 * deja el worktree bloqueado 45 min para quien quiera arreglarlo a mano. Un candado de otra sesión no se toca.
 */
export function releaseTaskWriterLock(cwd: string): void {
  const token = claimed.get(cwd)
  if (!token) return
  claimed.delete(cwd)
  try {
    const lock = worktreeLockPath(cwd)
    if (!lock || !existsSync(lock)) return
    const current = parseJson(writerLockSchema, readFileSync(lock, 'utf8'))
    if (current.ok && current.data.session === token) unlinkSync(lock)
  } catch {
    // Worktree ya borrado o sin git: no hay candado que soltar.
  }
}

export function taskCliEnv(cli: string, cwd: string): Record<string, string> {
  let token = prefix + randomUUID()
  const writerLock = join(homedir(), '.agent-method', 'hooks', 'writer-lock.js')
  // A resumed run reuses its worktree and its lock.
  const lock = existsSync(writerLock) ? worktreeLockPath(cwd) : null
  if (lock) {
    if (existsSync(lock)) {
      const existing = parseJson(writerLockSchema, readFileSync(lock, 'utf8'))
      if (!existing.ok) throw new Error(`Invalid worktree writer lock: ${existing.error}`)
      const { agent, session } = existing.data
      if (agent === session && session.startsWith(prefix)) token = session
    }
    try {
      execFileSync('node', [writerLock, 'claim', token, cwd], { cwd, stdio: 'pipe' })
      claimed.set(cwd, token)
    } catch (error) {
      const stderr = (error as { stderr?: Buffer }).stderr?.toString().trim()
      throw new Error(
        `Another session holds the writer lock of ${cwd}; the task cannot write there.${stderr ? ` ${stderr}` : ''}`,
      )
    }
  }
  return { ...cliChildEnv(cli), ORCHESTOS_ROLE: 'executor', AGENT_WRITER_TOKEN: token }
}
