import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { stringify } from 'yaml'
import { run, waitLaunchSettled, writeGateRoles } from '../lib.mjs'

const CRITERION = 'The page shows a real photo'

export default async function taskRepeated({
  page,
  api,
  step,
  shot,
  cleanup,
  restartDashboard,
  databasePath,
}) {
  const fixture = mkdtempSync(join(tmpdir(), 'orchestos-task-repeated-'))
  const root = join(fixture, 'project')
  mkdirSync(root)
  const calls = join(fixture, 'calls')
  const preload = join(fixture, 'simulated-executor.ts')
  writeFileSync(
    preload,
    `
import { appendFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { codexEngine } from ${JSON.stringify(resolve('src/run/executors/codex.ts'))}
import { cliChatAdapterFor } from ${JSON.stringify(resolve('src/run/executors/chat-adapters.ts'))}
const adapter = cliChatAdapterFor('codex')!
const reason = 'The photo is still a blurry placeholder'
adapter.runRole = async (input) => ({ text: JSON.stringify({ verdict: 'fail', reason, criteria: [{ index: 1, text: ${JSON.stringify(CRITERION)}, pass: false, reason, evidence: { source: 'file', path: 'out.txt', excerpt: 'draft' } }] }), inputTokens: 0, outputTokens: 0, model: input.model, usd: 0 })
adapter.runTurn = async (input) => ({ text: 'simulated follow-up', inputTokens: 0, outputTokens: 0, model: input.model, usd: 0 })
codexEngine.run = async (ctx) => {
  appendFileSync(${JSON.stringify(calls)}, ctx.effectiveRoot + '\\n')
  writeFileSync(join(ctx.effectiveRoot, 'out.txt'), 'draft')
  return { files: [{ path: 'out.txt', content: 'draft' }], inputTokens: 0, outputTokens: 0, usd: 0, iterations: 1, costByIteration: [], log: [], finalText: 'simulated executor completed' }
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
  writeFileSync(join(root, 'README.md'), '# Repeated fixture\n')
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
      project: 'repeated',
      tasks: [
        {
          id: 'photo-task',
          description: 'Create out.txt',
          engine: 'codex',
          executor_model: 'gpt-6-luna',
          input: [],
          output: ['out.txt'],
          acceptance_criteria: [{ text: CRITERION, kind: 'judgment' }],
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
      body: JSON.stringify({ projectId: project.id, agent: 'codex', title: 'Repeated fixture' }),
    })
  ).data
  run(
    'bun',
    [
      '-e',
      `
    import { Database } from 'bun:sqlite'
    const database = new Database(${JSON.stringify(databasePath)})
    database.run("INSERT INTO chat_messages (session_id, role, content, task_id, created_at) VALUES (?, 'assistant', ?, 'photo-task', ?)", [${JSON.stringify(session.id)}, 'Task created: photo-task', new Date().toISOString()])
    database.close()
  `,
    ],
    process.cwd(),
  )
  const attempts = () => readFileSync(calls, 'utf8').trim().split('\n').length
  const launch = await api('/api/tasks/photo-task/run', {
    method: 'POST',
    headers,
    body: JSON.stringify({ sessionId: session.id }),
  })
  await step('simulated task launched', launch.ok, JSON.stringify(launch))
  await waitLaunchSettled(api, project.id, 'photo-task', null, 90_000)
  const task = (await api('/api/tasks', { headers })).data.tasks.find(
    (item) => item.id === 'photo-task',
  )
  await step(
    'second identical rejection pauses and preserves work',
    task.status === 'paused' &&
      attempts() === 2 &&
      readFileSync(join(task.resume.worktree, 'out.txt'), 'utf8') === 'draft',
    JSON.stringify({ attempts: attempts(), task }),
  )
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.getByRole('button', { name: 'Dev', exact: true }).click()
  await page.getByText('Repeated fixture', { exact: true }).first().click()
  const card = page.locator('[data-task-id="photo-task"]').first()
  const line = card.getByText(/^Stopped: rejected twice for the same reason/)
  await line.first().waitFor()
  const text = await card.innerText()
  await step(
    'card says once why it stopped and on what',
    (await line.count()) === 1 &&
      text.includes(CRITERION) &&
      text.split('blurry placeholder').length === 2,
    text,
  )
  await shot('task-repeated-stopped')
}
