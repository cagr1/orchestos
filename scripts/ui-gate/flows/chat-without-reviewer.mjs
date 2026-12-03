import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { parse, stringify } from 'yaml'
import { knownTurnIds, run, waitTurnSettled } from '../lib.mjs'

export default async function chatWithoutReviewer({
  page,
  api,
  step,
  shot,
  cleanup,
  restartDashboard,
  expectHttpError,
}) {
  const fixture = mkdtempSync(join(tmpdir(), 'orchestos-without-reviewer-'))
  const root = join(fixture, 'project')
  mkdirSync(root)
  const preload = join(fixture, 'adapter.ts')
  writeFileSync(
    preload,
    `
import { cliChatAdapterFor } from ${JSON.stringify(resolve('src/run/executors/chat-adapters.ts'))}
import { readCliModelCatalogsCached } from ${JSON.stringify(resolve('src/dashboard/chat-cli-models.ts'))}
await readCliModelCatalogsCached({ read: async () => [] })
const adapter = cliChatAdapterFor('codex')!
adapter.validateModel = () => null
adapter.runTurn = async (input) => {
  if (!input.mcpOffer?.tools.includes('create_task')) throw new Error('create_task not offered')
  input.onStep({ type: 'tool_use', label: 'mcp__orchestos__create_task', detail: JSON.stringify({ title: 'Update README', description: 'Add a marker to README.md', outputs: ['README.md'] }) })
  return { text: 'README update proposed.', model: input.model, resultLabel: 'fixture', inputTokens: 1, outputTokens: 1, usd: 0, readAudit: { status: 'unverified', reason: 'fixture' } }
}
adapter.runRole = async (input) => ({ text: JSON.stringify({ id: 'without-reviewer', description: 'Update README', output: ['README.md'], task_class: 'implement' }), model: input.model, inputTokens: 1, outputTokens: 1, usd: 0 })
`,
  )
  const previous = process.env.BUN_OPTIONS
  let project
  cleanup(async () => {
    if (project) {
      const purged = await api(`/api/projects/${encodeURIComponent(project.id)}/purge`, {
        method: 'POST',
      })
      if (!purged.ok) throw new Error(JSON.stringify(purged))
      const projects = await api('/api/projects')
      if (projects.data.some((item) => item.id === project.id)) throw new Error('Project remains')
    }
    if (previous === undefined) delete process.env.BUN_OPTIONS
    else process.env.BUN_OPTIONS = previous
    await restartDashboard()
    rmSync(fixture, { recursive: true, force: true })
  })
  process.env.BUN_OPTIONS = `${previous ?? ''} --preload=${preload}`.trim()
  await restartDashboard()
  writeFileSync(join(root, 'README.md'), '# Without reviewer\n')
  run('git', ['init', '-q'], root)
  run('git', ['add', 'README.md'], root)
  run(
    'git',
    ['-c', 'user.name=Gate', '-c', 'user.email=gate@example.invalid', 'commit', '-qm', 'fixture'],
    root,
  )
  run('bun', ['run', resolve('src/cli.ts'), 'init', root], process.cwd())
  writeFileSync(
    join(root, 'orchestos.config.yaml'),
    stringify({
      permissionMode: 'manual',
      roles: {
        orchestrator: { agent: 'codex', model: 'gpt-6-luna' },
        executor: { agent: 'codex', model: 'gpt-6-luna' },
      },
    }),
  )
  writeFileSync(join(root, 'tasks.yaml'), stringify({ version: 1, project: 'gate', tasks: [] }))
  project = (await api('/api/projects')).data.find((item) => item.path === root)
  if (!project) throw new Error('Project missing')
  const headers = { 'x-orchestos-project-id': project.id, 'Content-Type': 'application/json' }
  const created = await api('/api/chat/sessions', {
    method: 'POST',
    headers,
    body: JSON.stringify({ projectId: project.id, agent: 'codex', title: 'Without reviewer' }),
  })
  if (!created.ok) throw new Error(JSON.stringify(created))
  const session = created.data
  await page.route('**/api/chat/cli-models', (route) =>
    route.fulfill({
      json: [
        {
          id: 'codex',
          chat: true,
          installed: true,
          models: [{ id: 'gpt-6-luna', name: 'GPT-6-Luna', short: 'GPT-6-Luna' }],
          efforts: [],
        },
      ],
    }),
  )
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.getByRole('button', { name: 'Dev', exact: true }).click()
  await page.getByRole('button', { name: basename(root), exact: true }).click()
  await page.locator(`[data-session-tab="${session.id}"]`).click()
  const known = await knownTurnIds(api, project.id, session.id)
  await page.locator('textarea:visible').last().fill('Add a marker to README.md')
  await page.getByRole('button', { name: 'Send message', exact: true }).click()
  const turn = await waitTurnSettled(api, project.id, session.id, known, 30_000)
  if (turn.settled.outcome !== 'completed') throw new Error(JSON.stringify(turn))
  const card = page.locator('[data-task-state="held"]').last()
  await card.waitFor({ state: 'visible' })
  const tasks = await api('/api/tasks', { headers })
  const task = tasks.data.tasks[0]
  const persisted = parse(readFileSync(join(root, 'tasks.yaml'), 'utf8')).tasks
  await step(
    'chat creates a visible held task without Reviewer',
    tasks.ok &&
      tasks.data.tasks.length === 1 &&
      persisted[0]?.id === task.id &&
      (await card.isVisible()),
    JSON.stringify({ task, persisted }),
  )
  const config = await api('/api/config', { headers })
  await step(
    'effective configuration has creation roles and no Reviewer',
    config.ok &&
      Boolean(config.data.roleAssignments?.orchestrator) &&
      Boolean(config.data.roleAssignments?.executor) &&
      !config.data.roleAssignments?.reviewer,
    JSON.stringify(config.data.roleAssignments),
  )
  await shot('task-created-without-reviewer')
  expectHttpError(/\/api\/tasks\/[^/]+\/run$/)
  const response = page.waitForResponse(
    (res) =>
      new URL(res.url()).pathname === `/api/tasks/${task.id}/run` &&
      res.request().method() === 'POST',
  )
  await page.getByRole('button', { name: 'Approve & Run', exact: true }).click()
  const launched = await response
  const error = await launched.json()
  const message = 'Reviewer role is unassigned — assign it in Settings → Model routing'
  await page.getByText(message, { exact: true }).waitFor({ state: 'visible' })
  await step(
    'launch requests Reviewer in the UI',
    launched.status() === 400 &&
      error.code === 'role_unassigned' &&
      error.error === message &&
      (await page.getByText(message, { exact: true }).isVisible()),
    JSON.stringify(error),
  )
  const after = await api('/api/tasks', { headers })
  await step(
    'rejected launch preserves the pending task',
    after.data.tasks.length === 1 &&
      after.data.tasks[0].id === task.id &&
      after.data.tasks[0].status === 'pending' &&
      readFileSync(join(root, 'README.md'), 'utf8') === '# Without reviewer\n',
    JSON.stringify(after.data.tasks),
  )
  await shot('launch-needs-reviewer')
}
