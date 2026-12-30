import { execFileSync } from 'node:child_process'
import {
  appendFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { parse, stringify } from 'yaml'
import { run, waitLaunchSettled, waitTurnSettled, writeGateRoles } from '../lib.mjs'

async function tasksFor(api, projectId) {
  const response = await api('/api/tasks', {
    headers: { 'x-orchestos-project-id': projectId },
  })
  return Array.isArray(response.data?.tasks) ? response.data.tasks : []
}

async function waitForTask(api, projectId, taskId, predicate, timeoutMs) {
  const deadline = Date.now() + timeoutMs
  let task
  while (Date.now() <= deadline) {
    task = (await tasksFor(api, projectId)).find((item) => item.id === taskId)
    if (task && predicate(task)) return task
    await delay(1_000)
  }
  return task
}

async function messagesFor(api, projectId, sessionId, taskId) {
  const response = await api(`/api/chat/sessions/${encodeURIComponent(sessionId)}/messages`, {
    headers: { 'x-orchestos-project-id': projectId },
  })
  return (Array.isArray(response.data) ? response.data : []).filter(
    (message) => message.taskId === taskId,
  )
}

export default async function chatRetryReport({
  page,
  api,
  step,
  shot,
  visible,
  cleanup,
  runDir,
  restartDashboard,
}) {
  const projectRoot = mkdtempSync(join(tmpdir(), 'orchestos-ui-erp-4-9-'))
  // A real executor sometimes repairs broken.ts itself; this one only adds the requested line.
  const fixture = mkdtempSync(join(tmpdir(), 'orchestos-retry-executor-'))
  const preload = join(fixture, 'simulated-executor.ts')
  writeFileSync(
    preload,
    `
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { codexEngine } from ${JSON.stringify(resolve('src/run/executors/codex.ts'))}
import { cliChatAdapterFor } from ${JSON.stringify(resolve('src/run/executors/chat-adapters.ts'))}
const adapter = cliChatAdapterFor('codex')!
// The real orchestrator may or may not write criteria: answer exactly the ones asked.
adapter.runRole = async (input) => {
  const asked = input.message.split('## Acceptance criteria (evaluate each)')[1]?.split('## Declared output files')[0] ?? ''
  const criteria = [...asked.matchAll(/^\\d+\\. (.+)$/gm)].map(([, text]) => ({ text, pass: true, reason: 'simulated', evidence: { file: 'nota.ts', excerpt: 'export const' } }))
  return { text: JSON.stringify({ verdict: 'pass', reason: 'simulated reviewer', criteria }), inputTokens: 0, outputTokens: 0, model: input.model, usd: 0 }
}
codexEngine.run = async (ctx) => {
  const line = ctx.task.description.includes('sucio') ? 'export const sucio = 2' : 'export const gate = 1'
  const current = readFileSync(join(ctx.effectiveRoot, 'nota.ts'), 'utf8')
  const content = current.includes(line) ? current : current + line + '\\n'
  return { files: [{ path: 'nota.ts', content }], inputTokens: 0, outputTokens: 0, usd: 0, iterations: 1, costByIteration: [], log: [], finalText: 'simulated executor completed' }
}
`,
  )
  const previousOptions = process.env.BUN_OPTIONS
  cleanup(async () => {
    if (previousOptions === undefined) delete process.env.BUN_OPTIONS
    else process.env.BUN_OPTIONS = previousOptions
    await restartDashboard()
    rmSync(fixture, { recursive: true, force: true })
  })
  process.env.BUN_OPTIONS = `${previousOptions ?? ''} --preload=${preload}`.trim()
  await restartDashboard()
  writeFileSync(join(projectRoot, 'README.md'), '# ERP.4.9\n')
  writeFileSync(join(projectRoot, '.gitignore'), '.orchestos/\nnode_modules/\n')
  writeFileSync(join(projectRoot, 'nota.ts'), 'export const nota = 1\n')
  writeFileSync(
    join(projectRoot, 'tsconfig.json'),
    JSON.stringify({ compilerOptions: { noEmit: true, strict: true }, include: ['*.ts'] }),
  )
  writeFileSync(join(projectRoot, 'broken.ts'), "const n: number = 'x'\nexport default n\n")
  mkdirSync(join(projectRoot, 'node_modules'), { recursive: true })
  writeFileSync(join(projectRoot, 'node_modules', '.keep'), '')
  run('git', ['init', '-q'], projectRoot)
  run('git', ['config', 'user.name', 'ui-gate'], projectRoot)
  run('git', ['config', 'user.email', 'ui-gate@example.invalid'], projectRoot)
  run(
    'git',
    ['add', 'README.md', '.gitignore', 'nota.ts', 'tsconfig.json', 'broken.ts'],
    projectRoot,
  )
  run(
    'git',
    [
      '-c',
      'user.name=ui-gate',
      '-c',
      'user.email=ui-gate@example.invalid',
      'commit',
      '-qm',
      'fixture',
    ],
    projectRoot,
  )
  const repoRoot = process.cwd()
  run('bun', ['run', join(repoRoot, 'src/cli.ts'), 'init', projectRoot], repoRoot)
  writeGateRoles(projectRoot)
  // Manual: the task waits for Approve & Run and the orchestrator cannot relaunch it alone.
  appendFileSync(join(projectRoot, 'orchestos.config.yaml'), 'permissionMode: manual\n')
  run('bun', ['run', join(repoRoot, 'src/cli.ts'), 'task', 'init'], projectRoot)
  run('git', ['add', '-A'], projectRoot)
  run(
    'git',
    [
      '-c',
      'user.name=ui-gate',
      '-c',
      'user.email=ui-gate@example.invalid',
      'commit',
      '-qm',
      'task scaffold',
    ],
    projectRoot,
  )

  const projectList = await api('/api/projects')
  const project = (Array.isArray(projectList.data) ? projectList.data : []).find(
    (item) => item.path === projectRoot,
  )
  if (!project) throw new Error(`temporary project was not registered: ${projectRoot}`)
  cleanup(async () => {
    await api(`/api/projects/${encodeURIComponent(project.id)}/purge`, { method: 'POST' })
    rmSync(projectRoot, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })
  })

  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.getByRole('button', { name: 'Dev', exact: true }).click()
  const projectButton = page.getByRole('button', { name: basename(projectRoot), exact: true })
  if (await visible(projectButton)) await projectButton.click()
  await page.getByRole('button', { name: 'Dev', exact: true }).click()
  const launchProject = page.getByRole('button', { name: basename(projectRoot), exact: true })
  await launchProject.hover()
  await launchProject
    .locator('..')
    .getByRole('button', { name: 'Launch new agent', exact: true })
    .click()
  const dialog = page.getByRole('dialog', { name: 'Launch agent' })
  const codex = dialog.getByRole('option', { name: /Codex/ }).first()
  await step('select Codex for new chat', await visible(codex), 'Codex option visible')
  if (!(await codex.isVisible())) return
  await codex.click()
  const modelControl = page.locator('[data-composer-region] button[data-model-control]')
  await modelControl.click()
  const model = page.getByRole('button', { name: /gpt-6-luna/i }).first()
  await step('select gpt-6-luna', await visible(model), 'model option visible')
  if (!(await model.isVisible())) return
  await model.click()
  await page.locator('[data-composer-region] [data-effort-control]').last().click()
  const medium = page.getByRole('menuitemradio', { name: /^medium$/i })
  await step('select medium effort', await visible(medium), 'effort option visible')
  if (!(await medium.isVisible())) return
  await medium.click()
  await page.keyboard.press('Escape')

  const sessions = await api(`/api/chat/sessions?project=${encodeURIComponent(project.id)}`)
  const session = (Array.isArray(sessions.data) ? sessions.data : [])[0]
  if (!session) throw new Error('temporary chat session was not found')
  await page.locator(`[data-session-tab="${session.id}"][aria-selected="true"]`).waitFor()
  async function checkAssistantParagraphs(turn, { turnId, settled }) {
    if (settled.outcome !== 'completed')
      throw new Error(`Chat turn ${turnId} ${settled.outcome}: ${settled.reason}`)
    const bubble = page.locator(`[data-turn-id="${turnId}"][data-settled="completed"]`)
    await bubble.waitFor({ state: 'visible', timeout: 30_000 })
    const text = await bubble.innerText()
    const paragraphs = text
      .split(/\n\s*\n/)
      .map((paragraph) => paragraph.trim())
      .filter((paragraph) => paragraph.length >= 40)
    const duplicates = paragraphs.filter(
      (paragraph, index) => paragraphs.indexOf(paragraph) < index,
    )
    let evidencePath
    if (duplicates.length > 0) {
      evidencePath = join(runDir, `assistant-duplicate-paragraph-turn${turn}.json`)
      const messages = await api(`/api/chat/sessions/${encodeURIComponent(session.id)}/messages`, {
        headers: { 'x-orchestos-project-id': project.id },
      })
      writeFileSync(
        evidencePath,
        JSON.stringify(
          {
            turn,
            text,
            innerHTML: await bubble.innerHTML(),
            duplicates,
            messages,
            chatTurnLines: readFileSync(join(runDir, 'dashboard.log'), 'utf8')
              .split('\n')
              .filter((line) => line.includes('[chat-turn]')),
          },
          null,
          2,
        ),
      )
    }
    await step(
      'assistant reply has no duplicated paragraph',
      duplicates.length === 0,
      `turn=${turn} paragraphs=${paragraphs.length} duplicates=${duplicates.length}${evidencePath ? ` evidence=${evidencePath}` : ''}`,
    )
  }
  const composer = page.locator('textarea:visible').last()
  const heldPrompt =
    'Crea una tarea que modifique nota.ts para añadir al final la línea "export const gate = 1". La única ruta de salida es nota.ts.'
  const beforeIds = new Set((await tasksFor(api, project.id)).map((task) => task.id))
  const firstTimeline = await api(`/api/chat/sessions/${encodeURIComponent(session.id)}/timeline`, {
    headers: { 'x-orchestos-project-id': project.id },
  })
  if (firstTimeline.status !== 200)
    throw new Error(`Chat timeline returned HTTP ${firstTimeline.status}`)
  const firstTurnIds = new Set(firstTimeline.data.turns.map((turn) => turn.id))
  await composer.fill(heldPrompt)
  await page.locator('button[aria-label="Send message"]:visible').click()
  const firstTurn = await waitTurnSettled(api, project.id, session.id, firstTurnIds, 180_000)
  await checkAssistantParagraphs(1, firstTurn)
  const taskCard = page.locator('[data-task-state="held"]').first()
  const heldCardVisible = await visible(taskCard, 180_000)
  await step('held task card visible', heldCardVisible, 'held task rendered')
  if (!heldCardVisible) return
  const task = (await tasksFor(api, project.id)).find(
    (item) => item.status === 'pending' && !beforeIds.has(item.id),
  )
  const taskId = task?.id
  await step('held task id obtained', Boolean(taskId), taskId || 'task id unavailable')
  if (!taskId) return
  const previousLaunchId = (await tasksFor(api, project.id)).find((item) => item.id === taskId)
    ?.launch?.id
  await page.getByRole('button', { name: /^Approve & Run$/i }).click()
  const stoppedLaunch = await waitLaunchSettled(
    api,
    project.id,
    taskId,
    previousLaunchId,
    5 * 60_000,
  )
  await step(
    'first launch settles paused',
    stoppedLaunch.settled.outcome === 'interrupted',
    JSON.stringify(stoppedLaunch),
  )
  const stoppedTask = (await tasksFor(api, project.id)).find((item) => item.id === taskId)
  const retryReason = stoppedTask?.retryReason ?? ''
  await step(
    'the same failing check stops the task instead of repeating it',
    stoppedTask?.status === 'paused' && /tsc --noEmit/.test(retryReason),
    `status=${stoppedTask?.status ?? 'missing'} retryReason=${retryReason}`,
  )
  const failedReport = page.locator(`[data-task-id="${taskId}"][data-task-state="paused"]`)
  const reportVisible = await visible(failedReport, 60_000)
  const foldedText = await failedReport.innerText().catch(() => '')
  if (reportVisible) await failedReport.locator('[data-task-details] > summary').click()
  const failedText = (await failedReport.innerText().catch(() => 'report not visible')).trim()
  await step(
    'failed attempt report visible without reload',
    reportVisible && /broken\.ts/.test(failedText),
    failedText,
  )
  const failedMessage = (await messagesFor(api, project.id, session.id, taskId)).at(-1)
  const plainSummary = failedReport.getByText(failedMessage?.taskReport?.summary ?? '', {
    exact: true,
  })
  const showsReason = (await plainSummary.count()) === 1
  await step('paused attempt shows its reason once', showsReason, JSON.stringify(failedMessage))
  await shot('failed-attempt-diagnosis')
  if (!showsReason) {
    writeFileSync(
      join(runDir, 'failed-attempt-message.json'),
      JSON.stringify(failedMessage, null, 2),
    )
    return
  }
  await step(
    'no uuid text outside Details',
    reportVisible && !foldedText.includes(taskId),
    foldedText,
  )

  writeFileSync(join(projectRoot, 'broken.ts'), 'const n: number = 1\nexport default n\n')
  run('git', ['add', 'broken.ts'], projectRoot)
  run(
    'git',
    [
      '-c',
      'user.name=ui-gate',
      '-c',
      'user.email=ui-gate@example.invalid',
      'commit',
      '-qm',
      'repair failing check',
    ],
    projectRoot,
  )
  const cleanStatus = execFileSync('git', ['status', '--porcelain'], {
    cwd: projectRoot,
    encoding: 'utf8',
  }).trim()
  const unexpectedChanges = cleanStatus
    .split('\n')
    .filter((line) => line && !/^\s*[?MADRCU]{1,2}\s+tasks\.yaml$/.test(line))
  await step(
    'project clean before dirty-tree scenario',
    unexpectedChanges.length === 0,
    cleanStatus || 'clean',
  )

  const latestReport = (await messagesFor(api, project.id, session.id, taskId)).at(-1)?.taskReport
  const diagnosis = latestReport?.diagnosis
  await step(
    'paused attempt offers Resume without Retry',
    (await visible(failedReport.getByRole('button', { name: 'Resume', exact: true }))) &&
      (await failedReport.getByRole('button', { name: 'Retry', exact: true }).count()) === 0,
    await failedReport.innerText(),
  )
  await step(
    'paused attempt keeps its classified check evidence in the recorded report',
    diagnosis?.kind === 'check' &&
      Boolean(diagnosis?.failedCheck?.command && diagnosis?.failedCheck?.output),
    JSON.stringify(diagnosis),
  )
  await shot('failed-task-diagnosis')
  const evidence = failedReport.getByRole('button', { name: 'View evidence', exact: true })
  await step(
    'View evidence offered for the recorded run',
    await visible(evidence),
    diagnosis?.runId ?? 'missing run',
  )
  await evidence.click()
  await step(
    'View evidence opens the selected run in Runs',
    Boolean(diagnosis?.runId) &&
      (await visible(page.getByText(diagnosis.runId, { exact: true }))) &&
      (await visible(page.getByRole('button', { name: 'Back to Runs', exact: true }))),
    diagnosis?.runId ?? 'missing run',
  )
  // La evidencia abre Work; el informe sigue en la sesión.
  await page.locator(`[data-session-tab="${session.id}"]`).click()

  const previousRetryLaunchId = (await tasksFor(api, project.id)).find((item) => item.id === taskId)
    ?.launch?.id
  await failedReport.getByRole('button', { name: 'Resume', exact: true }).click()
  const restartedTask = await waitForTask(
    api,
    project.id,
    taskId,
    (item) => ['pending', 'running', 'done'].includes(item.status),
    30_000,
  )
  await step(
    'Resume relaunches the stopped task',
    ['pending', 'running', 'done'].includes(restartedTask?.status),
    `status=${restartedTask?.status ?? 'missing'} retryCount=${restartedTask?.retryCount ?? 'missing'}`,
  )
  const retryLaunch = await waitLaunchSettled(
    api,
    project.id,
    taskId,
    previousRetryLaunchId,
    10 * 60_000,
  )
  await step(
    'Retry launch settles completed',
    retryLaunch.settled.outcome === 'completed',
    JSON.stringify(retryLaunch),
  )
  const retriedTask = await waitForTask(
    api,
    project.id,
    taskId,
    (item) => item.status === 'done',
    30_000,
  )
  await step(
    'Resume finishes the same task over the fix made in the project',
    retriedTask?.status === 'done',
    `status=${retriedTask?.status ?? 'missing'} retryCount=${retriedTask?.retryCount ?? 'missing'}`,
  )
  if (retriedTask?.status !== 'done') return
  const retriedDone = page.locator(`[data-task-id="${taskId}"][data-task-state="done"]`)
  await step(
    'Retry done report appears without reload',
    await visible(retriedDone, 90_000),
    (await retriedDone.innerText().catch(() => 'report not visible')).trim(),
  )

  // Tramo 2 — un archivo sin guardar en Git no bloquea la tarea ni acaba en un commit.
  writeFileSync(join(projectRoot, 'sucio.txt'), 'sin commitear\n')
  // Written directly: this part checks the run, not whether the model creates a second task.
  const tasksPath = join(projectRoot, '.orchestos', 'tasks.yaml')
  const taskFile = parse(readFileSync(tasksPath, 'utf8'))
  const dirtyTask = {
    ...taskFile.tasks.find((item) => item.id === taskId),
    id: 'dirty-tree',
    title: 'Dirty tree',
    description: 'Añade al final de nota.ts la línea export const sucio = 2',
    status: 'pending',
    retry_count: 0,
  }
  for (const field of ['resume', 'run_id', 'qa_verdict', 'repetition', 'retry_reason'])
    delete dirtyTask[field]
  taskFile.tasks.push(dirtyTask)
  writeFileSync(tasksPath, stringify(taskFile))
  const launchedDirty = await api('/api/tasks/dirty-tree/run', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-orchestos-project-id': project.id },
    body: JSON.stringify({ sessionId: session.id }),
  })
  await step('second task launched', launchedDirty.ok, JSON.stringify(launchedDirty))
  const dirtyLaunch = await waitLaunchSettled(api, project.id, dirtyTask.id, null, 2 * 60_000)
  await step(
    'uncommitted file does not block the task',
    dirtyLaunch.settled.outcome === 'completed',
    JSON.stringify(dirtyLaunch),
  )
  const porcelain = execFileSync('git', ['status', '--porcelain'], {
    cwd: projectRoot,
    encoding: 'utf8',
  })
  await step(
    'the uncommitted file is kept as it was',
    porcelain.split('\n').includes('?? sucio.txt') &&
      readFileSync(join(projectRoot, 'sucio.txt'), 'utf8') === 'sin commitear\n',
    porcelain.trim() || 'clean',
  )
}
