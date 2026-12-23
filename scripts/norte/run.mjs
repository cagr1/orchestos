#!/usr/bin/env node
import { execFile, execFileSync, spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { closeSync, openSync } from 'node:fs'
import {
  access,
  cp,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  writeFile,
} from 'node:fs/promises'
import net from 'node:net'
import { homedir, tmpdir } from 'node:os'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { chromium } from 'playwright'
import { removeSessionsUnder } from '../../src/storage/transcripts.ts'
import { knownTurnIds, run } from '../ui-gate/lib.mjs'

const terminal = new Set(['done', 'failed_permanent', 'paused'])
// 04e635b + orchestos.config.yaml (roles de Carlos): sin la config, el chat ejecuta todo (USO.78) y NORTE no prueba
// el método.
const BASE_COMMIT = '494caa5'

const label = (role) => (role ? `${role.agent}/${role.model}` : 'none')

/** Lo que ejecutó cada run contra los roles de la config: un respaldo o un modelo distinto invalida la corrida. */
export function roleMismatches(allRuns, roles) {
  const mismatches = []
  if (!roles?.executor) return ['Config has no executor role']
  // Los turnos del chat (orquestador) también son runs, sin tarea: no los ejecuta el rol executor.
  const runs = allRuns.filter((run) => run.taskId)
  if (!runs.length) return ['No executor runs to check']
  const executors = [roles.executor, roles.executor_judgment].filter(Boolean)
  for (const run of runs) {
    if (
      !executors.some(
        (executor) =>
          run.provider === (executor.agent === 'api' ? executor.provider : executor.agent) &&
          run.model === executor.model,
      )
    )
      mismatches.push(
        `${run.taskId}: executor ran ${run.provider}/${run.model || 'default'}, configured ${label(roles.executor)}`,
      )
    if (run.qaModel && roles.reviewer && run.qaModel !== roles.reviewer.model)
      mismatches.push(
        `${run.taskId}: reviewer ran ${run.qaModel}, configured ${label(roles.reviewer)}`,
      )
  }
  return mismatches
}

/** Mediana del costo de corridas anteriores con el mismo ejecutor; null sin dato. */
export function expectedCost(results, executor) {
  const costs = results
    .filter((result) => result.executor_configured === executor && Number.isFinite(result.cost_usd))
    .map((result) => result.cost_usd)
    .sort((a, b) => a - b)
  if (!costs.length) return null
  const middle = Math.floor(costs.length / 2)
  return costs.length % 2 ? costs[middle] : (costs[middle - 1] + costs[middle]) / 2
}

function bunEval(source, args = [], env = process.env) {
  return execFileSync('bun', ['-e', source, ...args], { env, encoding: 'utf8', stdio: 'pipe' })
}

export function readProjectRoles(root) {
  return JSON.parse(
    bunEval(
      'import { loadOrcheConfig } from "./src/config/load.ts"; console.log(JSON.stringify(loadOrcheConfig(process.argv[1]).roles))',
      [root],
    ),
  )
}

export function readClaudeQuota() {
  return JSON.parse(
    bunEval(
      'import { refreshClaudeUsageLive, readClaudeStatuslineRateLimits } from "./scripts/session-status.ts"; await refreshClaudeUsageLive({ timeoutMs: 5000 }); console.log(JSON.stringify(readClaudeStatuslineRateLimits()))',
    ),
  )
}

async function previousResults(dir) {
  const entries = await readdir(dir).catch(() => [])
  const results = []
  for (const entry of entries) {
    try {
      results.push(JSON.parse(await readFile(path.join(dir, entry, 'result.json'), 'utf8')))
    } catch {}
  }
  return results
}

export function countCosts(runs) {
  const unknown_cost_count = runs.filter((run) => !Number.isFinite(run.costUsd)).length
  return {
    cost_usd: unknown_cost_count ? null : runs.reduce((sum, run) => sum + run.costUsd, 0),
    unknown_cost_count,
  }
}

/** @param {{tasks: Array<{id: string, status: string, qaVerdict: string | null}>, interventions: unknown[], build: {ok: boolean}, screenshots: string[], web?: Array<{width: number, brokenImages: string[], failedRequests: string[], pageErrors: string[]}>, reasons?: string[], aborted?: boolean}} result */
export function webFailures(web) {
  const failures = []
  for (const entry of web) {
    if (entry.brokenImages.length)
      failures.push(`${entry.width}px: ${entry.brokenImages.length} broken images`)
    if (entry.failedRequests.length)
      failures.push(`${entry.width}px: ${entry.failedRequests.length} failed requests`)
    if (entry.pageErrors.length)
      failures.push(`${entry.width}px: ${entry.pageErrors.length} page errors`)
  }
  return failures
}

export function verdictFor({
  tasks,
  interventions,
  build,
  screenshots,
  web = /** @type {Array<{width: number, brokenImages: string[], failedRequests: string[], pageErrors: string[]}>} */ ([]),
  reasons = /** @type {string[]} */ ([]),
  aborted = false,
}) {
  const failures = [...reasons]
  if (!tasks.length) failures.push('No tasks')
  for (const task of tasks) {
    if (task.status !== 'done') failures.push(`${task.id}: status ${task.status}`)
    if (task.qaVerdict !== 'pass') failures.push(`${task.id}: QA ${task.qaVerdict ?? 'missing'}`)
  }
  if (interventions.length) failures.push(`${interventions.length} interventions`)
  if (!build.ok) failures.push('Build failed')
  if (screenshots.length !== 2) failures.push(`${screenshots.length}/2 screenshots`)
  if (build.ok && web.length !== 2) failures.push(`${web.length}/2 web checks`)
  failures.push(...webFailures(web))
  return { verdict: aborted ? 'aborted' : failures.length ? 'fail' : 'pass', reasons: failures }
}

/** La siembra solo mide: un fallo suyo se anota y nunca cambia el veredicto ni el código de salida. */
/** @param {(file: string, args: string[], options: object) => Promise<unknown>} [exec] */
export async function addRecall(result, root, output, exec = promisify(execFile)) {
  const seeder = fileURLToPath(new URL('./seed.mjs', import.meta.url))
  let failure
  try {
    // Un informe anterior pasaría por el de esta corrida si la siembra falla antes de escribir.
    await rm(path.join(output, 'recall.json'), { force: true })
    await exec('bun', [seeder, root, '--out', output], { maxBuffer: 32 * 1024 * 1024 })
  } catch (error) {
    // Con la línea base rota sale 1 y aun así deja recall.json.
    failure = error
  }
  try {
    const report = JSON.parse(await readFile(path.join(output, 'recall.json'), 'utf8'))
    const { mutations, project, ...summary } = report
    result.recall = summary
  } catch (error) {
    result.recall = { error: (failure ?? error).message.slice(0, 2000) }
  }
}

export function summarize(result, resultPath) {
  return Object.entries({ ...result, result_json: resultPath })
    .map(
      ([field, value]) => `${field}: ${typeof value === 'string' ? value : JSON.stringify(value)}`,
    )
    .join('\n')
}

export async function killLeftovers(temp, exec = execFileSync, sleep = (ms) => delay(ms)) {
  if (!temp) return 0
  let count
  try {
    const matches = exec('pgrep', ['-f', temp], { encoding: 'utf8' }).trim()
    count = matches ? matches.split('\n').length : 0
  } catch {
    return 0
  }
  if (!count) return 0
  try {
    exec('pkill', ['-TERM', '-f', temp])
  } catch {}
  try {
    await sleep(2000)
  } catch {}
  try {
    exec('pkill', ['-KILL', '-f', temp])
  } catch {}
  return count
}

export async function freePort() {
  const server = net.createServer()
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  const { port } = server.address()
  await new Promise((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve())),
  )
  return port
}

