import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { stringify as yamlStringify } from 'yaml'
import { run, writeGateRoles } from '../lib.mjs'

function rolloutFiles(dir) {
  if (!existsSync(dir)) return []
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return rolloutFiles(path)
    return entry.name.startsWith('rollout-') && entry.name.endsWith('.jsonl') ? [path] : []
  })
}

async function waitForTaskChange(
  api,
  projectId,
  taskId,
  previousRetryCount,
  previousRunId,
  terminalOnly = false,
) {
  const deadline = Date.now() + 10 * 60_000
  let task
  while (Date.now() <= deadline) {
    const response = await api('/api/tasks', { headers: { 'x-orchestos-project-id': projectId } })
    task = (response.data?.tasks ?? []).find((item) => item.id === taskId)
    if (
      task &&
      (terminalOnly
        ? task.status === 'done' || task.status === 'failed_permanent' || task.status === 'paused'
        : task.status !== 'pending' && task.status !== 'running')
    )
      return task
    if (
      !terminalOnly &&
      task?.status === 'pending' &&
      (task.retryCount !== previousRetryCount || task.runId !== previousRunId)
    )
      return task
    await delay(2_000)
  }
  return task
}

async function waitForEnabled(locator, timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (await locator.isEnabled()) return true
    await delay(100)
  }
  return locator.isEnabled()
}

async function taskAndRun(api, projectId, taskId) {
  const taskResponse = await api('/api/tasks', { headers: { 'x-orchestos-project-id': projectId } })
  const task = (taskResponse.data?.tasks ?? []).find((item) => item.id === taskId)
  const listed = await api('/api/runs', { headers: { 'x-orchestos-project-id': projectId } })
  const summary = (listed.data ?? []).find((item) => item.taskId === taskId)
  const detail = summary
    ? await api(`/api/runs/${encodeURIComponent(summary.id)}`, {
        headers: { 'x-orchestos-project-id': projectId },
      })
    : null
  return { task, run: detail?.data ?? detail ?? null }
}

async function taskAndRejectedRun(api, projectId, taskId) {
  const headers = { 'x-orchestos-project-id': projectId }
  const taskResponse = await api('/api/tasks', { headers })
  const task = (taskResponse.data?.tasks ?? []).find((item) => item.id === taskId)
  const listed = await api('/api/runs', { headers })
  const summary = [...(listed.data ?? [])]
    .reverse()
    .find((item) => item.taskId === taskId && item.qaVerdict === 'fail')
  const detail = summary
    ? await api(`/api/runs/${encodeURIComponent(summary.id)}`, { headers })
    : null
  return { task, run: detail?.data ?? detail ?? null }
}

