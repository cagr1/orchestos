import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { openWork, run } from '../lib.mjs'

function makeProject(name, plan) {
  const root = mkdtempSync(join(tmpdir(), `orchestos-ui-10-a-${name}-`))
  writeFileSync(join(root, 'README.md'), `# ${name}\n`)
  if (plan !== null) writeFileSync(join(root, 'PLAN.md'), plan)
  run('git', ['init', '-q'], root)
  run('git', ['add', '-A'], root)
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
    root,
  )
  const repoRoot = process.cwd()
  run('bun', ['run', join(repoRoot, 'src/cli.ts'), 'init', root], repoRoot)
  return root
}

export default async function planDoc({ page, api, step, visible, cleanup, consoleErrors }) {
  const registerRepo = `
    const { ensureProject } = await import(${JSON.stringify(join(process.cwd(), 'src/projects/ensure.ts'))})
    await ensureProject(${JSON.stringify(process.cwd())})
  `
  run('bun', ['-e', registerRepo], process.cwd())
  const checklistRoot = makeProject(
    'UI.10.A checklist',
    '# SalaDespecho\n\n## Fase 1\nPreparación del proyecto.\n- [ ] Auditar login\n- [x] Migrar DB\n  - [ ] Verificar índices\n',
  )
  const emptyRoot = makeProject('UI.10.A empty', null)
  const projects = await api('/api/projects')
  const checklist = (projects.data ?? []).find((item) => item.path === checklistRoot)
  const empty = (projects.data ?? []).find((item) => item.path === emptyRoot)
  if (!checklist || !empty) throw new Error('temporary projects were not registered')

  cleanup(async () => {
    for (const project of [checklist, empty]) {
      await api(`/api/projects/${encodeURIComponent(project.id)}/purge`, { method: 'POST' })
    }
    for (const root of [checklistRoot, emptyRoot]) {
      if (existsSync(root))
        rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })
      if (existsSync(root)) throw new Error(`temporary project remains: ${root}`)
    }
  })

  await page.reload({ waitUntil: 'domcontentloaded' })

  await page.getByRole('button', { name: 'Dev', exact: true }).click()
  await page.getByRole('button', { name: basename(emptyRoot), exact: true }).click()
  await page.locator('[data-work-dev-tab]').click()
  await step(
    'Work tab is in Dev without opening it from the menu',
    await visible(page.locator('[data-work-view]')),
    'fixed first tab',
  )
  await openWork(page, basename(emptyRoot), 'tasks')
  await step(
    'Work Tasks empty state says the orchestrator creates tasks',
    (await visible(
      page.getByText('Tasks appear here when the orchestrator creates them from Chat.', {
        exact: true,
      }),
    )) &&
      (await page.getByRole('button', { name: 'Create First Task', exact: true }).count()) === 0,
    'empty state visible; no Create First Task',
  )
  const openProjectPlan = (root) => openWork(page, basename(root), 'plan')

  await openProjectPlan(checklistRoot)
  await step(
    'PLAN.md section visible',
    await visible(page.getByRole('heading', { name: 'Fase 1', exact: true })),
    'parsed section',
  )
  await page.locator('[data-plan-doc] [role="checkbox"]').nth(2).waitFor()
  await step(
    'three checklist items visible',
    (await page.locator('[data-plan-doc] [role="checkbox"]').count()) === 3,
    'three read-only checkboxes',
  )
  await step(
    'completed item checked',
    await page
      .locator('[data-plan-doc] li')
      .filter({ hasText: 'Migrar DB' })
      .locator('[role="checkbox"]')
      .first()
      .isChecked(),
    'Migrar DB is checked',
  )
  await step(
    'checkboxes disabled',
    await page
      .locator('[data-plan-doc] [role="checkbox"]')
      .evaluateAll((boxes) => boxes.every((box) => box.getAttribute('aria-disabled') === 'true')),
    'PLAN.md is read-only',
  )
  await step(
    'nested item visible',
    await visible(page.locator('[data-plan-doc] li li').filter({ hasText: 'Verificar índices' })),
    'indented checklist item',
  )
  writeFileSync(
    join(checklistRoot, '.orchestos', 'tasks.yaml'),
    'version: 1\nproject: work-gate\ntasks:\n  - id: gate-work-mix\n    description: Only in the checklist project\n    input: []\n    output: [README.md]\n    status: pending\n',
  )
  const ownRow = page.locator('[data-task-row][data-task-id="gate-work-mix"]')
  await openWork(page, basename(checklistRoot), 'tasks')
  await step('project task visible in Work', await visible(ownRow), 'gate-work-mix')
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.getByRole('button', { name: 'Dev', exact: true }).click()
  await step(
    'Work survives a reload',
    (await visible(ownRow)) &&
      (await page.locator('[data-work-tab="tasks"]').getAttribute('aria-pressed')) === 'true',
    'Tasks view restored',
  )
  await openWork(page, basename(emptyRoot), 'tasks')
  await step(
    'switching project does not mix tasks',
    (await visible(page.getByText('No Tasks Defined', { exact: true }))) &&
      (await ownRow.count()) === 0,
    'no row from the other project',
  )

  await openProjectPlan(emptyRoot)
  await step(
    'missing PLAN.md state',
    await visible(page.getByText('No PLAN.md in this project', { exact: true })),
    'empty state',
  )

  const repoProject = (projects.data ?? []).find((item) => item.path === process.cwd())
  if (!repoProject) throw new Error('repository project was not registered')
  // Un ID leído del PLAN.md real: un literal fijo se rompe cuando la poda lo borra,
  // y los proyectos temporales del flujo ya contienen "UI.10.A" en su nombre.
  const repoItemId = readFileSync(join(process.cwd(), 'PLAN.md'), 'utf8').match(
    /^\s*- \[[ x]\] \*\*([A-Z]+\.\d+[a-z]?)\b/m,
  )?.[1]
  if (!repoItemId) throw new Error('PLAN.md has no checklist item with an ID')
  await openProjectPlan(process.cwd())
  await step(
    'repository PLAN.md item visible',
    await visible(page.getByText(repoItemId, { exact: false }).first()),
    `real repository plan item ${repoItemId}`,
  )
  await step('no browser console errors', consoleErrors().length === 0, consoleErrors().join('; '))
}
