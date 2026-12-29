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
adapter.runRole = async (input) => ({ text: JSON.stringify({ verdict: 'fail', reason, criteria: [{ text: ${JSON.stringify(CRITERION)}, pass: false, reason, ...(JSON.stringify(input).includes('draft leak') ? { serious: true } : {}), evidence: { file: JSON.stringify(input).includes('hero.png') ? 'hero.png' : 'out.txt', excerpt: 'draft' } }] }), inputTokens: 0, outputTokens: 0, model: input.model, usd: 0 })
adapter.runTurn = async (input) => ({ text: 'simulated follow-up', inputTokens: 0, outputTokens: 0, model: input.model, usd: 0 })
codexEngine.run = async (ctx) => {
  appendFileSync(${JSON.stringify(calls)}, ctx.effectiveRoot + '\\n')
  const draft = ctx.task.id === 'code-task' ? 'draft code' : ctx.task.id === 'leak-task' ? 'draft leak' : 'draft'
  writeFileSync(join(ctx.effectiveRoot, 'out.txt'), draft)
  if (ctx.task.id === 'noted-task') writeFileSync(join(ctx.effectiveRoot, 'hero.png'), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'))
  return { files: [{ path: 'out.txt', content: draft }, ...(ctx.task.id === 'noted-task' ? [{ path: 'hero.png', content: '', binary: true }] : [])], inputTokens: 1000, outputTokens: 200, usd: ctx.task.retry_count ? 0.6 : 0.4, iterations: 1, costByIteration: [], log: [], finalText: 'simulated executor completed' }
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
  // Falla siempre igual. El juez cita una imagen: es diseño, lo anota y no devuelve el trabajo.
  writeFileSync(join(root, 'check.sh'), 'echo "blurry placeholder"\nexit 1\n')
  run('git', ['add', 'README.md', '.gitignore', 'check.sh'], root)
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
        { id: 'photo-task', checks: [{ cmd: 'sh check.sh' }] },
        { id: 'noted-task', output: ['out.txt', 'hero.png'] },
        { id: 'code-task' },
        { id: 'leak-task' },
      ].map((task) => ({
        output: ['out.txt'],
        ...task,
        description: 'Create out.txt',
        engine: 'codex',
        executor_model: 'gpt-6-luna',
        input: [],
        acceptance_criteria: [{ text: CRITERION, kind: 'judgment' }],
        depends_on: [],
        status: 'pending',
        retry_count: 0,
      })),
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
    for (const id of ['photo-task', 'noted-task', 'code-task', 'leak-task']) database.run("INSERT INTO chat_messages (session_id, role, content, task_id, created_at) VALUES (?, 'assistant', ?, ?, ?)", [${JSON.stringify(session.id)}, 'Task created: ' + id, id, new Date().toISOString()])
    database.close()
  `,
    ],
    process.cwd(),
  )
  const attempts = () => readFileSync(calls, 'utf8').trim().split('\n').length
  const runTask = async (id) => {
    const launch = await api(`/api/tasks/${id}/run`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ sessionId: session.id }),
    })
    await step(`simulated ${id} launched`, launch.ok, JSON.stringify(launch))
    await waitLaunchSettled(api, project.id, id, null, 90_000)
    return (await api('/api/tasks', { headers })).data.tasks.find((item) => item.id === id)
  }
  const task = await runTask('photo-task')
  await step(
    'second identical rejection pauses and preserves work',
    task.status === 'paused' &&
      attempts() === 2 &&
      readFileSync(join(task.resume.worktree, 'out.txt'), 'utf8') === 'draft',
    JSON.stringify({ attempts: attempts(), task }),
  )
  const noted = await runTask('noted-task')
  await step(
    'a design objection stays as a note and never sends the work back',
    noted.status === 'done' && noted.qaVerdict === 'fail' && attempts() === 3,
    JSON.stringify({ attempts: attempts(), noted }),
  )
  const code = await runTask('code-task')
  await step(
    'an ordinary objection returns once, then the work is delivered with its note',
    code.status === 'done' && code.qaVerdict === 'fail' && attempts() === 5,
    JSON.stringify({ attempts: attempts(), code }),
  )
  const leak = await runTask('leak-task')
  await step(
    'a serious objection returns once, then waits with its work',
    leak.status === 'paused' &&
      attempts() === 7 &&
      readFileSync(join(leak.resume.worktree, 'out.txt'), 'utf8') === 'draft leak',
    JSON.stringify({ attempts: attempts(), leak }),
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
    (await line.count()) === 1 && text.includes('check.sh'),
    text,
  )
  const notedCard = page.locator('[data-task-card][data-task-id="noted-task"]').first()
  await step(
    'done card shows the objection of the judge',
    (await notedCard.locator('[data-task-state-label]').innerText()) === 'Done · 1 note' &&
      (await notedCard.locator('[data-task-note]').innerText()).includes('blurry placeholder'),
    await notedCard.innerText(),
  )
  const spend = card.locator('[data-task-spend]').first()
  await spend.locator('summary').click()
  await step(
    'card shows what each attempt spent',
    (await spend.locator('summary').innerText()) === '$1.00 · 2 attempts · 100% failed' &&
      (await spend.locator('li').count()) === 2,
    await spend.innerText(),
  )
  await spend.scrollIntoViewIfNeeded()
  await shot('task-repeated-stopped')
}