export async function waitHealthy(url, child, headers = {}, signal) {
  const deadline = Date.now() + 30_000
  while (Date.now() < deadline) {
    signal?.throwIfAborted()
    if (child.exitCode !== null || child.signalCode !== null) throw new Error('Server exited')
    try {
      if ((await fetch(url, { headers, signal: AbortSignal.timeout(2000) })).ok) return
    } catch {}
    await delay(250)
  }
  throw new Error('Server health timeout')
}

export async function stop(child) {
  if (!child?.pid) return
  // npm/npx spawn grandchildren; the detached process group belongs only to this run.
  try {
    process.kill(-child.pid, 'SIGTERM')
  } catch (error) {
    if (error.code === 'ESRCH') return
    throw error
  }
  if (child.exitCode === null && child.signalCode === null)
    await Promise.race([new Promise((resolve) => child.once('exit', resolve)), delay(3000)])
  try {
    process.kill(-child.pid, 'SIGKILL')
  } catch (error) {
    if (error.code !== 'ESRCH') throw error
  }
}

async function exists(filename) {
  try {
    await access(filename)
    return true
  } catch {
    return false
  }
}

export function waitingForDependencies(task, tasks) {
  return (
    task.dependsOn?.some(
      (id) => tasks.find((candidate) => candidate.id === id)?.status !== 'done',
    ) ?? false
  )
}

