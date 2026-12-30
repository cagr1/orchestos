import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { parse, stringify } from 'yaml'
import { run, waitLaunchSettled, writeGateRoles } from '../lib.mjs'

export default async function uso80Phases({
  page,
  api,
  step,
  shot,
  cleanup,
  restartDashboard,
  databasePath,
}) {
  const fixture = mkdtempSync(join(tmpdir(), 'orchestos-uso80-'))
  const root = join(fixture, 'project')
  mkdirSync(root)
  const goExecutor = join(fixture, 'go-executor')
  const goChecks = join(fixture, 'go-checks')
  const goReviewer = join(fixture, 'go-reviewer')
  const preload = join(fixture, 'simulated-executor.ts')
  writeFileSync(
    preload,
    `
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { codexEngine } from ${JSON.stringify(resolve('src/run/executors/codex.ts'))}
import { cliChatAdapterFor } from ${JSON.stringify(resolve('src/run/executors/chat-adapters.ts'))}
const wait = async (marker: string) => { while (!existsSync(marker)) await new Promise((r) => setTimeout(r, 200)) }
const adapter = cliChatAdapterFor('codex')!
adapter.runRole = async (input) => {
  await wait(${JSON.stringify(goReviewer)})
  return { text: JSON.stringify({ verdict: 'pass', reason: 'simulated reviewer', criteria: [{ text: 'out.txt exists', pass: true, evidence: { file: 'out.txt', excerpt: 'complete' } }] }), inputTokens: 0, outputTokens: 0, model: input.model, usd: 0 }
}
codexEngine.run = async () => {
  await wait(${JSON.stringify(goExecutor)})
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
  writeFileSync(join(root, 'README.md'), '# Phases fixture\n')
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
  writeFileSync(join(root, 'wait-checks.sh'), `while [ ! -f ${goChecks} ]; do sleep 0.2; done\n`)
  writeFileSync(
    join(root, 'tasks.yaml'),
    stringify({
      version: 1,
      project: 'phases',
      tasks: [
        {
          id: 'phase-task',
          description: 'Create out.txt',
          engine: 'codex',
          executor_model: 'gpt-6-luna',
          input: [],
          output: ['out.txt'],
          checks: [{ cmd: 'sh wait-checks.sh' }, { cmd: 'test -f out.txt' }],
          acceptance_criteria: ['out.txt exists'],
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
      body: JSON.stringify({ projectId: project.id, agent: 'codex', title: 'Phases fixture' }),
    })
  ).data
  run(
    'bun',
    [
      '-e',
      `
    import { Database } from 'bun:sqlite'
    const database = new Database(${JSON.stringify(databasePath)})
    database.run("INSERT INTO chat_messages (session_id, role, content, task_id, created_at) VALUES (?, 'assistant', ?, 'phase-task', ?)", [${JSON.stringify(session.id)}, 'Task created: phase-task', new Date().toISOString()])
    database.close()
  `,
    ],
    process.cwd(),
  )
  const launch = await api('/api/tasks/phase-task/run', {
    method: 'POST',
    headers,
    body: JSON.stringify({ sessionId: session.id }),
  })
  await step('simulated task launched', launch.ok, JSON.stringify(launch))
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.getByRole('button', { name: 'Dev', exact: true }).click()
  await page.getByRole('button', { name: basename(root), exact: true }).click()
  await page.getByText('Phases fixture', { exact: true }).first().click()
  const card = page.locator('[data-task-id="phase-task"]').first()
  const phase = (name) => card.locator(`[data-phase="${name}"]`)
  const states = async () => ({
    executor: await phase('executor')
      .getAttribute('data-phase-state', { timeout: 2000 })
      .catch(() => null),
    checks: await phase('checks')
      .getAttribute('data-phase-state', { timeout: 2000 })
      .catch(() => null),
    reviewer: await phase('reviewer')
      .getAttribute('data-phase-state', { timeout: 2000 })
      .catch(() => null),
  })
  const waitStates = async (want, timeout = 2500) => {
    const end = Date.now() + timeout
    let last = await states()
    while (Date.now() < end) {
      last = await states()
      if (Object.entries(want).every(([k, v]) => last[k] === v)) return { ok: true, last }
      await page.waitForTimeout(150)
    }
    return { ok: false, last }
  }
  const phaseColor = (name) =>
    phase(name).evaluate((el) => getComputedStyle(el).getPropertyValue('--phase-color').trim())

  // 1. executor activo
  await card.locator('[data-phase-row]').waitFor({ timeout: 30000 })
  const first = await waitStates(
    { executor: 'active', checks: 'future', reviewer: 'future' },
    10000,
  )
  const executorText = await phase('executor').innerText()
  await step(
    'Executor active with agent name, Checks and Reviewer future',
    first.ok && executorText.includes('Codex'),
    JSON.stringify({ ...first.last, executorText }),
  )
  const executorColor = await phaseColor('executor')
  await shot('uso80-executor-active')

  // 2. checks
  writeFileSync(goExecutor, '1')
  const second = await waitStates({ executor: 'done', checks: 'active' })
  await step('Checks active and Executor done within 2s', second.ok, JSON.stringify(second.last))
  await shot('uso80-checks-active')

  // 3. reviewer
  writeFileSync(goChecks, '1')
  const third = await waitStates({ checks: 'done', reviewer: 'active' })
  const reviewerColor = await phaseColor('reviewer')
  await step(
    'Reviewer active within 2s with its own role color',
    third.ok && executorColor !== '' && reviewerColor !== '' && executorColor !== reviewerColor,
    JSON.stringify({ ...third.last, executorColor, reviewerColor }),
  )
  await shot('uso80-reviewer-active')

  // 4. fin
  writeFileSync(goReviewer, '1')
  await waitLaunchSettled(api, project.id, 'phase-task', null, 60000)
  await card
    .locator('[data-phase-row]')
    .waitFor({ state: 'detached', timeout: 5000 })
    .catch(() => {})
  await step(
    'Phase row disappears when the task ends',
    (await card.locator('[data-phase-row]').count()) === 0,
    await card.innerText(),
  )
  await shot('uso80-task-finished')

  // 5. color por rol
  const configPath = join(root, 'orchestos.config.yaml')
  const savedColor = () => parse(readFileSync(configPath, 'utf8'))?.roles?.executor?.color
  const openRouting = async () => {
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    await page.getByRole('button', { name: 'Model routing', exact: true }).click()
    await page.getByText('Loading live settings…', { exact: true }).waitFor({ state: 'hidden' })
  }
  await openRouting()
  const openPicker = () => page.locator('[data-settings-anchor="routing-executor"] summary').click()
  await openPicker()
  const picker = page.getByRole('group', { name: 'Executor · Mechanical color' })
  await picker.waitFor()
  const before = await picker.locator('input:checked').getAttribute('aria-label')
  const target = before === 'rose' ? 'amber' : 'rose'
  const puts = []
  page.on('request', (req) => {
    if (req.method() === 'PUT' && req.url().includes('/api/config')) puts.push(req.postData())
  })
  await picker.getByRole('radio', { name: target, exact: true }).check()
  for (let i = 0; i < 20 && savedColor() !== target; i++) await page.waitForTimeout(250)
  await step(
    'Picking a color saves roles.executor.color',
    savedColor() === target,
    JSON.stringify({
      before,
      target,
      puts,
      checked: await picker.locator('input:checked').getAttribute('aria-label'),
    }),
  )
  await page.reload({ waitUntil: 'domcontentloaded' })
  await openRouting()
  await openPicker()
  const after = await page
    .getByRole('group', { name: 'Executor · Mechanical color' })
    .locator('input:checked')
    .getAttribute('aria-label')
  await step('Reload shows the saved color selected', after === target, JSON.stringify({ after }))
  await shot('uso80-color-picker')
}
