import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { stringify as yamlStringify } from 'yaml'
import { openWork, run, waitLaunchSettled } from '../lib.mjs'

export default async function modelRouting({ page, api, step, shot, cleanup, restartDashboard }) {
  const waitForExpanded = async (button, expanded) => {
    const expected = String(expanded)
    const deadline = Date.now() + 5000
    while (Date.now() < deadline) {
      if ((await button.getAttribute('aria-expanded')) === expected) return
      await delay(50)
    }
    throw new Error(`Model routing menu did not reach aria-expanded="${expected}"`)
  }

  const fixture = mkdtempSync(join(tmpdir(), 'orchestos-ui-model-catalog-'))
  const binary = join(fixture, 'opencode')
  const models = Array.from({ length: 40 }, (_, index) => ({
    providerID: 'gate',
    id: `fixture-${String(index).padStart(2, '0')}`,
    variants: index === 0 ? [{ id: 'low' }, { id: 'high' }] : [],
  }))
  writeFileSync(
    binary,
    `#!/bin/sh
case "$1" in
--version) echo "1.0.0";;
api) echo '${JSON.stringify({ data: models })}';;
esac
`,
    { mode: 0o755 },
  )
  const preload = join(fixture, 'probe.ts')
  writeFileSync(
    preload,
    `
import { systemCliDiscoveryProbe } from ${JSON.stringify(resolve('src/run/executors/cli-discovery.ts'))}
import { systemCliHealthProbe } from ${JSON.stringify(resolve('src/run/executors/cli-health.ts'))}
for (const probe of [systemCliDiscoveryProbe, systemCliHealthProbe]) {
  const original = probe.which
  probe.which = (name, path) => name === 'opencode' ? ${JSON.stringify(binary)} : original(name, path)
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

  const projectRoot = mkdtempSync(join(tmpdir(), 'orchestos-ui-mr-1-c-'))
  writeFileSync(join(projectRoot, 'README.md'), '# Model routing gate\n')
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
  run('bun', ['run', join(repoRoot, 'src/cli.ts'), 'task', 'init'], projectRoot)
  writeFileSync(
    join(projectRoot, '.orchestos', 'tasks.yaml'),
    yamlStringify({
      version: 1,
      project: 'model-routing-gate',
      tasks: [
        {
          id: 'gate-no-roles',
          description: 'Create the file ok.txt containing exactly one line: OK',
          output: ['ok.txt'],
          acceptance_criteria: ['ok.txt contains the line: OK'],
          status: 'pending',
        },
        {
          id: 'gate-model-routing',
          description: 'Append the line "Model routing passed." to README.md',
          input: ['README.md'],
          output: ['README.md'],
          acceptance_criteria: ['README.md contains the line: Model routing passed.'],
          status: 'pending',
        },
      ],
    }),
  )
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
      'task fixture',
    ],
    projectRoot,
  )
  const projects = await api('/api/projects')
  const project = (projects.data ?? []).find((item) => item.path === projectRoot)
  if (!project) throw new Error(`temporary project was not registered: ${projectRoot}`)
  cleanup(async () => {
    await api(`/api/projects/${encodeURIComponent(project.id)}/purge`, { method: 'POST' })
    rmSync(projectRoot, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })
  })

  const projectHeaders = { 'x-orchestos-project-id': project.id }
  const saveConfigAndWait = async () => {
    await page
      .locator('input:focus, textarea:focus')
      .evaluateAll((inputs) => inputs.forEach((input) => input.blur()))
    await delay(150)
    await page.locator('[data-settings-saving]').waitFor({ state: 'hidden' })
  }
  const reopenModelRouting = async () => {
    await page.reload({ waitUntil: 'domcontentloaded' })
    await page.getByRole('button', { name: 'Dev', exact: true }).click()
    await projectButton.click()
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    await page.getByRole('button', { name: 'Model routing', exact: true }).click()
    await page.getByText('Loading live settings…', { exact: true }).waitFor({ state: 'hidden' })
  }

  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.getByRole('button', { name: 'Dev', exact: true }).click()
  const projectButton = page.getByRole('button', { name: basename(projectRoot), exact: true })
  await projectButton.waitFor({ state: 'visible' })
  await projectButton.click()
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.getByRole('button', { name: 'Model routing', exact: true }).click()
  await page.getByRole('button', { name: 'Customize', exact: true }).click()
  const cards = page.locator('[data-role-card]')
  await step('5 role cards are shown', (await cards.count()) === 5)
  await step(
    'all role cards start unassigned',
    (await page.getByText('Unassigned', { exact: true }).count()) === 5,
  )
  await shot('roles-unassigned')
  await step(
    'legacy QA judge and model are absent',
    (await page.getByText('QA judge', { exact: true }).count()) === 0 &&
      (await page.getByText('Claude 3.7 Sonnet', { exact: true }).count()) === 0,
  )

  // Los roles son opcionales (USO.78): sin asignar, la tarea corre con el agente del chat.
  await openWork(page, basename(projectRoot), 'tasks')
  const startedRun = page.waitForResponse(
    (response) =>
      response.url().includes('/api/tasks/gate-no-roles/run') &&
      response.request().method() === 'POST',
  )
  await page.getByRole('button', { name: 'Run next task', exact: true }).click()
  const started = await startedRun
  await step('a task runs without assigned roles', started.ok(), `HTTP ${started.status()}`)
  const settled = await waitLaunchSettled(api, project.id, 'gate-no-roles', null, 180_000)
  await step(
    'the task without roles finishes',
    settled?.settled?.outcome === 'completed',
    JSON.stringify(settled),
  )
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.getByRole('button', { name: 'Model routing', exact: true }).click()
  await page.getByRole('button', { name: 'Customize', exact: true }).click()

  const catalog = (await api('/api/models/catalog')).data.agents
  const codex = catalog.find((agent) => agent.id === 'codex')
  if (!codex?.installed || !codex.models.some((model) => model.id === 'gpt-6-luna'))
    throw new Error('Codex gpt-6-luna is not available in the model catalog')
  const suggestedId = (await api('/api/chat/default-agent')).data.agent
  const suggested = catalog.find((agent) => agent.id === suggestedId)
  if (!suggested || suggested.id === 'api' || !suggested.installed)
    throw new Error('The default chat agent must suggest an installed CLI')
  const suggestedName = suggested.id === 'claude' ? 'Claude' : (suggested.label ?? suggested.id)
  const suggestedRoles = ['orchestrator', 'executor', 'reviewer', 'auxiliary'].filter(
    (role) =>
      (role !== 'orchestrator' || suggested.id !== 'opencode') &&
      (role === 'executor' || !suggested.generic) &&
      (role !== 'executor' || suggested.taskEngine !== false) &&
      (suggested.generic || suggested.models.length),
  )
  const suggestionButton = page.getByRole('button', {
    name: new RegExp(`^Assign ${suggestedName} to \\d+ empty roles?$`),
  })
  let suggestionVisible = true
  let suggestionDetail = ''
  try {
    await suggestionButton.waitFor({ state: 'visible', timeout: 10_000 })
  } catch {
    suggestionVisible = false
    suggestionDetail = JSON.stringify({
      visibleRoleButtons: await cards.locator('button:visible').allInnerTexts(),
    })
  }
  await step('installed CLI is proposed for unassigned roles', suggestionVisible, suggestionDetail)
  await shot('roles-suggestion')
  await suggestionButton.click()
  await saveConfigAndWait()
  await reopenModelRouting()
  const suggestedConfig = (await api('/api/config', { headers: projectHeaders })).data
  const suggestedModel =
    suggested.models.find((model) => model.default)?.id ??
    suggested.models[0]?.id ??
    (suggested.generic ? 'default' : '')
  await step(
    'click and existing save persist only eligible suggested roles',
    suggestedRoles.length > 0 &&
      suggestedRoles.every(
        (role) =>
          suggestedConfig.roleAssignments[role]?.agent === suggested.id &&
          suggestedConfig.roleAssignments[role]?.model === suggestedModel,
      ) &&
      ['orchestrator', 'executor', 'reviewer', 'auxiliary']
        .filter((role) => !suggestedRoles.includes(role))
        .every((role) => !suggestedConfig.roleAssignments[role]),
    JSON.stringify({ suggestedId, suggestedRoles, assignments: suggestedConfig.roleAssignments }),
  )
  await step(
    'suggestion disappears when no eligible unassigned role remains',
    (await suggestionButton.count()) === 0,
  )
  await shot('suggested-roles-saved')

  const roles = [
    'Orchestrator',
    'Executor · Mechanical',
    'Executor · Judgment',
    'Reviewer',
    'Auxiliary',
  ]
  const opencode = catalog.find((agent) => agent.id === 'opencode')
  if (!opencode?.installed) throw new Error('OpenCode catalog fixture was not installed')
  {
    const variantModel = opencode.models.find((model) => model.efforts?.length)
    const plainModel = opencode.models.find((model) => !model.efforts?.length)
    if (!variantModel || !plainModel)
      throw new Error('OpenCode catalog must include models both with and without variants')
    const orchestratorCard = cards.first()
    const orchestratorAgent = orchestratorCard.getByLabel('Orchestrator agent')
    await orchestratorAgent.click()
    await waitForExpanded(orchestratorAgent, true)
    await orchestratorCard.getByRole('button', { name: 'Unassigned', exact: true }).waitFor({
      state: 'visible',
      timeout: 15000,
    })
    await orchestratorCard.getByRole('button', { name: 'codex', exact: true }).waitFor({
      state: 'visible',
      timeout: 15000,
    })
    const orchestratorOpenCodeCount = await orchestratorCard
      .getByRole('button', { name: 'opencode', exact: true })
      .count()
    const orchestratorCodexCount = await orchestratorCard
      .getByRole('button', { name: 'codex', exact: true })
      .count()
    await step(
      'orchestrator does not offer OpenCode',
      orchestratorOpenCodeCount === 0 && orchestratorCodexCount >= 1,
      JSON.stringify({ orchestratorOpenCodeCount, orchestratorCodexCount }),
    )
    await orchestratorAgent.click()
    await waitForExpanded(orchestratorAgent, false)
    for (const [index, role] of [
      [1, 'Executor · Mechanical'],
      [3, 'Reviewer'],
      [4, 'Auxiliary'],
    ]) {
      const card = cards.nth(index)
      const agentButton = card.getByLabel(`${role} agent`)
      await agentButton.click()
      await waitForExpanded(agentButton, true)
      await card.getByRole('button', { name: 'Unassigned', exact: true }).waitFor({
        state: 'visible',
        timeout: 15000,
      })
      const openCodeButton = card.getByRole('button', { name: 'opencode', exact: true })
      await openCodeButton.waitFor({ state: 'visible', timeout: 15000 })
      await step(`${role.toLowerCase()} still offers OpenCode`, await openCodeButton.isVisible())
      await agentButton.click()
      await waitForExpanded(agentButton, false)
    }
    const reviewerCard = cards.nth(3)
    await reviewerCard.getByLabel('Reviewer agent').click()
    await page.getByRole('button', { name: 'opencode', exact: true }).last().click()
    await reviewerCard.getByLabel('Reviewer model', { exact: true }).click()
    const search = reviewerCard.getByPlaceholder('Filter models...')
    const menu = search.locator('xpath=..')
    const initialModelCount = await menu.getByRole('button').count()
    const menuBox = await menu.boundingBox()
    const viewportHeight = page.viewportSize().height
    const menuScrolls = await menu.evaluate(
      (element) => element.scrollHeight > element.clientHeight,
    )
    await step(
      'OpenCode reviewer model menu stays under 60 percent of viewport and scrolls internally',
      Boolean(menuBox && menuBox.height < viewportHeight * 0.6 && menuScrolls),
      JSON.stringify({ height: menuBox?.height, viewportHeight, scrolls: menuScrolls }),
    )
    await search.fill('no-model-can-match')
    const emptyState = reviewerCard.getByText('No models match')
    await emptyState.waitFor({ state: 'visible' })
    await step('model search shows the empty state', await emptyState.isVisible())
    await search.fill(variantModel.id)
    const matchingModelCount = await menu.getByRole('button').count()
    const matchingModelVisible = await menu
      .getByRole('button')
      .filter({ hasText: variantModel.name })
      .count()
    await step(
      'model search reduces results and keeps the requested model',
      matchingModelCount < initialModelCount && matchingModelVisible === 1,
      JSON.stringify({
        initialModelCount,
        matchingModelCount,
        model: variantModel.id,
        matchingModelVisible,
      }),
    )
    await search.press('ArrowDown')
    await search.press('Enter')
    const reviewerEffort = reviewerCard.getByLabel('Reviewer effort')
    await reviewerEffort.waitFor({ state: 'visible' })
    await step(
      'keyboard selection opens effort for a variant model',
      await reviewerEffort.isVisible(),
      JSON.stringify({ model: variantModel.id, efforts: variantModel.efforts }),
    )
    await reviewerEffort.click()
    await Promise.all(
      variantModel.efforts.map((effort) =>
        page.getByRole('button', { name: effort, exact: true }).last().waitFor({
          state: 'visible',
        }),
      ),
    )
    await step(
      'effort menu contains only this model variants',
      (
        await Promise.all(
          variantModel.efforts.map((effort) =>
            page.getByRole('button', { name: effort, exact: true }).last().isVisible(),
          ),
        )
      ).every(Boolean),
      JSON.stringify(variantModel.efforts),
    )
    await page.keyboard.press('Escape')
    await reviewerCard.getByRole('button').filter({ hasText: variantModel.name }).first().click()
    await search.fill(plainModel.id)
    await search.press('ArrowDown')
    await search.press('Enter')
    await step(
      'model without variants hides effort control',
      (await reviewerCard.getByLabel('Reviewer effort').count()) === 0,
      JSON.stringify({ model: plainModel.id, efforts: plainModel.efforts }),
    )
    await reviewerCard.getByLabel('Reviewer agent').click()
    await page.getByRole('button', { name: 'codex', exact: true }).last().click()
  }
  for (const [index, role] of roles.entries()) {
    const card = cards.nth(index)
    await card.getByLabel(`${role} agent`).click()
    await page.getByRole('button', { name: 'codex', exact: true }).last().click()
    await card.getByLabel(`${role} model`, { exact: true }).click()
    await card.getByPlaceholder('Filter models...').fill('gpt-6-luna')
    await card
      .getByPlaceholder('Filter models...')
      .locator('xpath=..')
      .getByRole('button')
      .filter({ hasText: /gpt-6-luna/i })
      .click()
    await card.getByLabel(`${role} effort`).click()
    await page.getByRole('button', { name: 'medium', exact: true }).last().click()
  }
  await saveConfigAndWait()
  await reopenModelRouting()
  const config = (await api('/api/config', { headers: projectHeaders })).data
  const roleAssignmentsPersisted = ['orchestrator', 'executor', 'reviewer', 'auxiliary'].every(
    (role) =>
      config.roleAssignments[role]?.agent === 'codex' &&
      config.roleAssignments[role]?.model === 'gpt-6-luna' &&
      config.roleAssignments[role]?.effort === 'medium',
  )
  const reviewerWarning = page.getByText(
    'Same agent and model as Executor: errors may correlate.',
    { exact: true },
  )
  await reviewerWarning.waitFor({ state: 'visible' })
  await step(
    'role assignments persist and reviewer warning appears',
    roleAssignmentsPersisted &&
      config.roleWarnings.includes('reviewer-same-as-executor') &&
      (await cards.count()) === 5 &&
      (
        await Promise.all(
          roles.map(async (role, index) => {
            const card = cards.nth(index)
            return (
              (await card.getByLabel(`${role} agent`).innerText()) === 'Codex' &&
              (await card.getByLabel(`${role} model`, { exact: true }).innerText()) ===
                'GPT-6-Luna' &&
              (await card.getByLabel(`${role} effort`).innerText()) === 'medium'
            )
          }),
        )
      ).every(Boolean) &&
      (await reviewerWarning.count()) > 0,
    JSON.stringify({
      roleAssignments: config.roleAssignments,
      roleWarnings: config.roleWarnings,
      ui: await cards.allInnerTexts(),
    }),
  )
  await shot('roles-assigned')

  await page.getByRole('button', { name: /Task rules/ }).click()
  await page.getByRole('button', { name: 'Add rule' }).click()
  await step(
    'new rule stays a local draft',
    (await page.locator('[data-routing-rule][data-draft]').count()) === 1 &&
      (await api('/api/config', { headers: projectHeaders })).data.taskAgentRules.length === 0,
  )

  await page.getByLabel('rule agent').click()
  await page.getByRole('button', { name: 'Codex', exact: true }).last().click()
  const ruleModelButton = page.getByLabel('rule model')
  await ruleModelButton.click()
  const ruleModelChoices = ruleModelButton.locator('xpath=..').getByRole('button')
  let ruleModelText = ''
  let ruleModelChoiceIndex = -1
  for (let index = 1; index < (await ruleModelChoices.count()); index += 1) {
    const text = (await ruleModelChoices.nth(index).innerText()).trim()
    if (text !== 'Executor model' && text !== 'Model required') {
      ruleModelText = text
      ruleModelChoiceIndex = index
      break
    }
  }
  if (ruleModelChoiceIndex < 0) throw new Error('No task rule model option was available')
  await ruleModelChoices.nth(ruleModelChoiceIndex).click()
  await page.getByLabel('output globs').fill('docs/**')
  await page.getByLabel('output globs').press('Enter')
  await saveConfigAndWait()
  await reopenModelRouting()
  await page.getByRole('button', { name: /Task rules/ }).click()
  let savedRules = (await api('/api/config', { headers: projectHeaders })).data.taskAgentRules
  const savedRuleModelButtonText = (await page.getByLabel('rule model').innerText()).trim()
  await step(
    'task rule persists after reload',
    savedRules.length === 1 &&
      savedRules[0].match.output.includes('docs/**') &&
      savedRules[0].agent === 'codex' &&
      typeof savedRules[0].model === 'string' &&
      savedRules[0].model.trim().length > 0 &&
      savedRuleModelButtonText === ruleModelText &&
      (await page.getByRole('button', { name: 'Task rules (1)', exact: true }).count()) === 1 &&
      (await page.getByLabel('output globs').inputValue()) === 'docs/**',
    JSON.stringify({
      rules: savedRules,
      model: savedRules[0]?.model,
      ruleModelButtonText: savedRuleModelButtonText,
      ui: await page.locator('text=Task rules').allInnerTexts(),
      output: await page.getByLabel('output globs').inputValue(),
    }),
  )
  await shot('task-rules')
  await page.getByRole('button', { name: 'Delete rule' }).click()
  await saveConfigAndWait()
  await reopenModelRouting()
  savedRules = (await api('/api/config', { headers: projectHeaders })).data.taskAgentRules
  await step(
    'deleting the rule persists an empty list',
    savedRules.length === 0,
    JSON.stringify(savedRules),
  )

  // The gate records task execution through the project Tasks view.
  if (project?.id) {
    await page.reload({ waitUntil: 'domcontentloaded' })
    await page.getByRole('button', { name: 'Dev', exact: true }).click()
    await openWork(page, basename(projectRoot), 'tasks')
    const finalConfig = (await api('/api/config', { headers: projectHeaders })).data
    await step(
      'project config remains selected before running task',
      finalConfig.roleAssignments.executor?.model === 'gpt-6-luna',
      JSON.stringify({ roleAssignments: finalConfig.roleAssignments }),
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
        'save model routing config',
      ],
      projectRoot,
    )
    const runNextTask = page.getByRole('button', { name: 'Run next task', exact: true })
    await runNextTask.click()
    const deadline = Date.now() + 10 * 60_000
    let runRecord
    let listedRunId
    while (Date.now() < deadline) {
      const runs = await api('/api/runs', { headers: { 'x-orchestos-project-id': project.id } })
      const recent = (runs.data ?? []).find((item) => item.taskId === 'gate-model-routing')
      if (recent) {
        listedRunId = recent.id
        const detail = await api(`/api/runs/${encodeURIComponent(recent.id)}`, {
          headers: { 'x-orchestos-project-id': project.id },
        })
        runRecord = detail.data ?? detail
        if (runRecord.status !== 'running' && runRecord.status !== 'queued') break
      }
      await delay(2000)
    }
    await step(
      'run record stores the executor and QA models chosen in the UI',
      runRecord?.id === listedRunId &&
        runRecord?.model === 'gpt-6-luna' &&
        runRecord?.qaModel === 'gpt-6-luna',
      JSON.stringify({ id: runRecord?.id, model: runRecord?.model, qa_model: runRecord?.qaModel }),
    )
  } else {
    await step('temporary task project is registered', false, JSON.stringify(projects.data))
  }
}
