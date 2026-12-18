import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { parseJson, z } from '../../boundary/index.ts'
import { cliChildEnv } from '../path-policy.ts'

const writerLockSchema = z.object({ session: z.string(), agent: z.string() })

export function taskCliEnv(cli: string, cwd: string): Record<string, string> {
  const prefix = 'orchestos-task:'
  let token = prefix + randomUUID()
  const writerLock = join(homedir(), '.agent-method', 'hooks', 'writer-lock.js')
  // A resumed run reuses its worktree and its lock.
  if (existsSync(writerLock) && statSync(join(cwd, '.git'), { throwIfNoEntry: false })?.isFile()) {
    const gitDir = execFileSync('git', ['rev-parse', '--absolute-git-dir'], {
      cwd,
      encoding: 'utf8',
    }).trim()
    const lock = join(gitDir, 'agent-writer.lock')
    if (existsSync(lock)) {
      const existing = parseJson(writerLockSchema, readFileSync(lock, 'utf8'))
      if (!existing.ok) throw new Error(`Invalid worktree writer lock: ${existing.error}`)
      const { agent, session } = existing.data
      if (agent === session && session.startsWith(prefix)) token = session
    }
    try {
      execFileSync('node', [writerLock, 'claim', token, cwd], { cwd, stdio: 'pipe' })
    } catch (error) {
      const stderr = (error as { stderr?: Buffer }).stderr?.toString().trim()
      throw new Error(
        `Another session holds the writer lock of ${cwd}; the task cannot write there.${stderr ? ` ${stderr}` : ''}`,
      )
    }
  }
  return { ...cliChildEnv(cli), ORCHESTOS_ROLE: 'executor', AGENT_WRITER_TOKEN: token }
}
