import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { completedReply, knownTurnIds, run, writeGateRoles } from '../lib.mjs'

async function tasksFor(api, projectId) {
  const response = await api('/api/tasks', {
    headers: { 'x-orchestos-project-id': projectId },
  })
  return Array.isArray(response.data?.tasks) ? response.data.tasks : []
}

async function heldTaskFor(api, projectId, tasks, beforeIds) {
  const candidates = tasks.filter((task) => task.status === 'pending' && !beforeIds.has(task.id))
  const details = await Promise.all(
    candidates.map(async (task) => {
      const response = await api(`/api/tasks/${encodeURIComponent(task.id)}/explain`, {
        headers: { 'x-orchestos-project-id': projectId },
      })
      return { task, outputs: response.data?.outputs }
    }),
  )
  return details.find((item) => Array.isArray(item.outputs) && item.outputs.includes('README.md'))
    ?.task
}

async function waitForTaskExitPending(api, projectId, taskId) {
  const deadline = Date.now() + 60_000
  let task
  while (Date.now() <= deadline) {
    const tasks = await tasksFor(api, projectId)
    task = tasks.find((item) => item.id === taskId)
    if (task && task.status !== 'pending') return task
    if (Date.now() >= deadline) break
    await delay(2_000)
  }
  return task
}

async function waitForComposerReady(page) {
  const button = page.locator('button[aria-label="Send message"]:visible').last()
  const startedAt = Date.now()
  const deadline = startedAt + 30_000
  while (Date.now() < deadline) {
    if (await button.isEnabled().catch(() => false)) return
    await page.waitForTimeout(100)
  }
  throw new Error(`composer stayed busy ${Date.now() - startedAt} ms`)
}