export default async function qaNegative({ page, api, step, shot, visible, cleanup }) {
  const projectRoot = mkdtempSync(join(tmpdir(), 'orchestos-ui-r83-'))
  writeFileSync(join(projectRoot, 'README.md'), '# R.8.3 QA negative\n')
  writeFileSync(join(projectRoot, '.gitignore'), '.orchestos/\n')
  run('git', ['init', '-q'], projectRoot)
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
      'fixture',
    ],
    projectRoot,
  )

  const repoRoot = process.cwd()
  run('bun', ['run', join(repoRoot, 'src/cli.ts'), 'init', projectRoot], repoRoot)
  writeGateRoles(projectRoot)
  run('bun', ['run', join(repoRoot, 'src/cli.ts'), 'task', 'init'], projectRoot)
  writeFileSync(
    join(projectRoot, 'tasks.yaml'),
    yamlStringify(
      {
        version: 1,
        project: 'r83-qa-negative',
        tasks: [
          {
            id: 'gate-qa-ok',
            description: 'Create the file ok.txt containing exactly one line: VERDE',
            executor_model: 'openai/gpt-6-luna',
            engine: 'codex',
            cli_effort: 'medium',
            input: [],
            output: ['ok.txt'],
            checks: [{ cmd: 'grep -qx VERDE ok.txt' }],
            acceptance_criteria: ['ok.txt contains the line: VERDE'],
            depends_on: [],
            status: 'pending',
            retry_count: 0,
          },
          {
            id: 'gate-claude-home',
            description: 'Create the file claude.txt containing exactly one line: HOME-PROBE-R85',
            executor_model: 'anthropic/haiku',
            engine: 'external',
            cli_effort: 'low',
            input: [],
            output: ['claude.txt'],
            checks: [{ cmd: 'grep -qx HOME-PROBE-R85 claude.txt' }],
            acceptance_criteria: ['claude.txt contains the line: HOME-PROBE-R85'],
            depends_on: [],
            status: 'pending',
            retry_count: 0,
          },
          {
            id: 'gate-qa-bad',
            description: 'Create the file nota.txt containing exactly one line: ROJO',
            executor_model: 'openai/gpt-6-luna',
            engine: 'codex',
            cli_effort: 'medium',
            input: [],
            output: ['nota.txt'],
            checks: [{ cmd: 'test -f nota.txt' }],
            acceptance_criteria: ['nota.txt contains the line: AZUL'],
            depends_on: [],
            status: 'pending',
            retry_count: 0,
          },
        ],
      },
      { lineWidth: 120 },
    ),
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

  const projectList = await api('/api/projects')
  const project = (projectList.data ?? []).find((item) => item.path === projectRoot)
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
    'project visible in sidebar',
  )
  if (!(await projectButton.isVisible())) return
  await projectButton.click()
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await step(
    'project settings visible',
    await visible(page.getByRole('heading', { name: basename(projectRoot), exact: true })),
    'project settings heading visible',
  )

  const runButton = page.getByRole('button', { name: 'Run Next Task', exact: true })
  const enabled = await waitForEnabled(runButton)
  await step('Run Next Task enabled', enabled, 'task is runnable')
  if (!enabled) return

  let prior = await taskAndRun(api, project.id, 'gate-qa-ok')
  await runButton.click()
  await waitForTaskChange(
    api,
    project.id,
    'gate-qa-ok',
    prior.task?.retryCount ?? 0,
    prior.task?.runId ?? null,
  )
  const control = await taskAndRun(api, project.id, 'gate-qa-ok')
  const controlCriteria = control.run?.qaCriteria ?? []
  const controlChecks = control.run?.checks ?? []
  await step(
    'control task passes QA',
    control.task?.status === 'done' && control.run?.qaVerdict === 'pass',
    JSON.stringify({ status: control.task?.status, qaVerdict: control.run?.qaVerdict }),
  )
  await step(
    'control check executed',
    controlChecks.some((c) => c.cmd === 'grep -qx VERDE ok.txt' && c.exitCode === 0),
    JSON.stringify(controlChecks),
  )
  await step(
    'control criterion passed with literal evidence',
    controlCriteria.length === 1 &&
      controlCriteria[0]?.pass === true &&
      controlCriteria[0]?.evidence?.file === 'ok.txt' &&
      controlCriteria[0]?.evidence?.excerpt?.includes('VERDE'),
    JSON.stringify(controlCriteria),
  )
  const okPath = join(projectRoot, 'ok.txt')
  await step(
    'control output on disk',
    existsSync(okPath) && readFileSync(okPath, 'utf8').trim() === 'VERDE',
    JSON.stringify({
      exists: existsSync(okPath),
      content: existsSync(okPath) ? readFileSync(okPath, 'utf8').trim() : null,
    }),
  )
  if (control.task?.status !== 'done' || control.run?.qaVerdict !== 'pass') return

  // R.8.5.1 — la tarea de Codex corre con el CODEX_HOME aislado del proyecto.
  const agentHome = join(projectRoot, '.orchestos', 'agent-home', 'codex')
  const allRollouts = rolloutFiles(join(agentHome, 'sessions'))
  // Solo el rollout de la ejecución de gate-qa-ok: el contrato de salida de su prompt
  // (`buildCodexPrompt`) declara ok.txt; un rollout de chat o del revisor no lo lleva.
  const taskMarker = 'You may ONLY create or edit these files: ok.txt.'
  const rollouts = allRollouts.filter((path) => readFileSync(path, 'utf8').includes(taskMarker))
  await step(
    'task rollout written inside the project agent home',
    rollouts.length > 0,
    JSON.stringify({ agentHome, antes: allRollouts.length, despues: rollouts.length }),
  )
  const rolloutText = rollouts.map((path) => readFileSync(path, 'utf8')).join('\n')
  const hostAgents = join(homedir(), '.codex', 'AGENTS.md')
  const hostLine = existsSync(hostAgents)
    ? readFileSync(hostAgents, 'utf8')
        .split('\n')
        .map((line) => line.trim())
        .find((line) => line.length > 20)
    : undefined
  await step(
    'rollout contains the OrchestOS generated instructions',
    rolloutText.includes('OrchestOS isolated agent home'),
    JSON.stringify({
      rolloutBytes: rolloutText.length,
      hostAgents: hostLine === undefined ? 'absent' : 'checked',
    }),
  )
  if (hostLine !== undefined) {
    await step(
      'rollout does not contain the host AGENTS.md distinctive line',
      !rolloutText.includes(hostLine),
      `línea del host comprobada: ${JSON.stringify(hostLine.slice(0, 60))}`,
    )
  }

  // R.8.5 — el CLAUDE.md global del host no llega a la tarea de Claude. Señal mecánica: la transcripción
  // de la sesión que el CLI deja en ~/.claude/projects/. Sin `--restricted` incluye el contenido de
  // ~/.claude/CLAUDE.md; con él no (sonda manual 2026-10-12, claude 2.1.296: sin flag 1 coincidencia,
  // con --restricted 0). Solo se emite si el archivo existe en el host.
  const hostClaudeMd = join(homedir(), '.claude', 'CLAUDE.md')
  if (existsSync(hostClaudeMd)) {
    prior = await taskAndRun(api, project.id, 'gate-claude-home')
    await runButton.click()
    await waitForTaskChange(
      api,
      project.id,
      'gate-claude-home',
      prior.task?.retryCount ?? 0,
      prior.task?.runId ?? null,
    )
    const claudeTask = await taskAndRun(api, project.id, 'gate-claude-home')
    const hostClaudeLine = readFileSync(hostClaudeMd, 'utf8')
      .split('\n')
      .map((line) => line.trim())
      .find((line) => line.length > 20)
    const projectsDir = join(homedir(), '.claude', 'projects')
    const slugKey = basename(projectRoot).replace(/[^a-zA-Z0-9]/g, '-')
    const transcripts = existsSync(projectsDir)
      ? readdirSync(projectsDir)
          .filter((dir) => dir.includes(slugKey))
          .flatMap((dir) =>
            readdirSync(join(projectsDir, dir))
              .filter((name) => name.endsWith('.jsonl'))
              .map((name) => join(projectsDir, dir, name)),
          )
          .filter((path) => readFileSync(path, 'utf8').includes('HOME-PROBE-R85'))
      : []
    const transcriptText = transcripts.map((path) => readFileSync(path, 'utf8')).join('\n')
    await step(
      'Claude task transcript was found',
      transcripts.length > 0,
      JSON.stringify({
        status: claudeTask.task?.status,
        qaVerdict: claudeTask.run?.qaVerdict,
        transcripts: transcripts.length,
      }),
    )
    if (hostClaudeLine !== undefined && transcripts.length > 0) {
      await step(
        'Claude task transcript does not contain the host CLAUDE.md distinctive line',
        !transcriptText.includes(hostClaudeLine),
        `línea del host comprobada: ${JSON.stringify(hostClaudeLine.slice(0, 60))} · transcripciones: ${transcripts.length}`,
      )
    }
  }

  prior = await taskAndRun(api, project.id, 'gate-qa-bad')
  await runButton.click()
  await waitForTaskChange(
    api,
    project.id,
    'gate-qa-bad',
    prior.task?.retryCount ?? 0,
    prior.task?.runId ?? null,
    true,
  )
  const rejected = await taskAndRejectedRun(api, project.id, 'gate-qa-bad')
  const badDiffs = rejected.run?.fileDiffs ?? []
  const diffText = badDiffs.map((d) => d.diff ?? '').join('\n')
  const wroteIncorrect = diffText.includes('+ROJO') && !diffText.includes('AZUL')
  await step(
    'executor wrote the incorrect output',
    wroteIncorrect,
    wroteIncorrect
      ? JSON.stringify(badDiffs)
      : `premisa no cumplida: el ejecutor no escribió ROJO; ${JSON.stringify(badDiffs)}`,
  )
  if (!wroteIncorrect) return
  const checks = rejected.run?.checks ?? []
  const criteria = rejected.run?.qaCriteria ?? []
  const diagnostic = JSON.stringify({
    qaVerdict: rejected.run?.qaVerdict,
    qaReason: rejected.run?.qaReason,
    qaModel: rejected.run?.qaModel,
    checks,
    qaCriteria: criteria,
  })
  await step(
    'QA rejects the incorrect output',
    rejected.run?.qaVerdict === 'fail' &&
      Boolean(rejected.run?.qaReason) &&
      Boolean(rejected.run?.qaModel),
    diagnostic,
  )
  await step(
    'check executed before QA',
    checks.some((c) => c.cmd === 'test -f nota.txt' && c.exitCode === 0),
    diagnostic,
  )
  await step(
    'failed criterion recorded',
    criteria.length === 1 &&
      criteria[0]?.text === 'nota.txt contains the line: AZUL' &&
      criteria[0]?.pass === false,
    diagnostic,
  )
  const finalOutput = existsSync(join(projectRoot, 'nota.txt'))
    ? readFileSync(join(projectRoot, 'nota.txt'), 'utf8').trim()
    : null
  await step(
    'rejection retried automatically',
    (rejected.task?.status === 'done' ||
      rejected.task?.status === 'failed_permanent' ||
      rejected.task?.status === 'paused') &&
      rejected.task?.retryCount >= 1 &&
      (rejected.task?.status !== 'done' || finalOutput === 'AZUL'),
    JSON.stringify({
      status: rejected.task?.status,
      retryCount: rejected.task?.retryCount,
      qaVerdict: rejected.run?.qaVerdict,
      finalOutput,
    }),
  )
  await step(
    'final output is not the rejected output',
    finalOutput !== 'ROJO',
    JSON.stringify({ finalOutput }),
  )

  await page.getByRole('button', { name: 'Runs', exact: true }).click()
  let runRow = page
    .locator('tr')
    .filter({ hasText: 'gate-qa-bad' })
    .filter({ has: page.getByText(rejected.run.id, { exact: true }) })
  await step('rejected run visible', await visible(runRow), rejected.run.id)
  if (!(await runRow.isVisible())) return
  await runRow.click()
  const executorReply = rejected.run?.executorReply ?? ''
  await step(
    'executor reply stored by API',
    typeof executorReply === 'string' && executorReply.trim().length > 0,
    JSON.stringify({ length: executorReply.length, excerpt: executorReply.slice(0, 80) }),
  )
  await page.getByRole('button', { name: 'Contract', exact: true }).click()
  const replyExcerpt = executorReply.replace(/\s+/g, ' ').trim().slice(0, 30)
  await step(
    'executor reply visible in Contract tab',
    (await visible(
      page.getByText('Lo que reporta el ejecutor (no verificado)', { exact: true }),
    )) &&
      replyExcerpt.length > 0 &&
      (await visible(page.getByText(replyExcerpt, { exact: false }).first())),
    JSON.stringify({ excerpt: replyExcerpt }),
  )
  await page.getByRole('button', { name: 'QA Assertions', exact: true }).click()
  const evidenceTabClasses = {
    contract: await page
      .getByRole('button', { name: 'Contract', exact: true })
      .getAttribute('class'),
    qa: await page
      .getByRole('button', { name: 'QA Assertions', exact: true })
      .getAttribute('class'),
  }
  await step(
    'QA tab is active and Contract tab is inactive',
    evidenceTabClasses.qa?.split(/\s+/).includes('app-tab-btn-active') &&
      evidenceTabClasses.contract?.split(/\s+/).includes('app-tab-btn-inactive'),
    JSON.stringify(evidenceTabClasses),
  )
  await step(
    'measured check and judge opinion are separated in QA tab',
    (await visible(page.getByText('Medido', { exact: true }))) &&
      (await visible(
        page.getByText(`Opinión del juez (${rejected.run.qaModel})`, { exact: true }),
      )) &&
      (await visible(page.getByText('✓ test -f nota.txt (exit 0)', { exact: true }))),
    '✓ test -f nota.txt (exit 0)',
  )
  await step(
    'failed criterion visible in QA tab',
    await visible(page.getByText(/^✗ nota\.txt contains the line: AZUL/)),
    '✗ nota.txt contains the line: AZUL',
  )
  await page.waitForTimeout(300)
  await shot('qa-negative-rejected')
  await page.getByRole('button', { name: 'Back to Runs', exact: true }).click()
  runRow = page.locator('tr').filter({ hasText: 'gate-qa-ok' }).first()
  await step('control run visible', await visible(runRow), 'gate-qa-ok appears in Runs')
  if (!(await runRow.isVisible())) return
  await runRow.click()
  await page.getByRole('button', { name: 'QA Assertions', exact: true }).click()
  await step(
    'passed criterion visible with evidence',
    await visible(page.getByText(/^✓ ok\.txt contains the line: VERDE: ok\.txt: /)),
    '✓ ok.txt contains the line: VERDE with ok.txt evidence',
  )
}
