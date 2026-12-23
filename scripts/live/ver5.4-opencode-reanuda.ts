// En vivo, VER.5.4: con el OpenCode real, el reintento sigue en la misma sesión (recuerda lo que la corrección no repite), no
// vuelve a contar sus tokens, pide aprobaciones aunque la sesión naciera sin ellas y, si la sesión ya no existe, recibe la tarea completa.
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runMigrations } from '../../src/db/migrate.ts'
import type { ApprovalAdapter, ApprovalMode } from '../../src/run/approvals.ts'
import { opencodeEngine } from '../../src/run/executors/opencode.ts'
import type { RunContext } from '../../src/run/middleware.ts'
import { createWorktree, git } from '../../src/run/sandbox.ts'
import type { Task } from '../../src/tasks/schema.ts'

if (!process.env.ORCHESTOS_HOME?.includes('orchestos-evidence-'))
  throw new Error('Córrelo con bun run gate:evidence')
// gate:evidence lee la base del hogar temporal al terminar.
runMigrations()

const model = process.env.OPENCODE_LIVE_MODEL ?? 'opencode/deepseek-v4.1-flash-free'

function fixture() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'ver54-live-')))
  git(['init', '-b', 'main'], root)
  git(['config', 'user.email', 'gate@example.invalid'], root)
  git(['config', 'user.name', 'gate'], root)
  writeFileSync(join(root, 'README.md'), 'fixture\n')
  git(['add', '-A'], root)
  git(['commit', '-m', 'fixture'], root)
  const worktree = createWorktree(`ver54-${randomUUID().slice(0, 8)}`, 'main', root)
  const word = `ZEBRA-${randomUUID().slice(0, 6)}`
  const asked: string[] = []
  const run = async (mode: ApprovalMode, resume?: string, reason?: string) => {
    const task = {
      id: 'ver54',
      description: 'live',
      executor: 'openrouter',
      input: [],
      output: ['first.txt', 'second.txt'],
      depends_on: [],
      status: 'pending',
      retry_count: resume ? 1 : 0,
      approvalMode: mode,
      retry_reason: reason,
      ...(resume
        ? { resume: { worktree: worktree.path, branch: worktree.branch, session_id: resume } }
        : {}),
    } as unknown as Task
    const approvals: ApprovalAdapter = {
      runId: randomUUID(),
      mode,
      requestApproval: async (request) => {
        asked.push(JSON.stringify(request).slice(0, 160))
        return 'approve'
      },
    }
    const context = {
      opts: {},
      taskClass: 'implement',
      model,
      providerName: 'opencode',
      provider: null,
      task,
      skillInstructions: '',
      phaseSkills: [],
      effectiveContext: '',
      contextSource: 'none',
      contextTokens: 0,
      effectiveRoot: worktree.path,
      worktree,
      instinctBlock: '',
      prompt: {
        system: '',
        userContent: `The code word is ${word}. Create the file first.txt containing only the text ONE. Do not write the code word anywhere yet.`,
      },
      contextWarnings: [],
    } as unknown as RunContext
    return opencodeEngine.run(context, {
      approvals,
      signal: AbortSignal.timeout(4 * 60_000),
    } as Parameters<typeof opencodeEngine.run>[1])
  }
  const read = (name: string) =>
    existsSync(join(worktree.path, name)) ? readFileSync(join(worktree.path, name), 'utf8') : ''
  const totals = (session: string) => {
    const file = join(root, 'export.json')
    execFileSync(
      'sh',
      ['-c', 'opencode session export "$1" --standalone > "$2"', 'sh', session, file],
      {
        cwd: worktree.path,
        stdio: 'pipe',
      },
    )
    return JSON.parse(readFileSync(file, 'utf8')).info.tokens as {
      input: number
      output: number
    }
  }
  const clean = (sessions: (string | undefined)[]) => {
    for (const session of new Set(sessions))
      if (session)
        try {
          execFileSync('opencode', ['session', 'delete', session, '--standalone'], {
            cwd: worktree.path,
            stdio: 'pipe',
          })
        } catch {}
    worktree.cleanup()
    rmSync(root, { recursive: true, force: true })
  }
  return { word, asked, run, read, totals, clean }
}

const correction =
  'second.txt is missing. Create second.txt containing only the code word you were given at the start of this conversation.'

async function resumes(name: string, first: ApprovalMode, second: ApprovalMode) {
  const f = fixture()
  const sessions: (string | undefined)[] = []
  try {
    const a = await f.run(first)
    sessions.push(a.cliSessionId)
    const before = f.asked.length
    const start = a.cliSessionId ? f.totals(a.cliSessionId) : undefined
    const b = await f.run(second, a.cliSessionId, correction)
    sessions.push(b.cliSessionId)
    const total = a.cliSessionId ? f.totals(a.cliSessionId) : undefined
    const checks = {
      sameSession: !!a.cliSessionId && a.cliSessionId === b.cliSessionId,
      remembers: f.read('second.txt').includes(f.word),
      // Contra lo que creció la sesión: `run` además gasta una llamada en el título, que no reporta en sus pasos.
      countsOnce:
        !!start &&
        !!total &&
        total.output - start.output === b.outputTokens &&
        total.input - start.input === b.inputTokens,
      asks: second === 'full' || f.asked.length > before,
    }
    return {
      name,
      ok: Object.values(checks).every(Boolean),
      checks,
      tokens: {
        first: [a.inputTokens, a.outputTokens],
        second: [b.inputTokens, b.outputTokens],
        sessionBefore: start && [start.input, start.output],
        sessionAfter: total && [total.input, total.output],
      },
    }
  } finally {
    f.clean(sessions)
  }
}

async function missing(name: string, mode: ApprovalMode) {
  const f = fixture()
  const gone = 'ses_doesnotexist000000000000'
  let session: string | undefined
  try {
    const a = await f.run(mode, gone, 'first.txt is missing.')
    session = a.cliSessionId
    const checks = {
      newSession: !!session && session !== gone,
      gotTheTask: f.read('first.txt').includes('ONE'),
    }
    return { name, ok: Object.values(checks).every(Boolean), checks }
  } finally {
    f.clean([session])
  }
}

const results = await Promise.all(
  [
    resumes('run → run', 'full', 'full'),
    resumes('run → servidor con aprobaciones', 'full', 'auto-edit'),
    resumes('servidor → servidor', 'auto-edit', 'auto-edit'),
    missing('run, sesión borrada', 'full'),
    missing('servidor, sesión borrada', 'auto-edit'),
  ].map((run) => run.catch((error) => ({ ok: false, error: String(error?.stack ?? error) }))),
)
console.log(JSON.stringify(results, null, 2))
process.exit(results.every((result) => result.ok) ? 0 : 1)
