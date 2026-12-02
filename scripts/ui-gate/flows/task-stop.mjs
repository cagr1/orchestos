import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { stringify } from 'yaml'
import { run, waitLaunchSettled, writeGateRoles } from '../lib.mjs'

export default async function taskStop({
  page,
  api,
  step,
  shot,
  cleanup,
  restartDashboard,
  databasePath,
}) {
  const fixture = mkdtempSync(join(tmpdir(), 'orchestos-task-stop-'))
  const root = join(fixture, 'project')
  mkdirSync(root)
  const marker = join(fixture, 'started')
  const resumed = join(fixture, 'resumed')
  const preload = join(fixture, 'simulated-executor.ts')
  writeFileSync(
    preload,
    `
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { codexEngine } from ${JSON.stringify(resolve('src/run/executors/codex.ts'))}
import { cliChatAdapterFor } from ${JSON.stringify(resolve('src/run/executors/chat-adapters.ts'))}
const adapter = cliChatAdapterFor('codex')!
adapter.runRole = async (input) => ({ text: JSON.stringify({ verdict: 'pass', reason: 'simulated reviewer' }), inputTokens: 0, outputTokens: 0, model: input.model, usd: 0 })
codexEngine.run = async (ctx) => {
  const file = join(ctx.effectiveRoot, 'out.txt')
  if (!existsSync(${JSON.stringify(marker)})) {
    writeFileSync(file, 'partial')
    writeFileSync(${JSON.stringify(marker)}, ctx.effectiveRoot)
    await new Promise(() => { setInterval(() => {}, 1000) })
  }
  if (readFileSync(file, 'utf8') !== 'partial') throw new Error('Partial work lost')
  writeFileSync(${JSON.stringify(resumed)}, ctx.effectiveRoot)
  return { files: [{ path: 'out.txt', content: 'complete' }], inputTokens: 0, outputTokens: 0, usd: 0, iterations: 1, costByIteration: [], log: [], finalText: 'simulated executor completed' }
}
`,
  )
  const previousOptions = process.env.BUN_OPTIONS
  let project
  cleanup(async () => {
    if (project) {
      const purged = await api(`/api/projects/${encodeURIComponent(project.id)}/purge`, {
        method: 'POST',
      })
      if (!purged.ok) throw new Error(`purge: ${JSON.stringify(purged)}`)
      const projects = await api('/api/projects')
      if (projects.data.some((item) => item.id === project.id)) throw new Error('project remains')
    }
    if (previousOptions === undefined) delete process.env.BUN_OPTIONS
    else process.env.BUN_OPTIONS = previousOptions
    await restartDashboard()
    rmSync(fixture, { recursive: true, force: true })
  })
  process.env.BUN_OPTIONS = `${previousOptions ?? ''} --preload=${preload}`.trim()
  await restartDashboard()
  writeFileSync(join(root, 'README.md'), '# Stop fixture\n')
  writeFileSync(join(root, '.gitignore'), '.orchestos/\n')
  run('git', ['init', '-q'], root)
  writeFileSync(
    join(root, '.git', 'config'),
    '\n[user]\nname = Gate\nemail = gate@example.invalid\n',
    { flag: 'a' },
  )
  run('git', ['add', 'README.md', '.gitignore'], root)
  run(
    'git',
    ['-c', 'user.name=Gate', '-c', 'user.email=gate@example.invalid', 'commit', '-qm', 'fixture'],
    root,
  )
  run('bun', ['run', resolve('src/cli.ts'), 'init', root], process.cwd())
  writeGateRoles(root)
  writeFileSync(
    join(root, 'tasks.yaml'),
    stringify({
      version: 1,
      project: 'stop',
      tasks: [
        {
          id: 'stop-task',
          description: 'Create out.txt',
          engine: 'codex',
          executor_model: 'gpt-6-luna',
          input: [],
          output: ['out.txt'],
          depends_on: [],
          status: 'pending',
          retry_count: 0,
        },
      ],
    }),
  )
  run('git', ['add', '-A'], root)
  run(
    'git',
    ['-c', 'user.name=Gate', '-c', 'user.email=gate@example.invalid', 'commit', '-qm', 'task'],
    root,
  )
  project = (await api('/api/projects')).data.find((item) => item.path === root)
  if (!project) throw new Error('fixture project missing')
  const headers = { 'x-orchestos-project-id': project.id, 'Content-Type': 'application/json' }
  const session = (
    await api('/api/chat/sessions', {
      method: 'POST',
      headers,
      body: JSON.stringify({ projectId: project.id, agent: 'codex', title: 'Stop fixture' }),
    })
  ).data
  run(
    'bun',
    [
      '-e',
      `
    import { Database } from 'bun:sqlite'
    const database = new Database(${JSON.stringify(databasePath)})
    database.run("INSERT INTO chat_messages (session_id, role, content, task_id, created_at) VALUES (?, 'assistant', ?, 'stop-task', ?)", [${JSON.stringify(session.id)}, 'Task created: stop-task', new Date().toISOString()])
    database.close()
  `,
    ],
    process.cwd(),
  )
  const launch = await api('/api/tasks/stop-task/run', {
    method: 'POST',
    headers,
    body: JSON.stringify({ sessionId: session.id }),
  })
  await step('simulated task launched', launch.ok, JSON.stringify(launch))
  for (let i = 0; i < 120 && !existsSync(marker); i++) await page.waitForTimeout(500)
  if (!existsSync(marker)) throw new Error('simulated executor did not start')
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.getByRole('button', { name: 'Dev', exact: true }).click()
  await page.getByRole('button', { name: basename(root), exact: true }).click()
  await page.getByText('Stop fixture', { exact: true }).first().click()
  const card = page.locator('[data-task-id="stop-task"]').first()
  await card.getByRole('button', { name: 'Stop', exact: true }).waitFor()
  await shot('task-stop-running')
  await card.getByRole('button', { name: 'Stop', exact: true }).click()
  await waitLaunchSettled(api, project.id, 'stop-task', null, 30000)
  await card.getByRole('button', { name: 'Resume', exact: true }).waitFor({ timeout: 30000 })
  const paused = (await api('/api/tasks', { headers })).data.tasks.find(
    (item) => item.id === 'stop-task',
  )
  await step(
    'Stop pauses and preserves work',
    paused.status === 'paused' &&
      paused.retryReason === 'detenida por ti' &&
      readFileSync(join(paused.resume.worktree, 'out.txt'), 'utf8') === 'partial',
    JSON.stringify(paused),
  )
  await step(
    'Paused with Resume and Apply',
    (await card.innerText()).includes('Paused') &&
      (await card.getByRole('button', { name: 'Apply', exact: true }).isVisible()),
    await card.innerText(),
  )
  await shot('task-stop-paused')
  await card.getByRole('button', { name: 'Resume', exact: true }).click()
  const finished = await waitLaunchSettled(
    api,
    project.id,
    'stop-task',
    launch.data.launchId,
    60000,
  )
  await step(
    'Resume completes in the same worktree',
    finished.settled.outcome === 'completed' &&
      readFileSync(marker, 'utf8') === readFileSync(resumed, 'utf8') &&
      readFileSync(join(root, 'out.txt'), 'utf8') === 'complete',
    JSON.stringify({
      finished,
      originalWorktree: readFileSync(marker, 'utf8'),
      resumedWorktree: readFileSync(resumed, 'utf8'),
    }),
  )
  await shot('task-stop-complete')
}