/** Pendiente detrás de una dependencia cortada, directa o a través de otra pendiente: no va a correr. */
function chainCut(task, tasks, seen = new Set()) {
  if (task.status !== 'pending' || seen.has(task.id)) return false
  seen.add(task.id)
  return Boolean(
    task.dependsOn?.some((id) => {
      const dependency = tasks.find((candidate) => candidate.id === id)
      return (
        ['failed_permanent', 'paused'].includes(dependency?.status) ||
        (dependency !== undefined && chainCut(dependency, tasks, seen))
      )
    }),
  )
}

export function taskWaitFinished(task, tasks) {
  return (terminal.has(task.status) && Boolean(task.launch?.settled)) || chainCut(task, tasks)
}

async function waitTasks({ api, projectId, sessionId, page, composer, timeoutMs, result }) {
  const headers = { 'x-orchestos-project-id': projectId }
  const deadline = Date.now() + timeoutMs
  const pendingSince = new Map()
  const approvalSince = new Map()
  let confirmed = false
  let known = await knownTurnIds(api, projectId, sessionId)
  const intervene = async (reason, action, perform) => {
    result.interventions.push({
      at: new Date().toISOString(),
      reason,
      action: result.interventions.length >= 5 ? 'Abort: intervention limit' : action,
    })
    if (result.interventions.length > 5) {
      result.aborted = true
      return false
    }
    await perform()
    return true
  }
  await composer.press('Enter')
  while (Date.now() < deadline) {
    const { tasks } = (await api('/api/tasks', { headers })).data
    result.tasks = tasks
    if (tasks.length && tasks.every((task) => taskWaitFinished(task, tasks))) return

    const timeline = (
      await api(`/api/chat/sessions/${encodeURIComponent(sessionId)}/timeline`, { headers })
    ).data
    const turns = timeline.turns.filter((turn) => !known.has(turn.id))
    const lastTurn = turns.at(-1)
    if (!confirmed && !tasks.length && lastTurn?.settled?.outcome === 'completed') {
      confirmed = true
      if (
        !(await intervene('Chat completed without tasks', 'Sí, procede.', async () => {
          known = await knownTurnIds(api, projectId, sessionId)
          await composer.fill('Sí, procede.')
          await composer.press('Enter')
        }))
      )
        return
    }

    for (const task of tasks) {
      if (task.status !== 'pending' || task.launch || waitingForDependencies(task, tasks)) {
        pendingSince.delete(task.id)
        continue
      }
      if (!pendingSince.has(task.id)) pendingSince.set(task.id, Date.now())
      if (Date.now() - pendingSince.get(task.id) <= 120_000) continue
      const button = page
        .locator(`[data-task-id="${task.id}"]`)
        .getByRole('button', { name: 'Approve & Run', exact: true })
      const click = await button.isVisible()
      const action = click ? 'Approve & Run' : `POST /api/tasks/${task.id}/run`
      if (
        !(await intervene(`${task.id}: pending without launch >2 min`, action, async () => {
          if (click) await button.click()
          else
            await api(`/api/tasks/${encodeURIComponent(task.id)}/run`, { method: 'POST', headers })
        }))
      )
        return
      pendingSince.set(task.id, Date.now())
    }
    // Una acción esperando aprobación es intervención humana: se aprueba y se cuenta.
    for (const id of approvalSince.keys())
      if (!tasks.some((t) => t.id === id && t.pendingApprovals > 0)) approvalSince.delete(id)
    for (const task of tasks.filter((t) => t.pendingApprovals > 0 && t.runId)) {
      if (!approvalSince.has(task.id)) approvalSince.set(task.id, Date.now())
      if (Date.now() - approvalSince.get(task.id) <= 120_000) continue
      const route = `/api/runs/${encodeURIComponent(task.runId)}/approval`
      for (const { approvalId, kind, detail } of (await api(route, { headers })).data.pending) {
        const what = detail?.command ?? detail?.files?.join(', ') ?? kind
        const body = JSON.stringify({ approvalId, decision: 'approve' })
        const approve = () => api(route, { method: 'POST', headers, body })
        if (!(await intervene(`${task.id}: approval pending >2 min (${what})`, 'Approve', approve)))
          return
      }
      approvalSince.delete(task.id)
    }
    await delay(Math.min(10_000, Math.max(0, deadline - Date.now())))
  }
  result.reasons.push('Task timeout')
}

