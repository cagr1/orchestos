import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { parse as yamlParse, stringify as yamlStringify } from 'yaml'
import { completedReply, knownTurnIds, run, writeGateRoles } from '../lib.mjs'

function runJson(source) {
  return JSON.parse(execFileSync('bun', ['-e', source], { encoding: 'utf8' }))
}

export default async function chatRoles({ page, api, step, shot, visible, cleanup, databasePath }) {
  const projectRoot = mkdtempSync(join(tmpdir(), 'orchestos-ui-mr-1-d1-'))
  writeFileSync(join(projectRoot, 'README.md'), '# Chat roles\n')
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
  const repoRoot = process.cwd()
  run('bun', ['run', join(repoRoot, 'src/cli.ts'), 'init', projectRoot], repoRoot)
  writeFileSync(
    join(projectRoot, 'tasks.yaml'),
    yamlStringify({ version: 1, project: basename(projectRoot), tasks: [] }),
  )
  writeGateRoles(projectRoot)
  const configPath = join(projectRoot, 'orchestos.config.yaml')
  const config = yamlParse(readFileSync(configPath, 'utf8'))
  delete config.roles.auxiliary
  writeFileSync(configPath, yamlStringify(config))

  const projects = await api('/api/projects')
  const project = (projects.data ?? []).find((item) => item.path === projectRoot)
  if (!project) throw new Error(`temporary project was not registered: ${projectRoot}`)
  cleanup(async () => {
    await api(`/api/projects/${encodeURIComponent(project.id)}/purge`, { method: 'POST' })
    rmSync(projectRoot, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })
  })

  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.getByRole('button', { name: 'Dev', exact: true }).click()
  const projectButton = page.getByRole('button', { name: basename(projectRoot), exact: true })
  await step(
    'temporary project visible',
    await visible(projectButton),
    await projectButton.innerText().catch(() => 'Temporary project button not found'),
  )
  await shot('temporary-project-visible')
  if (await projectButton.isVisible()) await projectButton.click()
  await page.getByRole('button', { name: 'Dev', exact: true }).click()
  const launchProject = page.getByRole('button', { name: basename(projectRoot), exact: true })
  await launchProject.hover()
  await launchProject
    .locator('..')
    .getByRole('button', { name: 'Launch new agent', exact: true })
    .click()
  const dialog = page.getByRole('dialog', { name: 'Launch agent' })
  const codexOption = dialog.getByRole('option', { name: /Codex/ }).first()
  await step(
    'Codex available for Dev session',
    await visible(codexOption),
    `Codex option visible: ${await codexOption.innerText()}`,
  )

  await shot('dev-agent-selected')
  const created = page.waitForResponse(
    (res) =>
      res.request().method() === 'POST' && new URL(res.url()).pathname === '/api/chat/sessions',
  )
  await codexOption.click()
  const session = await (await created).json()
  // No wait for the agent tab: text typed in the "new" tab while the agent launches must
  // reach the launched session (USO.12 moves the draft).

  const composer = page.locator('textarea:visible').last()
  // Correlate each persisted reply with the turn that settled.
  let lastTurnMs = null
  let lastTurn = null
  let lastReply = null
  const sendTurn = async (text) => {
    const startedAt = Date.now()
    const knownIds = await knownTurnIds(api, project.id, session.id)
    await composer.fill(text)
    const deadline = Date.now() + 180_000
    const response = page
      .waitForResponse(
        (r) => r.request().method() === 'POST' && new URL(r.url()).pathname === '/api/chat',
        { timeout: 180_000 },
      )
      .catch(() => null)
    while (Date.now() < deadline) {
      const request = page
        .waitForRequest((r) => r.method() === 'POST' && new URL(r.url()).pathname === '/api/chat', {
          timeout: 5_000,
        })
        .then(() => true)
        .catch(() => false)
      await composer.press('Enter')
      if (!(await request)) continue
      const postResponse = await response
      if (postResponse) {
        const body = await postResponse.json().catch(() => null)
        lastTurn = {
          status: postResponse.status(),
          text: body?.text ?? null,
          autoTask: body?.autoTask ?? null,
          autoTaskSkipped: body?.autoTaskSkipped,
        }
        const reply = await completedReply(page, api, project.id, session.id, knownIds)
        lastReply = reply
        try {
          await reply.waitFor({ state: 'visible', timeout: 180_000 })
          if ((await reply.innerText()).trim()) {
            lastTurnMs = Date.now() - startedAt
            return true
          }
        } catch {
          return false
        }
      }
      return false
    }
    return false
  }
  await page
    .getByRole('button', { name: /GPT-6-Luna/i })
    .first()
    .waitFor({ state: 'visible' })
  await page
    .locator('[data-effort-control]')
    .filter({ hasText: /^\s*medium\s*$/ })
    .last()
    .waitFor({ state: 'visible' })
  await sendTurn('How many lines are in the README?')
  await step(
    'question turn receives a response',
    Boolean(lastReply) && (await visible(lastReply, 180_000)),
    lastReply ? await lastReply.innerText().catch(() => 'No response text') : 'No response text',
  )
  await step(
    'first normal turn latency (ms)',
    Number.isFinite(lastTurnMs),
    `${lastTurnMs} ms from send to visible reply`,
  )
  await shot('orchestrator-question-response')
  const firstTurn = runJson(`
    import { Database } from 'bun:sqlite'
    const db = new Database(${JSON.stringify(databasePath)}, { readonly: true })
    const row = db.query("SELECT provider, model FROM runs WHERE project_id = ? AND task_class = 'chat' ORDER BY created_at DESC LIMIT 1").get(${JSON.stringify(project.id)})
    console.log(JSON.stringify(row ?? null))
    db.close()
  `)
  await step(
    'Orchestrator provider and model are recorded',
    firstTurn?.provider === 'codex' && firstTurn?.model === 'gpt-6-luna',
    JSON.stringify(firstTurn),
  )
  await shot('orchestrator-turn-recorded')

  const request = 'Modify README.md to add the line "Orchestrator marker gate".'
  // UI.16: ventana baja para que el turno desborde; "abajo" sin scroll no probaría nada.
  const viewport = page.viewportSize()
  await page.setViewportSize({ width: viewport?.width ?? 1440, height: 560 })
  const secondTurnDone = await sendTurn(request)
  const heldTaskLabel = page.locator('[data-task-state="held"]').last()
  const dbTasks = runJson(`
    import { Database } from 'bun:sqlite'
    const db = new Database(${JSON.stringify(databasePath)}, { readonly: true })
    const columns = db.query("PRAGMA table_info(tasks)").all().map((column) => column.name)
    const heldColumn = columns.includes('held') ? ', held' : ''
    const rows = columns.includes('project_id')
      ? db.query('SELECT id, status' + heldColumn + ' FROM tasks WHERE project_id = ?').all(${JSON.stringify(project.id)})
      : []
    console.log(JSON.stringify(rows))
    db.close()
  `)
  const apiText = lastTurn?.text ?? null
  const markerDetail = {
    secondTurnDone,
    httpStatus: lastTurn?.status ?? null,
    apiText: apiText?.slice(-400) ?? null,
    autoTask: lastTurn?.autoTask ?? null,
    autoTaskSkipped: lastTurn?.autoTaskSkipped,
    dbTasks,
    label: await heldTaskLabel.innerText().catch(() => 'missing'),
  }
  await step(
    'Orchestrator create_task call creates a held task without Auxiliary',
    secondTurnDone && (await visible(heldTaskLabel, 180_000)),
    JSON.stringify(markerDetail),
  )
  if (!secondTurnDone || !(await heldTaskLabel.isVisible().catch(() => false)))
    await shot('create-task-failure')
  const heldTaskAction = page.getByRole('button', { name: 'Approve & Run' }).last()
  await page.waitForTimeout(500)
  const heldTaskAtBottom = await heldTaskAction.evaluate((element) => {
    let container = element.parentElement
    while (container && container !== document.body) {
      const style = getComputedStyle(container)
      if (/(auto|scroll)/.test(style.overflowY)) {
        const box = container.getBoundingClientRect()
        const taskBox = element.getBoundingClientRect()
        return {
          overflows: container.scrollHeight > container.clientHeight + 50,
          atBottom: container.scrollHeight - container.scrollTop - container.clientHeight <= 2,
          contained:
            taskBox.top >= box.top &&
            taskBox.bottom <= box.bottom &&
            taskBox.left >= box.left &&
            taskBox.right <= box.right,
        }
      }
      container = container.parentElement
    }
    return { overflows: false, atBottom: false, contained: false }
  })
  await step(
    'held task card visible at the bottom',
    heldTaskAtBottom.overflows && heldTaskAtBottom.atBottom && heldTaskAtBottom.contained,
    JSON.stringify(heldTaskAtBottom),
  )
  await shot('task-held-without-auxiliary')
  // UI.16: contenido que crece DESPUÉS del render (en MR.1.d1 la tarjeta llegaba en un segundo render).
  const afterGrowth = await heldTaskAction.evaluate(async (element) => {
    let container = element.parentElement
    while (container && !/(auto|scroll)/.test(getComputedStyle(container).overflowY))
      container = container.parentElement
    const content = container?.firstElementChild
    if (!container || !content) return { atBottom: false, grew: false }
    const before = container.scrollHeight
    const distanceBefore = container.scrollHeight - container.scrollTop - container.clientHeight
    const filler = document.createElement('div')
    filler.style.height = '600px'
    content.appendChild(filler)
    await new Promise((resolve) => setTimeout(resolve, 400))
    // UI.8.6.1 — evidencia si falla
    const result = {
      grew: container.scrollHeight > before + 500,
      atBottom: container.scrollHeight - container.scrollTop - container.clientHeight <= 2,
      distanceBefore,
      distanceAfter: container.scrollHeight - container.scrollTop - container.clientHeight,
      scrollTop: container.scrollTop,
      scrollHeight: container.scrollHeight,
      clientHeight: container.clientHeight,
      contentChildren: content.childElementCount,
    }
    filler.remove()
    return result
  })
  await step(
    'chat follows content that grows after render',
    afterGrowth.grew && afterGrowth.atBottom,
    JSON.stringify(afterGrowth),
  )
  // CI.18: a shorter intermediate render clamps scrollTop before the held
  // card grows again. Deliver its scroll event before ResizeObserver to cover
  // this ordering deterministically, independently of browser frame scheduling.
  const afterReplacement = await heldTaskAction.evaluate(async (element) => {
    let container = element.parentElement
    while (container && !/(auto|scroll)/.test(getComputedStyle(container).overflowY))
      container = container.parentElement
    const content = container?.firstElementChild
    if (!container || !content) return { clamped: false, atBottom: false }
    const filler = document.createElement('div')
    filler.style.height = '1200px'
    content.appendChild(filler)
    await new Promise((resolve) => setTimeout(resolve, 100))
    const topBefore = container.scrollTop
    filler.style.height = '0px'
    const clampedTop = container.scrollTop // force the intermediate layout
    filler.style.height = '1400px'
    container.dispatchEvent(new Event('scroll'))
    await new Promise((resolve) => setTimeout(resolve, 400))
    const result = {
      clamped: clampedTop < topBefore - 500,
      atBottom: container.scrollHeight - container.scrollTop - container.clientHeight <= 2,
      topBefore,
      clampedTop,
      distanceAfter: container.scrollHeight - container.scrollTop - container.clientHeight,
    }
    filler.remove()
    return result
  })
  await step(
    'chat follows growth after an intermediate render clamps scrollTop',
    afterReplacement.clamped && afterReplacement.atBottom,
    JSON.stringify(afterReplacement),
  )
  // Real wheel input must still leave the reader in place when more content arrives.
  const readingBox = await heldTaskAction.evaluate(async (element) => {
    let container = element.parentElement
    while (container && !/(auto|scroll)/.test(getComputedStyle(container).overflowY))
      container = container.parentElement
    const content = container?.firstElementChild
    if (!container || !content) throw new Error('Missing chat scroll container')
    const filler = document.createElement('div')
    filler.dataset.ci18Reading = ''
    filler.style.height = '1200px'
    content.appendChild(filler)
    await new Promise((resolve) => setTimeout(resolve, 100))
    const box = container.getBoundingClientRect()
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  })
  await page.mouse.move(readingBox.x, readingBox.y)
  await page.mouse.wheel(0, -600)
  await page.waitForTimeout(300)
  const whileReading = await heldTaskAction.evaluate(async (element) => {
    let container = element.parentElement
    while (container && !/(auto|scroll)/.test(getComputedStyle(container).overflowY))
      container = container.parentElement
    const content = container?.firstElementChild
    if (!container || !content) return { detached: false, stayed: false }
    const topBefore = container.scrollTop
    const distanceBefore = container.scrollHeight - topBefore - container.clientHeight
    const filler = document.createElement('div')
    filler.style.height = '600px'
    content.appendChild(filler)
    await new Promise((resolve) => setTimeout(resolve, 400))
    const result = {
      detached: distanceBefore > 80,
      stayed: Math.abs(container.scrollTop - topBefore) <= 2,
      distanceBefore,
      topBefore,
      topAfter: container.scrollTop,
    }
    filler.remove()
    content.querySelector('[data-ci18-reading]')?.remove()
    return result
  })
  await step(
    'chat preserves the position of a reader who scrolled up',
    whileReading.detached && whileReading.stayed,
    JSON.stringify(whileReading),
  )
  if (viewport) await page.setViewportSize(viewport)

  const tasksAfterAuxiliary = await api('/api/tasks', {
    headers: { 'x-orchestos-project-id': project.id },
  })
  const task = (tasksAfterAuxiliary.data?.tasks ?? []).find((row) => row.status === 'pending')
  const yaml = yamlParse(readFileSync(join(projectRoot, 'tasks.yaml'), 'utf8'))
  const taskYaml = yaml.tasks?.find((row) => row.id === task?.id)
  await step(
    'task delegates execution without fixed model or engine',
    Boolean(taskYaml) && !('executor_model' in taskYaml) && !('engine' in taskYaml),
    JSON.stringify(taskYaml ?? null),
  )
  await shot('task-yaml-delegates-to-role')

  await page.getByRole('button', { name: 'Dev', exact: true }).click()
  await projectButton.click()
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.getByRole('button', { name: 'Executor', exact: true }).click()
  await step(
    'Executor settings no longer contain Default agent chips',
    (await page.getByRole('heading', { name: 'Default agent', exact: true }).count()) === 0 &&
      (await page.getByRole('button', { name: /^Default agent:/ }).count()) === 0,
    `Default agent headings: ${await page.getByRole('heading', { name: 'Default agent', exact: true }).count()}; chips: ${await page.getByRole('button', { name: /^Default agent:/ }).count()}`,
  )
  await shot('executor-settings-without-default-agent')
}
