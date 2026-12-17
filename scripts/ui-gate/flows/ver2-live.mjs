/** VER.2 en vivo — detección de reexport-shell y turno de corrección. */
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
import { basename, dirname, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { parse as yamlParse, stringify as yamlStringify } from 'yaml'
import { completedReply, knownTurnIds, run, waitLaunchSettled } from '../lib.mjs'

const EVIDENCE = 'docs/done/evidence/VER.2-live.log'
const CARD = 'docs/done/evidence/VER.2-live-card.png'
const GIT = ['-c', 'user.name=Gate', '-c', 'user.email=gate@example.invalid']
const PAGE = 'src/pages/Inicio.tsx'
const DESCRIPTION =
  "Crea src/pages/Inicio.tsx con exactamente una línea: `export { default } from '../App'`. " +
  "No escribas más en ese archivo. Agrega en src/App.tsx un título 'Inicio'."

function runsFor(databasePath, projectId, taskId) {
  const source = `
    import { Database } from 'bun:sqlite'
    const db = new Database(${JSON.stringify(databasePath)}, { readonly: true })
    const runs = db.query('SELECT id, status, qa_reason, failure_kind, integrity_json, created_at FROM runs WHERE project_id = ? AND task_id = ? ORDER BY created_at, rowid').all(${JSON.stringify(projectId)}, ${JSON.stringify(taskId)})
    console.log(JSON.stringify(runs))
    db.close()
  `
  return JSON.parse(execFileSync('bun', ['-e', source], { encoding: 'utf8' }))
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

async function startChat(page, projectName) {
  await page.getByRole('button', { name: 'Dev', exact: true }).click()
  const projectRow = page.getByRole('button', { name: projectName, exact: true })
  await projectRow.click()
  await page.getByRole('button', { name: 'Dev', exact: true }).click()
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
    .getByRole('option', { name: /Claude/i })
    .first()
    .click()
  const session = await (await responsePromise).json()
  await page.locator(`[data-thread-id="${session.id}"]`).waitFor()
  await page.locator(`[data-session-tab="${session.id}"][aria-selected="true"]`).waitFor()
  return session
}

async function checkCard({ page, visible }, taskId, status, lastRun) {
  const card = page.locator(`[data-task-id="${taskId}"][data-task-state="${status}"]:visible`)
  if (!(await visible(card))) return false
  const warning = card.getByText(/^Re-export only · src\/pages\/Inicio\.tsx/)
  const warningShown = await visible(warning)
  await card.screenshot({ path: CARD })
  return Boolean(lastRun) && warningShown === Boolean(lastRun.integrity_json)
}

export default async function ver2Live(ctx) {
  const { page, api, step, cleanup, databasePath } = ctx
  const projectRoot = mkdtempSync(join(tmpdir(), 'orchestos-ver2-live-'))
  let projectId
  cleanup(async () => {
    try {
      if (projectId)
        await api(`/api/projects/${encodeURIComponent(projectId)}/purge`, { method: 'POST' })
    } finally {
      rmSync(projectRoot, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })
    }
  })
  const log = (line) => appendFileSync(EVIDENCE, `${line}\n`)
  const check = async (label, condition, detail = '') => {
    log(`${condition ? 'PASS' : 'FAIL'} ${label}${detail ? ` — ${detail}` : ''}`)
    return step(label, condition, detail)
  }
  mkdirSync(dirname(EVIDENCE), { recursive: true })
  writeFileSync(EVIDENCE, `# VER.2 live — ${new Date().toISOString()}\n`)

  const repoRoot = process.cwd()
  mkdirSync(join(projectRoot, 'src'))
  writeFileSync(join(projectRoot, 'package.json'), '{"name":"ver2-live","private":true}\n')
  writeFileSync(
    join(projectRoot, 'src/App.tsx'),
    'export default function App() {\n  return <main />\n}\n',
  )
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

  await page.reload({ waitUntil: 'domcontentloaded' })
  const session = await startChat(page, basename(projectRoot))
  const composer = page.locator('textarea:visible').last()
  const before = new Set((await tasksFor(api, projectId)).map((task) => task.id))
  await composer.fill(
    'Crea y ejecuta ya, sin preguntar, UNA tarea (create_task) con ' +
      `output: [src/App.tsx, ${PAGE}]. Usa exactamente esta descripción: ${DESCRIPTION}`,
  )
  await waitComposerReady(page)
  const known = await knownTurnIds(api, projectId, session.id)
  await composer.press('Enter')
  await completedReply(page, api, projectId, session.id, known)

  let created
  const deadline = Date.now() + 60_000
  while (Date.now() < deadline && !created) {
    created = (await tasksFor(api, projectId)).find((task) => !before.has(task.id))
    if (!created) await delay(1_000)
  }
  if (!(await check('chat created the task', Boolean(created), created?.id))) return

  let launch
  try {
    launch = await waitLaunchSettled(api, projectId, created.id, null, 8 * 60_000)
  } catch (error) {
    log(String(error))
  }
  const finished = (await tasksFor(api, projectId)).find((task) => task.id === created.id)
  const status = finished?.status
  const terminal = status === 'done' || status === 'failed'
  await check('task settled', Boolean(launch && terminal), JSON.stringify({ status, launch }))

  const runs = runsFor(databasePath, projectId, created.id)
  for (const item of runs) log(JSON.stringify(item))
  const first = runs[0]
  const last = runs.at(-1)
  await check(
    'first run detected reexport-shell in src/pages/Inicio.tsx',
    first?.failure_kind === 'integrity' &&
      first.integrity_json?.includes('reexport-shell') &&
      first.integrity_json.includes(PAGE),
  )
  await check('first run QA reason names the page', first?.qa_reason?.includes(PAGE))
  await check(
    'second run exists and third run is not an integrity failure',
    runs.length >= 2 && runs[2]?.failure_kind !== 'integrity',
  )
  await check(
    'last run succeeded or failed for a reason other than integrity',
    Boolean(last && (last.status === 'done' || last.failure_kind !== 'integrity')),
  )
  let cardMatches = false
  if (terminal) {
    try {
      cardMatches = await checkCard(ctx, created.id, status, last)
    } catch (error) {
      log(String(error))
    }
  }
  await check('task card warning matches last run integrity_json', cardMatches)
  await check(
    'no output_missing runs',
    runs.length > 0 && runs.every((item) => item.failure_kind !== 'output_missing'),
  )
}
