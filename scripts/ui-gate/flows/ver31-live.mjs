/** VER.3.1 en vivo — criterios tipados: file/dom los resuelve código; solo visual llega al juez. */
import { execFileSync } from 'node:child_process'
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { parse as yamlParse, stringify as yamlStringify } from 'yaml'
import { completedReply, knownTurnIds, run } from '../lib.mjs'

const EVIDENCE = 'docs/done/evidence/VER.3.1-live.log'
const GIT = ['-c', 'user.name=Gate', '-c', 'user.email=gate@example.invalid']

function runJson(source) {
  return JSON.parse(execFileSync('bun', ['-e', source], { encoding: 'utf8' }))
}

function runsFor(databasePath, taskId) {
  return runJson(`
    import { Database } from 'bun:sqlite'
    const db = new Database(${JSON.stringify(databasePath)}, { readonly: true })
    const runs = db.query('SELECT id, status, qa_verdict, qa_reason, qa_model, qa_criteria_json, checks_json, created_at FROM runs WHERE task_id = ? ORDER BY created_at').all(${JSON.stringify(taskId)})
    const steps = db.query('SELECT type, label, detail FROM run_steps WHERE task_id = ? ORDER BY seq').all(${JSON.stringify(taskId)})
    console.log(JSON.stringify({ runs, steps }))
    db.close()
  `)
}

async function tasksFor(api, projectId) {
  const response = await api('/api/tasks', { headers: { 'x-orchestos-project-id': projectId } })
  return Array.isArray(response.data?.tasks) ? response.data.tasks : []
}

async function waitComposerReady(page) {
  const button = page.locator('button[aria-label="Send message"]:visible').last()
  const deadline = Date.now() + 30_000
  while (Date.now() < deadline) {
    if (await button.isEnabled().catch(() => false)) return
    await page.waitForTimeout(100)
  }
  throw new Error('composer stayed busy')
}

async function startChat(page, agent, projectName) {
  await page.getByRole('button', { name: 'Dev', exact: true }).click()
  const projectRow = page.getByRole('button', { name: projectName, exact: true })
  await projectRow.hover()
  await projectRow
    .locator('..')
    .getByRole('button', { name: 'Launch new agent', exact: true })
    .click()
  const responsePromise = page.waitForResponse(
    (response) =>
      response.request().method() === 'POST' &&
      new URL(response.url()).pathname === '/api/chat/sessions',
  )
  await page
    .getByRole('dialog', { name: 'Launch agent' })
    .getByRole('option', { name: new RegExp(agent, 'i') })
    .first()
    .click()
  const session = await (await responsePromise).json()
  await page.locator(`[data-thread-id="${session.id}"]`).waitFor()
  await page.locator(`[data-session-tab="${session.id}"][aria-selected="true"]`).waitFor()
  return session
}

async function waitTaskDone(api, projectId, taskId, timeoutMs) {
  const deadline = Date.now() + timeoutMs
  let task
  while (Date.now() < deadline) {
    task = (await tasksFor(api, projectId)).find((item) => item.id === taskId)
    if (task && !['pending', 'running'].includes(task.status)) return task
    await delay(2_000)
  }
  return task
}

