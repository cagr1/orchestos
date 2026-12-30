/** VER.3.2 en vivo — evidencia visual del juez y del dashboard. */
import { execFileSync } from 'node:child_process'
import {
  appendFileSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { basename, dirname, extname, isAbsolute, join, relative, sep } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { parse as yamlParse, stringify as yamlStringify } from 'yaml'
import { completedReply, knownTurnIds, openWork, run, waitLaunchSettled } from '../lib.mjs'

const VISUAL = 'la portada muestra la foto del café'
const EVIDENCE = 'docs/done/evidence/VER.3.2-live.log'
const GIT = ['-c', 'user.name=Gate', '-c', 'user.email=gate@example.invalid']

function runJson(source) {
  return JSON.parse(execFileSync('bun', ['-e', source], { encoding: 'utf8' }))
}

function runsFor(databasePath, projectId, taskId) {
  return runJson(`
    import { Database } from 'bun:sqlite'
    const db = new Database(${JSON.stringify(databasePath)}, { readonly: true })
    const runs = db.query('SELECT id, status, qa_verdict, qa_reason, qa_model, qa_criteria_json, checks_json, created_at FROM runs WHERE project_id = ? AND task_id = ? ORDER BY created_at').all(${JSON.stringify(projectId)}, ${JSON.stringify(taskId)})
    const steps = db.query('SELECT type, label, detail FROM run_steps WHERE project_id = ? AND task_id = ? ORDER BY seq').all(${JSON.stringify(projectId)}, ${JSON.stringify(taskId)})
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

async function settledLaunch(api, projectId, taskId, timeout, log) {
  try {
    return await waitLaunchSettled(api, projectId, taskId, null, timeout)
  } catch (error) {
    log(String(error))
    return null
  }
}

// El revisor Claude no vuelca sus herramientas en run_steps: la prueba de que abrió la captura es su transcript.
function reviewerRead(shots) {
  const roots = [join(homedir(), '.claude', 'projects')].filter((root) => existsSync(root))
  for (const root of roots)
    for (const dir of readdirSync(root))
      for (const name of readdirSync(join(root, dir)).filter((file) => file.endsWith('.jsonl'))) {
        const file = join(root, dir, name)
        const text = readFileSync(file, 'utf8')
        if (!shots.some((shot) => text.includes(shot))) continue
        for (const line of text.split('\n')) {
          let content
          try {
            content = JSON.parse(line)?.message?.content
          } catch {
            continue
          }
          if (!Array.isArray(content)) continue
          for (const item of content) {
            const path =
              item?.type === 'tool_use' && item.name === 'Read' ? item.input?.file_path : null
            const shot = typeof path === 'string' && shots.find((rel) => path.endsWith(rel))
            if (shot) return `${file}: Read ${shot}`
          }
        }
      }
}

async function checkCard({ page, step, shot, visible, runDir, projectRoot }, taskId, runId) {
  const card = page.locator(`[data-task-detail][data-task-id="${taskId}"]`)
  try {
    await openWork(page, basename(projectRoot), 'tasks')
    await page.locator(`[data-task-row][data-task-id="${taskId}"]`).click({ timeout: 15_000 })
  } catch (error) {
    await step('opened task detail', false, String(error))
    return
  }

  for (const label of ['Checked', 'Browser', 'Screenshot']) {
    await step(`task card shows ${label}`, await visible(card.getByText(label, { exact: true })))
  }
  const prefix = `/api/runs/${runId}/screenshots/`
  const thumbnails = card.locator(`img[data-screenshot-source^="${prefix}"]`)
  if (await visible(thumbnails)) await thumbnails.first().scrollIntoViewIfNeeded()
  const loaded = await page
    .waitForFunction(
      ({ id, prefix }) =>
        [...document.querySelectorAll(`[data-task-detail][data-task-id="${id}"] img`)].some(
          (img) => {
            const src = img.getAttribute('data-screenshot-source')?.split('?')[0]
            return (
              src?.startsWith(prefix) &&
              /^[^/]+\.png$/.test(src.slice(prefix.length)) &&
              img.naturalWidth > 0
            )
          },
        ),
      { id: taskId, prefix },
      { timeout: 15_000 },
    )
    .then(
      () => true,
      () => false,
    )
  await step('run screenshot thumbnail loaded', loaded, prefix)
  await shot('ver32-card')
  copyFileSync(join(runDir, 'ver32-live', 'ver32-card.png'), 'docs/done/evidence/VER.3.2-card.png')
}

export default async function ver32Live({
  page,
  api,
  step,
  shot,
  visible,
  cleanup,
  databasePath,
  runDir,
}) {
  const projectRoot = mkdtempSync(join(tmpdir(), 'orchestos-ver32-live-'))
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
    `# VER.3.2 live — ${new Date().toISOString()}\n# roles: orchestrator sonnet-5-5, executor haiku-5-5, reviewer sonnet-5-5 (all claude)\n`,
  )

  writeFileSync(join(projectRoot, 'README.md'), '# VER.3.2 live\n')
  writeFileSync(join(projectRoot, '.gitignore'), '.orchestos/\n')
  // Vista cenital de una taza de café y un cuadro azul para el caso negativo.
  writeFileSync(
    join(projectRoot, 'cafe.png'),
    Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAIAAAAlC+aJAAABeElEQVR4nO3awREBURCEYVkIw0U4jrJwkI0oJOEgByJwtVVui3k9PT1m176qOVr+701RtlhdT4dZz6q8oAOqCzqguqADqgs6oLpg6oDH7TInwJCLzOQAYHeGJAqg01UMHiBJjzNIAJ512m9TDQzAzkVGaHADgukIIxFApO82a4KRAgDrh2J7tAYUgNQ30w0GbYAAzXpX+jcGZyABknrEIACk1scNboC8vmkIAYzjF9aPDK4l+ADE8d/Px9QlkAC8/jXBJZAAyfFzANzAALz1qUvIAozqccMkAB/rQUM9wKhHDMWAZn3TIAMkHb98Cf+7gYW+B/7hU8gwIBdOBfBuAK/6BWA234WES0g6fh4w1/sBYgn4pNyRSZaQd/wMIMNg1AsA2YZIPQ9QGex6GQAxeBmja7l6BwA0IIz3S+h6HwA3jDz2AyL1bsA3Q5OBp7vqGYBhwBnGM3hjFvkrpdeQVx8CCBmRgMX/V4KTCF+x/1+oejqgejqgep5fpuNb2+M2QQAAAABJRU5ErkJggg==',
      'base64',
    ),
  )
  writeFileSync(
    join(projectRoot, 'otra.png'),
    Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAIAAAAlC+aJAAAAeklEQVR4nO3PUQkAIBTAwNfGfFYzoSH8OITBAtxm7fN1wwUNaEEDWtCAFjSgBQ1oQQNa0IAWNKAFDWhBA1rQgBY0oAUNaEEDWtCAFjSgBQ1oQQNa0IAWNKAFDWhBA1rQgBY0oAUNaEEDWtCAFjSgBQ1oQQNa0IAWPHYBqRihLZ9HDKAAAAAASUVORK5CYII=',
      'base64',
    ),
  )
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

  const before = new Set((await tasksFor(api, projectId)).map((task) => task.id))
  await composer.fill(
    'Crea y ejecuta ya, sin preguntar, UNA tarea (create_task) con output index.html. ' +
      'La página estática debe mostrar la imagen existente cafe.png con un img dentro de #hero. ' +
      'Usa acceptance_criteria como objetos tipados: ' +
      '{kind:"file", text:"index.html existe", path:"index.html"}, ' +
      '{kind:"dom", text:"#hero img visible", selector:"#hero img"}, ' +
      `{kind:"visual", text:"${VISUAL}"}.`,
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

  if (created) {
    const launch = await settledLaunch(api, projectId, created.id, 8 * 60_000, log)
    const finished = (await tasksFor(api, projectId)).find((task) => task.id === created.id)
    const { runs } = runsFor(databasePath, projectId, created.id)
    const approved = runs.find((item) => item.id === finished?.runId && item.qa_verdict === 'pass')
    const criteria = JSON.parse(approved?.qa_criteria_json ?? '[]')
    const visual = criteria.find((item) => item.text === VISUAL)
    const verifyRoot = join(realpathSync(dirname(databasePath)), 'verify')
    const shots = JSON.parse(approved?.checks_json ?? '[]').flatMap(
      (item) => item.verifyShots ?? [],
    )
    const file = visual?.evidence?.file
    const shotPath = typeof file === 'string' ? relative(verifyRoot, file) : ''
    log(`task ${created.id} status=${finished?.status}; runs=${runs.length}; run=${approved?.id}`)
    log(`qa_criteria_json: ${JSON.stringify(criteria)}`)
    log(`checks_json: ${approved?.checks_json ?? 'none'}`)
    await step(
      'task done',
      launch?.settled.outcome === 'completed' && finished?.status === 'done',
      JSON.stringify({ status: finished?.status, launch }),
    )
    await step(
      'approved visual criterion has real evidence',
      visual?.kind === 'visual' &&
        visual.source === 'judge' &&
        visual.pass === true &&
        typeof file === 'string' &&
        // El juez puede citar también el código literal (src/run/qa.ts); que abrió la captura se comprueba abajo.
        (file === 'index.html' ||
          (isAbsolute(file) &&
            extname(file) === '.png' &&
            !isAbsolute(shotPath) &&
            !shotPath.startsWith(`..${sep}`) &&
            shots.includes(shotPath))),
      JSON.stringify(visual) ?? 'no visual criterion in approved run',
    )
    await step('checks_json has verifyShots', shots.length > 0, JSON.stringify(shots))
    const read = reviewerRead(shots)
    const readEvidence = read ?? `no Read found in Claude transcripts for ${JSON.stringify(shots)}`
    log(`reviewer Read: ${readEvidence}`)
    await step('reviewer read a screenshot', Boolean(read), readEvidence)

    if (approved) {
      await checkCard({ page, step, shot, visible, runDir, projectRoot }, created.id, approved.id)
      const response = await api(`/api/runs/${approved.id}/screenshots/..%2Fx.png`, { headers })
      await step(
        'screenshot route rejects traversal',
        response.status === 404,
        String(response.status),
      )
    }
  }

  const seedId = 'seed-wrong-photo'
  writeFileSync(
    join(projectRoot, 'index.html'),
    '<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Portada</title></head>' +
      '<body><main id="hero"><img src="otra.png" alt="Cuadro azul"></main></body></html>\n',
  )
  // Sin cafe.png y con index.html fuera de los outputs: el ejecutor no puede "arreglar" la portada antes del juez.
  rmSync(join(projectRoot, 'cafe.png'), { force: true })
  run('git', ['add', '-A', '--', 'index.html', 'cafe.png'], projectRoot)
  run('git', [...GIT, 'commit', '-qm', seedId], projectRoot)
  const tasksPath = join(projectRoot, '.orchestos', 'tasks.yaml')
  const doc = yamlParse(readFileSync(tasksPath, 'utf8'))
  doc.tasks.push({
    id: seedId,
    description:
      'Crea notes.txt con la palabra ok. No edites ningún otro archivo: index.html y las ' +
      'imágenes quedan como están.',
    ...Object.fromEntries(
      Object.entries(doc.tasks.find((task) => task.id?.startsWith('chat-')) ?? {}).filter(([key]) =>
        ['engine', 'executor', 'executor_model'].includes(key),
      ),
    ),
    input: [],
    output: ['notes.txt'],
    depends_on: [],
    status: 'pending',
    retry_count: 0,
    acceptance_criteria: [
      { kind: 'visual', text: VISUAL },
      { kind: 'dom', text: '#hero img visible', selector: '#hero img' },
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
  const settled = launch.ok && (await settledLaunch(api, projectId, seedId, 6 * 60_000, log))
  const { runs } = runsFor(databasePath, projectId, seedId)
  let rejected
  for (const item of runs) {
    log(`seed run ${item.id} status=${item.status} qa_verdict=${item.qa_verdict}`)
    log(`qa_reason: ${JSON.stringify(item.qa_reason)}`)
    log(`qa_criteria_json: ${item.qa_criteria_json ?? 'none'}`)
    const criteria = JSON.parse(item.qa_criteria_json ?? '[]')
    const visual = criteria.find((criterion) => criterion.text === VISUAL)
    const checks = JSON.parse(item.checks_json ?? '[]')
    if (
      item.qa_verdict === 'fail' &&
      item.qa_model &&
      checks.some((check) => check.verifyShots?.length > 0) &&
      criteria.some((criterion) => criterion.kind === 'dom' && criterion.pass === true) &&
      visual?.kind === 'visual' &&
      visual.source === 'judge' &&
      visual.pass === false &&
      (visual.evidence || visual.reason || item.qa_reason)
    ) {
      rejected = item
    }
  }
  await step(
    'judge rejected the wrong photo after browser verification',
    Boolean(settled && rejected),
    rejected?.qa_criteria_json ?? 'no seeded run has a failed visual criterion from the judge',
  )
}