function retryReasonFromTasksYaml(projectRoot, task) {
  if (!task?.id) return undefined
  const yaml = readFileSync(join(projectRoot, '.orchestos', 'tasks.yaml'), 'utf8')
  const escapedId = task.id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const block = yaml.match(
    new RegExp(`(?:^|\\n)\\s*- id:\\s*["']?${escapedId}["']?[\\s\\S]*?(?=\\n\\s*- id:|$)`, 'm'),
  )?.[0]
  const value = block?.match(/^\s+retry_reason:\s*(.+)$/m)?.[1]?.trim()
  return value?.replace(/^(['"])(.*)\1$/, '$2')
}

async function taskStatusDetail(projectRoot, task) {
  const status = task?.status ?? 'missing'
  const retryReason =
    task?.retryReason ??
    task?.retry_reason ??
    (existsSync(join(projectRoot, '.orchestos', 'tasks.yaml'))
      ? retryReasonFromTasksYaml(projectRoot, task)
      : undefined)
  return retryReason ? `status=${status}; retry_reason=${retryReason}` : `status=${status}`
}

// USO.117 — la actividad del turno va tras una fila plegada.
async function openActivity(page) {
  const closed = page.locator('[data-turn-toggle][aria-expanded="false"]')
  await closed
    .first()
    .waitFor({ timeout: 30_000 })
    .catch(() => {})
  while ((await closed.count()) > 0) await closed.first().click()
}

export default async function chatTurnDetails({
  page,
  api,
  step,
  note,
  shot,
  visible,
  hidden,
  cleanup,
}) {
  const projectRoot = mkdtempSync(join(tmpdir(), 'orchestos-ui-13-4c-'))
  writeFileSync(join(projectRoot, 'README.md'), '# UI.13.4c\n')
  writeFileSync(join(projectRoot, '.gitignore'), '.orchestos/\n')
  run('git', ['init', '-q'], projectRoot)
  run('git', ['add', 'README.md', '.gitignore'], projectRoot)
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
  const cleanBeforeReadme = execFileSync('git', ['status', '--porcelain'], {
    cwd: projectRoot,
    encoding: 'utf8',
  }).trim()
  await step(
    'temporary project clean before README task',
    cleanBeforeReadme === '',
    cleanBeforeReadme || 'clean',
  )
  const repoRoot = process.cwd()
  run('bun', ['run', join(repoRoot, 'src/cli.ts'), 'init', projectRoot], repoRoot)
  writeGateRoles(projectRoot)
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
  await step('select temporary project', await visible(projectButton), 'project visible in sidebar')
  if (await projectButton.isVisible()) await projectButton.click()
  await page.getByRole('button', { name: 'Dev', exact: true }).click()
  const launchProject = page.getByRole('button', { name: basename(projectRoot), exact: true })
  await launchProject.hover()
  await launchProject
    .locator('..')
    .getByRole('button', { name: 'Launch new agent', exact: true })
    .click()
  const dialog = page.getByRole('dialog', { name: 'Launch agent' })
  const codex = dialog.getByRole('option', { name: /Codex/ }).first()
  await step('select Codex for new chat', await visible(codex), 'visible agent selector')
  if (!(await codex.isVisible())) return
  await codex.click()
  const modelControl = page.locator('[data-composer-region] button.font-mono:not([aria-label])')
  await step(
    'model and effort controls visible',
    await visible(modelControl),
    'composer controls visible',
  )
  if (!(await modelControl.isVisible())) return
  await modelControl.click()
  const model = page.getByRole('button', { name: /gpt-6-luna/i }).first()
  await step('select gpt-6-luna', await visible(model), 'model option visible')
  if (!(await model.isVisible())) return
  await model.click()
  const effortControl = page.getByRole('button', { name: 'Reasoning effort', exact: true })
  await step('effort control visible', await visible(effortControl), 'effort control in composer')
  if (!(await effortControl.isVisible())) return
  await effortControl.click()
  const medium = page.getByRole('menuitemradio', { name: /^medium$/i }).first()
  await step('select medium effort', await visible(medium), 'effort option visible')
  if (!(await medium.isVisible())) return
  await medium.click()

  const effortMenu = page.getByRole('menu', { name: 'Effort levels' })
  await step(
    'effort menu closes',
    !(await effortMenu.isVisible()),
    'menu closed after choosing effort',
  )
  await step(
    'effort shows medium',
    /medium/i.test((await effortControl.textContent()) ?? ''),
    'control reflects the chosen effort',
  )

  const composer = page.locator('textarea:visible').last()
  const tools = page.locator('[data-thread-tools]').first()
  const sessions = await api(`/api/chat/sessions?project=${encodeURIComponent(project.id)}`)
  const session = (Array.isArray(sessions.data) ? sessions.data : [])[0]
  if (!session) throw new Error('temporary chat session was not found')
  await page.locator(`[data-session-tab="${session.id}"][aria-selected="true"]`).waitFor()
  const initialToolPrompt =
    'Usa tu herramienta de shell para correr `ls` en la raíz del proyecto; no respondas sin ejecutarlo.'
  let toolExecution = null
  let lastToolReply = ''
  let observedResponse = false
  for (let attempt = 1; attempt <= 3 && !toolExecution; attempt += 1) {
    const message =
      attempt === 1
        ? 'Ejecuta el comando ls en la raíz del proyecto y dime cuántas entradas hay.'
        : `${initialToolPrompt} (intento ${attempt})`
    await composer.fill(message)
    await waitForComposerReady(page)
    const knownIds = await knownTurnIds(api, project.id, session.id)
    await composer.press('Enter')
    const reply = await completedReply(page, api, project.id, session.id, knownIds)
    observedResponse = true
    const turnId = await reply.getAttribute('data-turn-id')
    const result = await api(`/api/chat/sessions/${encodeURIComponent(session.id)}/timeline`, {
      headers: { 'x-orchestos-project-id': project.id },
    })
    const turn = result.data?.turns?.find((item) => item.id === turnId)
    const registeredTools = (turn?.steps ?? []).filter((item) => item.type === 'tool_use')
    if (registeredTools.length) toolExecution = registeredTools
    lastToolReply = (await reply.innerText()).trim()
  }
  await step(
    'model used a tool within three attempts',
    observedResponse && Boolean(toolExecution),
    toolExecution
      ? `${toolExecution.length} backend tool step(s) observed`
      : `modelo no usó herramienta en 3 intentos; última respuesta: ${lastToolReply}`,
  )
  await openActivity(page)
  await step(
    'tool block with command success',
    Boolean(toolExecution) && (await visible(tools, 180_000)),
    toolExecution ? 'tool trace rendered' : 'sin ejecución de herramienta observada en el backend',
  )
  if (toolExecution && (await tools.isVisible())) {
    const toolSteps = page.locator('[data-tool-step]')
    if ((await toolSteps.count()) === 0) await tools.getByRole('button').first().click()
    await visible(toolSteps.first(), 10_000)
  }
  const toolStepCount = await page.locator('[data-tool-step]').count()
  await step(
    'command success row',
    Boolean(toolExecution) && toolStepCount >= 1,
    toolExecution
      ? `${toolStepCount} tool step(s) after opening the row`
      : 'sin ejecución de herramienta observada en el backend',
  )
  await step(
    'Dev session is linked to temporary project',
    session.projectId === project.id && session.mode === 'code',
    `projectId=${session.projectId ?? 'null'}, mode=${session.mode ?? 'null'}`,
  )
  const timeline = await api(`/api/chat/sessions/${encodeURIComponent(session.id)}/timeline`, {
    headers: { 'x-orchestos-project-id': project.id },
  })
  const reasoningSteps = (timeline.data?.turns ?? []).flatMap((turn) =>
    (turn.steps ?? []).filter((item) => item.type === 'reasoning' && item.detail),
  )
  if (reasoningSteps.length > 0) {
    const reasoning = page.getByText(/^Thought(?: for |$)/).first()
    await step('reasoning block exists', await visible(reasoning), 'reasoning rendered')
    const reasoningText = page.getByText(
      reasoningSteps[0].detail.replace(/^\*\*(.*?)\*\*$/s, '$1'),
      { exact: true },
    )
    if (!(await visible(reasoningText))) await reasoning.click()
    await step('reasoning text visible', await visible(reasoningText), 'reasoning expanded')
  } else {
    note('reasoning optional', 'reasoning: 0 pasos del CLI')
  }
  await shot('tool-and-reasoning')

  const directPrompt =
    'Modifica README.md para añadir al final la línea "gate UI.13.4c". La única ruta de salida es README.md.'
  const beforeDirectTaskIds = new Set((await tasksFor(api, project.id)).map((task) => task.id))
  await composer.fill(directPrompt)
  await waitForComposerReady(page)
  const directReplyIds = await knownTurnIds(api, project.id, session.id)
  await composer.press('Enter')
  await completedReply(page, api, project.id, session.id, directReplyIds)
  const directReadme = readFileSync(join(projectRoot, 'README.md'), 'utf8')
  await step(
    'Auto-edit appends direct request to README',
    directReadme.trimEnd().endsWith('gate UI.13.4c'),
    directReadme.trimEnd().split('\n').at(-1) ?? 'README is empty',
  )
  run('git', ['add', 'README.md'], projectRoot)
  run(
    'git',
    [
      '-c',
      'user.name=ui-gate',
      '-c',
      'user.email=ui-gate@example.invalid',
      'commit',
      '-qm',
      'direct README edit',
    ],
    projectRoot,
  )
  const afterDirectTaskIds = new Set((await tasksFor(api, project.id)).map((task) => task.id))
  await step(
    'direct edit creates no task',
    ![...afterDirectTaskIds].some((id) => !beforeDirectTaskIds.has(id)),
    `${afterDirectTaskIds.size} task(s); no new task IDs`,
  )

  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.getByRole('button', { name: 'Model routing', exact: true }).click()
  const manual = page
    .locator('[data-permission-mode-control]')
    .getByRole('radio', { name: 'Manual', exact: true })
  await step('Manual control visible in Settings', await visible(manual), 'control rendered')
  if (!(await manual.isVisible())) return
  const [manualSaved] = await Promise.all([
    page.waitForResponse(
      (res) => res.url().endsWith('/api/config') && res.request().method() === 'PUT',
    ),
    manual.click(),
  ])
  await step(
    'PUT /api/config accepted Manual permissions',
    manualSaved.ok(),
    `HTTP ${manualSaved.status()}`,
  )
  run('git', ['add', 'orchestos.config.yaml'], projectRoot)
  run(
    'git',
    [
      '-c',
      'user.name=ui-gate',
      '-c',
      'user.email=ui-gate@example.invalid',
      'commit',
      '-qm',
      'set Manual permissions',
    ],
    projectRoot,
  )
  await page.getByRole('button', { name: /Back to app/ }).click()
  await visible(page.locator('[data-composer-region]'), 30_000)

  const heldPrompt =
    'Crea una tarea para añadir al final de README.md la línea "gate UI.13.4d". La única ruta de salida es README.md.'
  const beforeHeldTaskIds = new Set((await tasksFor(api, project.id)).map((task) => task.id))
  await composer.fill(heldPrompt)
  await waitForComposerReady(page)
  const heldReplyIds = await knownTurnIds(api, project.id, session.id)
  await composer.press('Enter')
  const heldReply = await completedReply(page, api, project.id, session.id, heldReplyIds)
  const taskCard = page.locator('[data-task-state="held"]')
  const heldCardVisible = await visible(taskCard, 180_000)
  if (!heldCardVisible) {
    await shot('held-task-missing')
    const botResponse = await heldReply.innerText().catch(() => '(no visible bot response)')
    await step('held task card visible', false, `bot response: ${botResponse}`)
    return
  }
  await step('held task card visible', await taskCard.first().isVisible(), 'held task rendered')
  const pendingTasks = await tasksFor(api, project.id)
  const heldTask = await heldTaskFor(api, project.id, pendingTasks, beforeHeldTaskIds)
  const heldCard = heldTask ? page.locator(`[data-task-id="${heldTask.id}"]`) : null
  await step(
    'held task card carries the id (copy button, no text)',
    Boolean(
      heldCard &&
        (await visible(heldCard.getByRole('button', { name: 'Copy', exact: true }))) &&
        !(await heldCard.innerText()).includes(heldTask.id),
    ),
    heldTask?.id ?? 'no pending task',
  )
  await step(
    'no uuid text',
    Boolean(heldCard && !(await heldCard.innerText()).includes(heldTask.id)),
    'held card innerText has no task id',
  )
  await shot('held-task')

  const reject = page.getByRole('button', { name: /^Reject(?: task)?$/i }).first()
  await reject.click()
  await step('Reject removes card', await hidden(taskCard), 'card removed')
  const afterReject = await tasksFor(api, project.id)
  await step(
    'Reject removes task from API',
    !heldTask || !afterReject.some((task) => task.id === heldTask.id),
    'task absent',
  )
  await shot('after-reject')

  const beforeSecondHeldTaskIds = new Set((await tasksFor(api, project.id)).map((task) => task.id))
  await composer.fill(heldPrompt)
  await waitForComposerReady(page)
  const secondHeldReplyIds = await knownTurnIds(api, project.id, session.id)
  await composer.press('Enter')
  const secondHeldReply = await completedReply(
    page,
    api,
    project.id,
    session.id,
    secondHeldReplyIds,
  )
  const secondCardVisible = await visible(taskCard, 180_000)
  if (!secondCardVisible) {
    await shot('second-held-task-missing')
    const botResponse = await secondHeldReply.innerText().catch(() => '(no visible bot response)')
    await step('second held task card visible', false, `bot response: ${botResponse}`)
    return
  }
  await step(
    'second held task card visible',
    await taskCard.first().isVisible(),
    'held task rendered again',
  )
  const secondTasks = await tasksFor(api, project.id)
  const secondTask = await heldTaskFor(api, project.id, secondTasks, beforeSecondHeldTaskIds)
  const cleanBeforeApprove = execFileSync('git', ['status', '--porcelain'], {
    cwd: projectRoot,
    encoding: 'utf8',
  }).trim()
  await step(
    'temporary project clean before Approve',
    cleanBeforeApprove === '',
    cleanBeforeApprove || 'clean',
  )
  await page.getByRole('button', { name: /^Approve & Run$/i }).click()
  await step(
    'Approve & Run starts task',
    Boolean(
      secondTask &&
        (await visible(
          page
            .locator(`[data-task-id="${secondTask.id}"]`)
            .getByRole('button', { name: 'Copy', exact: true }),
        )),
    ),
    secondTask?.id ?? 'no pending task',
  )
  const approvedCardHidden = await hidden(taskCard)
  await step('Approve & Run removes card', approvedCardHidden, 'card removed')
  await shot('approved-task')
  const afterApprove = secondTask
    ? await waitForTaskExitPending(api, project.id, secondTask.id)
    : undefined
  await step(
    'approved task leaves pending',
    Boolean(afterApprove && afterApprove.status !== 'pending'),
    await taskStatusDetail(projectRoot, afterApprove),
  )

  await page.reload({ waitUntil: 'domcontentloaded' })
  await step('reload: approved card remains hidden', await hidden(taskCard), 'card remains hidden')
  await page.getByRole('button', { name: 'Dev', exact: true }).click()
  const reloadedProjectButton = page.getByRole('button', {
    name: basename(projectRoot),
    exact: true,
  })
  await step(
    'reload: temporary project visible',
    await visible(reloadedProjectButton),
    'project visible after reload',
  )
  if (await reloadedProjectButton.isVisible()) await reloadedProjectButton.click()
  const reloadedMessages = await api(
    `/api/chat/sessions/${encodeURIComponent(session.id)}/messages`,
    { headers: { 'x-orchestos-project-id': project.id } },
  )
  const reloadedTimeline = await api(
    `/api/chat/sessions/${encodeURIComponent(session.id)}/timeline`,
    { headers: { 'x-orchestos-project-id': project.id } },
  )
  const timelineTurns = reloadedTimeline.data?.turns ?? []
  const timelineTurnIds = new Set(timelineTurns.map((turn) => turn.id))
  const assistantWithTurn = (
    Array.isArray(reloadedMessages.data) ? reloadedMessages.data : []
  ).find(
    (message) =>
      message.role === 'assistant' && message.turnId && timelineTurnIds.has(message.turnId),
  )
  await step(
    'reload API message keeps turnId',
    Boolean(assistantWithTurn),
    assistantWithTurn?.turnId ?? 'missing turn_id',
  )
  const timelineSteps = timelineTurns.flatMap((turn) => turn.steps ?? [])
  await step(
    'reload API timeline brings turn steps',
    timelineSteps.length > 0,
    `${timelineSteps.length} pasos en ${timelineTurns.length} turnos`,
  )
  await shot('after-final-reload')

  const sidebar = page.locator('aside[data-resizable-aside="left"]')
  const sidebarText = await sidebar.innerText()
  const reloadedThread = sidebar.locator(`[data-thread-id="${session.id}"]`)
  await step(
    'reload: project session reachable from Dev list',
    await visible(reloadedThread, 30_000),
    `chat title visible; sidebar=${JSON.stringify(sidebarText)}`,
  )
  if (await reloadedThread.isVisible()) {
    await reloadedThread.click()
    await openActivity(page)
    await step(
      'reload: tool block visible in selected chat',
      await visible(page.locator('[data-thread-tools]').first()),
      'tool trace rendered after selecting chat',
    )
    await step(
      'rejected task has no card after reload',
      Boolean(heldTask) && (await page.locator(`[data-task-id="${heldTask.id}"]`).count()) === 0,
      heldTask?.id ?? 'no rejected task',
    )
    const reloadedCard = secondTask
      ? page.locator(`[data-task-id="${secondTask.id}"]`).first()
      : null
    const reloadedName = reloadedCard
      ? ((await reloadedCard
          .locator('[data-task-name]')
          .first()
          .textContent()
          .catch(() => '')) ?? '')
      : ''
    await step(
      'launched task keeps its name after reload',
      Boolean(reloadedCard) &&
        (await visible(reloadedCard)) &&
        reloadedName.trim() !== '' &&
        reloadedName.trim() !== 'Task',
      JSON.stringify(reloadedName),
    )
  }
}