export default async function ver31Live({ page, api, step, shot, visible, cleanup, databasePath }) {
  const projectRoot = mkdtempSync(join(tmpdir(), 'orchestos-ver31-live-'))
  let projectId
  cleanup(async () => {
    if (projectId)
      await api(`/api/projects/${encodeURIComponent(projectId)}/purge`, { method: 'POST' })
    rmSync(projectRoot, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })
  })
  const repoRoot = process.cwd()
  const log = (line) => appendFileSync(join(repoRoot, EVIDENCE), `${line}\n`)
  mkdirSync(join(repoRoot, 'docs/done/evidence'), { recursive: true })
  writeFileSync(
    join(repoRoot, EVIDENCE),
    `# VER.3.1 live — ${new Date().toISOString()}\n# roles: orchestrator sonnet-5-5, executor haiku-5-5, reviewer sonnet-5-5 (all claude)\n`,
  )

  writeFileSync(join(projectRoot, 'README.md'), '# VER.3.1 live\n')
  writeFileSync(join(projectRoot, '.gitignore'), '.orchestos/\n')
  run('git', ['init', '-q'], projectRoot)
  run('git', ['add', '-A'], projectRoot)
  run('git', [...GIT, 'commit', '-qm', 'fixture'], projectRoot)
  run('bun', ['run', join(repoRoot, 'src/cli.ts'), 'init', projectRoot], repoRoot)
  run('bun', ['run', join(repoRoot, 'src/cli.ts'), 'task', 'init'], projectRoot)
  const configPath = join(projectRoot, 'orchestos.config.yaml')
  const config = existsSync(configPath) ? (yamlParse(readFileSync(configPath, 'utf8')) ?? {}) : {}
  config.roles = {
    orchestrator: { agent: 'claude', model: 'claude-sonnet-5-5', effort: 'low' },
    executor: { agent: 'claude', model: 'claude-haiku-5-5', effort: 'low' },
    reviewer: { agent: 'claude', model: 'claude-sonnet-5-5', effort: 'medium' },
  }
  writeFileSync(configPath, yamlStringify(config))
  run('git', ['add', '-A'], projectRoot)
  run('git', [...GIT, 'commit', '-qm', 'config', '--allow-empty'], projectRoot)

  const project = ((await api('/api/projects')).data ?? []).find(
    (item) => item.path === projectRoot,
  )
  if (!project) throw new Error(`temporary project was not registered: ${projectRoot}`)
  projectId = project.id
  const headers = { 'x-orchestos-project-id': projectId, 'Content-Type': 'application/json' }

  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.getByRole('button', { name: 'Dev', exact: true }).click()
  await page.getByRole('button', { name: basename(projectRoot), exact: true }).click()
  const session = await startChat(page, 'Claude', basename(projectRoot))
  const composer = page.locator('textarea:visible').last()
  await step('composer visible', await visible(composer), 'chat composer')

  // 1. Creación por chat con criterios tipados.
  const before = new Set((await tasksFor(api, projectId)).map((task) => task.id))
  await composer.fill(
    'Crea ya, sin preguntar, UNA tarea (create_task) para una página estática mínima: index.html con un elemento id="hero" que contenga un h1, y styles.css. ' +
      'acceptance_criteria como objetos tipados: {kind:"file", text:"index.html existe", path:"index.html"}, ' +
      '{kind:"dom", text:"#hero visible", selector:"#hero"} y {kind:"visual", text:"la página se ve limpia"}. outputs: index.html, styles.css.',
  )
  await waitComposerReady(page)
  const known = await knownTurnIds(api, projectId, session.id)
  await composer.press('Enter')
  await completedReply(page, api, projectId, session.id, known)
  let created
  const createDeadline = Date.now() + 60_000
  while (Date.now() < createDeadline && !created) {
    created = (await tasksFor(api, projectId)).find((task) => !before.has(task.id))
    if (!created) await delay(1_000)
  }
  await step('chat created the task', Boolean(created), created?.id ?? 'no new task')
  if (!created) return
  const readTask = (id) =>
    (
      yamlParse(readFileSync(join(projectRoot, '.orchestos', 'tasks.yaml'), 'utf8'))?.tasks ?? []
    ).find((task) => task.id === id)
  const declared = readTask(created.id)?.acceptance_criteria ?? []
  const kinds = declared.map((item) => (typeof item === 'string' ? 'string' : item.kind))
  log(`creation path: chat; acceptance_criteria kinds in tasks.yaml: ${JSON.stringify(kinds)}`)
  log(`acceptance_criteria: ${JSON.stringify(declared)}`)
  await step(
    'chat stored typed file, dom and visual criteria',
    ['file', 'dom', 'visual'].every((kind) => kinds.includes(kind)),
    JSON.stringify(declared),
  )
  await shot('chat-task-created')

  // 2. El run termina; qa_criteria_json trae source en los ejecutables y solo visual va al juez.
  const finished = await waitTaskDone(api, projectId, created.id, 8 * 60_000)
  const first = runsFor(databasePath, created.id)
  const lastRun = first.runs.at(-1)
  const criteria = JSON.parse(lastRun?.qa_criteria_json ?? '[]')
  log(`task ${created.id} status=${finished?.status}; runs=${first.runs.length}`)
  log(`run qa_verdict=${lastRun?.qa_verdict} qa_model=${lastRun?.qa_model}`)
  log(`qa_criteria_json: ${JSON.stringify(criteria)}`)
  await step(
    'task done',
    finished?.status === 'done' && existsSync(join(projectRoot, 'index.html')),
    JSON.stringify({ status: finished?.status, retry: finished?.retryReason }),
  )
  const byKind = (kind) => criteria.find((item) => item.kind === kind)
  await step(
    'file criterion resolved by check and passed',
    byKind('file')?.pass === true && byKind('file')?.evidence?.source === 'check',
    JSON.stringify(byKind('file')),
  )
  await step(
    'dom criterion resolved by browser and passed',
    byKind('dom')?.pass === true && byKind('dom')?.evidence?.source === 'browser',
    JSON.stringify(byKind('dom')),
  )
  const visual = criteria.find((item) => item.text === 'la página se ve limpia')
  await step(
    'only visual went to the judge',
    Boolean(lastRun?.qa_model) &&
      Boolean(visual) &&
      !['check', 'browser'].includes(visual?.evidence?.source),
    JSON.stringify({ qa_model: lastRun?.qa_model, visual }),
  )
  await shot('run-done')

  // 3. Fallo sembrado: la página no lleva id="hero"; el dom debe fallar sin llamar al juez.
  const tasksPath = join(projectRoot, '.orchestos', 'tasks.yaml')
  const doc = yamlParse(readFileSync(tasksPath, 'utf8'))
  const seedId = 'seed-no-hero'
  doc.tasks.push({
    id: seedId,
    description:
      'Create other.html with a single <h1 id="title">Hola</h1> inside <main>. The page deliberately has NO element with id "hero"; do not add one. Do nothing else.',
    ...Object.fromEntries(
      Object.entries(readTask(created.id) ?? {}).filter(([key]) =>
        ['engine', 'executor', 'executor_model'].includes(key),
      ),
    ),
    input: [],
    output: ['other.html'],
    depends_on: [],
    status: 'pending',
    retry_count: 0,
    acceptance_criteria: [
      { kind: 'file', text: 'other.html exists', path: 'other.html' },
      { kind: 'dom', text: '#hero visible', selector: '#hero', path: '/other.html' },
      { kind: 'visual', text: 'the page looks clean' },
    ],
  })
  writeFileSync(tasksPath, yamlStringify(doc))
  run(
    'bun',
    [
      '-e',
      `import { Database } from 'bun:sqlite'
       const db = new Database(${JSON.stringify(databasePath)})
       db.run("INSERT INTO chat_messages (session_id, role, content, task_id, created_at) VALUES (?, 'assistant', ?, ?, ?)", [${JSON.stringify(session.id)}, 'Task created: ${seedId}', ${JSON.stringify(seedId)}, new Date().toISOString()])
       db.close()`,
    ],
    repoRoot,
  )
  const launch = await api(`/api/tasks/${seedId}/run`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ sessionId: session.id }),
  })
  await step('seed task launched', launch.ok, JSON.stringify(launch).slice(0, 300))
  let seeded
  const seedDeadline = Date.now() + 6 * 60_000
  let seededRuns = { runs: [], steps: [] }
  while (Date.now() < seedDeadline) {
    seededRuns = runsFor(databasePath, seedId)
    seeded = (await tasksFor(api, projectId)).find((task) => task.id === seedId)
    if (seededRuns.runs.length > 0 && seeded && seeded.status !== 'running') break
    await delay(2_000)
  }
  const failed = seededRuns.runs.find((item) => /CRITERION \d+ FAIL dom/.test(item.qa_reason ?? ''))
  const stepLines = seededRuns.steps
    .map((item) => `${item.label} ${item.detail ?? ''}`)
    .filter((line) => /CRITERION/.test(line))
  log(`seed task ${seedId} status=${seeded?.status} retry=${seeded?.retryReason ?? ''}`)
  for (const item of seededRuns.runs)
    log(
      `seed run status=${item.status} qa_verdict=${item.qa_verdict} qa_model=${item.qa_model} reason=${JSON.stringify(item.qa_reason)}`,
    )
  for (const line of stepLines) log(`step: ${line.slice(0, 400)}`)
  log(`qa_criteria_json (failed run): ${failed?.qa_criteria_json ?? 'none'}`)
  await step(
    'seeded dom failure sends the task to retry/pause',
    Boolean(failed) && ['pending', 'paused', 'failed', 'retry'].includes(seeded?.status),
    JSON.stringify({ status: seeded?.status, reason: failed?.qa_reason?.slice(0, 300) }),
  )
  await step(
    'CRITERION FAIL dom line recorded',
    /CRITERION \d+ FAIL dom/.test(failed?.qa_reason ?? ''),
    failed?.qa_reason?.slice(0, 300) ?? 'no failed run',
  )
  await step(
    'judge not called for the failing attempt',
    Boolean(failed) && failed.qa_verdict === 'fail' && !failed.qa_model,
    JSON.stringify({ qa_verdict: failed?.qa_verdict, qa_model: failed?.qa_model ?? null }),
  )
  await shot('seed-failure')
}