async function main() {
  const args = process.argv.slice(2).filter((arg) => arg !== '--')
  // MAX_RUN_MS permite 2 h; NORTE deja 10 min para el turno de chat y QA.
  let timeoutMin = 130
  let dryRun = false
  let executorModel
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--dry-run') dryRun = true
    else if (args[i] === '--executor-model') {
      executorModel = args[++i]
      if (!/^[\w./-]+$/.test(executorModel ?? '')) throw new Error('Invalid --executor-model')
    } else if (args[i] === '--timeout-min') {
      timeoutMin = Number(args[++i])
      if (!Number.isFinite(timeoutMin) || timeoutMin <= 0) throw new Error('Invalid --timeout-min')
    } else throw new Error(`Unknown argument: ${args[i]}`)
  }

  // Solo informa: gastar el cupo lo decide el usuario.
  if (!dryRun) {
    const windows = readClaudeQuota()?.windows ?? []
    const left = windows.map((w) => `${w.id} ${w.remainingPct}% left`).join(', ')
    process.stdout.write(`Claude quota: ${left || 'no reading'}\n`)
  }

  const started = Date.now()
  const startedAt = new Date(started).toISOString()
  const output = path.join(
    homedir(),
    '.orchestos/e2e/norte1',
    startedAt.slice(0, 16).replaceAll(':', '-'),
  )
  await mkdir(output, { recursive: true })
  const resultPath = path.join(output, 'result.json')
  const result = {
    commit_orchestos: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
    started_at: startedAt,
    minutes: 0,
    interventions: [],
    tasks: [],
    cost_usd: null,
    unknown_cost_count: 0,
    build: { ok: false },
    screenshots: [],
    web: [],
    reasons: [],
  }
  let dashboard
  let preview
  let browser
  let logFd
  let api
  let projectId
  let secretPrompt = ''
  let temp
  const cleanup = async () => {
    const outcomes = await Promise.allSettled([browser?.close(), stop(preview), stop(dashboard)])
    for (const outcome of outcomes) {
      if (outcome.status === 'rejected') result.reasons.push(`Cleanup: ${outcome.reason.message}`)
    }
    if (temp) {
      try {
        result.leftover_commands = execFileSync('pgrep', ['-fl', temp], { encoding: 'utf8' })
          .trim()
          .split('\n')
          .filter(Boolean)
          .map((line) => line.slice(0, 240))
      } catch {}
    }
    result.leftovers = await killLeftovers(temp)
  }
  const onSignal = () => {
    result.aborted = true
    result.reasons.push('Interrupted')
    void cleanup()
  }
  process.once('SIGINT', onSignal)
  process.once('SIGTERM', onSignal)
  try {
    temp = await realpath(await mkdtemp(path.join(tmpdir(), 'orchestos-norte-')))
    const home = process.env.ORCHESTOS_GATE_EVIDENCE_HOME || path.join(temp, 'home')
    await mkdir(home, { recursive: true })
    const root = path.join(temp, 'la-cosecha-orchestos')
    run('git', ['clone', path.join(homedir(), 'Projects/projects/la-cosecha-orchestos'), root])
    run('git', ['checkout', '-B', 'main', BASE_COMMIT], root)
    if (!(await exists(path.join(root, 'orchestos.config.yaml'))))
      throw new Error(`No orchestos.config.yaml at ${BASE_COMMIT}`)
    if (executorModel) {
      const config = path.join(root, 'orchestos.config.yaml')
      const text = await readFile(config, 'utf8')
      await writeFile(
        config,
        text.replace(/(\n {2}executor:\n {4}agent: .*\n {4}model: ).*/, `$1${executorModel}`),
      )
      // Sin commit, el árbol sucio frena la primera tarea.
      const identity = ['-c', 'user.name=norte', '-c', 'user.email=norte@example.invalid']
      run('git', [...identity, 'commit', '--no-verify', '-qam', 'executor for this run'], root)
    }
    result.roles = readProjectRoles(root)
    if (executorModel && result.roles.executor?.model !== executorModel)
      throw new Error('--executor-model did not reach the config')
    result.executor_configured = label(result.roles.executor)
    const cost = expectedCost(
      await previousResults(path.dirname(output)),
      result.executor_configured,
    )
    process.stdout.write(
      `Executor: ${result.executor_configured}; expected cost: ${cost === null ? 'no data' : `~${cost.toFixed(2)} USD`}\n`,
    )
    secretPrompt = await readFile(
      path.join(homedir(), '.orchestos/e2e/la-cosecha/prompt.txt'),
      'utf8',
    )
    if (!secretPrompt.trim()) throw new Error('Empty prompt file')
    const env = { ...process.env, ORCHESTOS_HOME: home, ORCHESTOS_CLAUDE_USAGE_LIVE: '0' }
    execFileSync(
      'bun',
      [
        '-e',
        'import { runMigrations } from "./src/db/migrate.ts"; import { ensureProject } from "./src/projects/ensure.ts"; runMigrations(); await ensureProject(process.argv[1])',
        root,
      ],
      { env, stdio: 'pipe' },
    )
    const port = await freePort()
    const token = randomBytes(32).toString('hex')
    const base = `http://127.0.0.1:${port}`
    logFd = openSync(path.join(output, 'dashboard.log'), 'a')
    dashboard = spawn('bun', ['run', 'src/cli.ts', 'dashboard', '--port', String(port)], {
      env: { ...env, ORCHESTOS_DASHBOARD_TOKEN: token },
      detached: true,
      stdio: ['ignore', logFd, logFd],
    })
    await waitHealthy(`${base}/api/health`, dashboard, { 'x-orchestos-token': token })
    api = async (route, init = {}) => {
      const response = await fetch(`${base}${route}`, {
        ...init,
        headers: { ...init.headers, 'x-orchestos-token': token, Origin: base },
        signal: AbortSignal.timeout(30_000),
      })
      if (!response.ok) throw new Error(`${init.method ?? 'GET'} ${route}: HTTP ${response.status}`)
      return { status: response.status, data: await response.json() }
    }
    const project = (await api('/api/projects')).data.find((project) => project.path === root)
    if (!project) throw new Error('Cloned project was not registered')
    projectId = project.id
    browser = await chromium.launch({ headless: true })
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
    await page.goto(`${base}/#t=${token}`, { waitUntil: 'domcontentloaded' })
    await page.reload({ waitUntil: 'domcontentloaded' })
    await page.getByRole('button', { name: 'Dev', exact: true }).click()
    const projectButton = page.getByRole('button', { name: path.basename(root), exact: true })
    await projectButton.click()
    await projectButton.hover()
    await projectButton
      .locator('..')
      .getByRole('button', { name: 'Launch new agent', exact: true })
      .click()
    const dialog = page.getByRole('dialog', { name: 'Launch agent' })
    const created = page.waitForResponse(
      (response) =>
        response.request().method() === 'POST' &&
        new URL(response.url()).pathname === '/api/chat/sessions',
    )
    await dialog.locator('[role="option"][aria-selected="true"][aria-disabled="false"]').click()
    const response = await created
    if (!response.ok()) throw new Error(`Chat creation: HTTP ${response.status()}`)
    const session = await response.json()
    await page.locator(`[data-session-tab="${session.id}"][aria-selected="true"]`).waitFor()
    const composer = page.locator('textarea:visible').last()
    await page.locator('textarea:visible[placeholder^="Message "]').waitFor()
    await composer.fill(secretPrompt)
    if ((await composer.inputValue()) !== secretPrompt) throw new Error('Prompt was not retained')
    if (dryRun) {
      const screenshot = path.join(output, 'dry-run.png')
      await page.screenshot({ path: screenshot, fullPage: true })
      result.dry_run = true
      result.dry_run_screenshot = screenshot
      return
    }

    await waitTasks({
      api,
      projectId,
      sessionId: session.id,
      page,
      composer,
      timeoutMs: timeoutMin * 60_000,
      result,
    })
    if (result.aborted) return
    try {
      if (!(await exists(path.join(root, 'package.json')))) throw new Error('No package.json')
      run('npm', [(await exists(path.join(root, 'package-lock.json'))) ? 'ci' : 'install'], root)
      run('npm', ['run', 'build'], root)
      result.build = { ok: true }
      const dist = path.join(root, 'dist')
      if (await exists(dist)) {
        const outputDist = path.join(output, 'dist')
        try {
          await cp(dist, outputDist, { recursive: true })
          result.dist = outputDist
        } catch (error) {
          result.reasons.push(`Dist copy failed: ${error.message}`)
        }
      }
      const previewPort = await freePort()
      preview = spawn(
        'npx',
        ['vite', 'preview', '--port', String(previewPort), '--strictPort', '--host', '127.0.0.1'],
        {
          cwd: root,
          detached: true,
          stdio: 'ignore',
        },
      )
      const url = `http://127.0.0.1:${previewPort}`
      await waitHealthy(url, preview)
      for (const width of [390, 1280]) {
        const website = await browser.newPage({ viewport: { width, height: 900 } })
        try {
          const failedRequests = []
          const pageErrors = []
          website.on('response', (response) => {
            const responseUrl = response.url()
            if (responseUrl.startsWith(url) && response.status() >= 400) {
              failedRequests.push(`${response.status()} ${new URL(responseUrl).pathname}`)
            }
          })
          website.on('pageerror', (error) => pageErrors.push(error.message))
          website.on('console', (message) => {
            if (message.type() === 'error') pageErrors.push(message.text())
          })
          await website.goto(url, { waitUntil: 'networkidle' })
          await website.evaluate(async () => {
            for (let step = 0; step < 200; step++) {
              if (window.scrollY + window.innerHeight >= document.documentElement.scrollHeight)
                break
              window.scrollBy(0, window.innerHeight)
              await new Promise((resolve) => setTimeout(resolve, 150))
            }
            window.scrollTo(0, 0)
          })
          await website.waitForLoadState('networkidle')
          const brokenImages = await website.evaluate(() =>
            Array.from(document.images)
              .filter((image) => !image.complete || image.naturalWidth === 0)
              .map((image) => image.currentSrc || image.src)
              .slice(0, 20),
          )
          result.web.push({
            width,
            brokenImages,
            failedRequests: failedRequests.slice(0, 20),
            pageErrors: pageErrors.slice(0, 20),
          })
          const screenshot = path.join(output, `web-${width}.png`)
          await website.screenshot({ path: screenshot, fullPage: true })
          result.screenshots.push(screenshot)
        } finally {
          await website.close()
        }
      }
    } catch (error) {
      result.build.error = error.message
      if (!result.build.ok) result.screenshots = []
      else result.reasons.push('Preview or screenshots failed')
    }
  } catch (error) {
    // Playwright errors can include the fill value; never persist the client's prompt.
    result.reasons.push(
      secretPrompt
        ? String(error.message).replaceAll(secretPrompt, '[prompt omitted]')
        : String(error.message),
    )
    process.exitCode = 1
  } finally {
    try {
      if (api && projectId) {
        const runs = (
          await api('/api/runs?limit=200', { headers: { 'x-orchestos-project-id': projectId } })
        ).data
        Object.assign(result, countCosts(runs))
        result.executed = runs.map(({ taskId, provider, model, qaModel }) => ({
          taskId,
          provider,
          model,
          qaModel,
        }))
        if (!dryRun) result.reasons.push(...roleMismatches(runs, result.roles))
      }
    } catch (error) {
      result.reasons.push(error.message)
    }
    await cleanup()
    if (logFd !== undefined) closeSync(logFd)
    process.off('SIGINT', onSignal)
    process.off('SIGTERM', onSignal)
    result.minutes = (Date.now() - started) / 60_000
    result.tasks = result.tasks.map(({ id, status, retryCount, qaVerdict }) => ({
      id,
      status,
      retryCount,
      qaVerdict,
    }))
    if (dryRun && result.dry_run && !result.aborted && !result.reasons.length) {
      result.verdict = 'dry-run'
    } else Object.assign(result, verdictFor(result))
    if (temp && result.verdict === 'pass')
      await addRecall(result, path.join(temp, 'la-cosecha-orchestos'), output)
    // Un fallo conserva el proyecto (tasks.yaml, worktrees) para diagnosticarlo.
    if (temp && ['pass', 'dry-run'].includes(result.verdict)) {
      try {
        removeSessionsUnder(temp)
      } catch (error) {
        process.stderr.write(`[NORTE] session cleanup failed: ${error.message}\n`)
      }
      await rm(temp, { recursive: true, force: true }).catch((error) => {
        result.temp_dir = temp
        result.reasons.push(`Cleanup: ${error.message}`)
      })
    } else if (temp) result.temp_dir = temp
    await writeFile(resultPath, `${JSON.stringify(result, null, 2)}\n`)
    process.stdout.write(`${summarize(result, resultPath)}\n`)
    if (!['pass', 'dry-run'].includes(result.verdict)) process.exitCode = 1
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((error) => {
    process.stderr.write(`${error.message}\n`)
    process.exitCode = 1
  })
}
