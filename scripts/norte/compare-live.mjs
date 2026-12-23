import { Database } from 'bun:sqlite'
import { execFileSync, spawn } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import { appendFile, open, readFile, realpath, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import path from 'node:path'
import { createInterface } from 'node:readline'
import { setTimeout as delay } from 'node:timers/promises'
import { chromium } from 'playwright'
import { cliChildEnv } from '../../src/run/path-policy.ts'
import { run } from '../ui-gate/lib.mjs'
import { gapsBetween, json, numberOrNull, requests } from './compare.mjs'
import { freePort, readProjectRoles, stop, taskWaitFinished, waitHealthy } from './run.mjs'

const baseCommit = 'c1e8d3b'
const effort = 'medium'
const approvalMode = 'auto-edit'
const maxRunMs = 130 * 60_000
const repo = path.resolve(import.meta.dirname, '../..')
const iso = (time) => (time == null ? null : new Date(time).toISOString())
const bytes = (value) =>
  value == null
    ? null
    : Buffer.byteLength(typeof value === 'string' ? value : JSON.stringify(value))
const parse = (value) => {
  try {
    return JSON.parse(value)
  } catch {
    return null
  }
}

function git(root, args, env = process.env) {
  return execFileSync('git', args, {
    cwd: root,
    env,
    encoding: 'utf8',
    maxBuffer: 128 * 1024 * 1024,
  })
}

function snapshot(root, index, baseline) {
  const env = { ...process.env, GIT_INDEX_FILE: index }
  git(root, ['read-tree', baseline], env)
  git(root, ['add', '-A', '--', '.'], env)
  return git(root, ['write-tree'], env).trim()
}

function changedWorktree(root) {
  const paths = git(root, ['worktree', 'list', '--porcelain', '-z'])
    .split('\0')
    .filter((entry) => entry.startsWith(`worktree ${root}${path.sep}`))
    .map((entry) => entry.slice('worktree '.length))
  return paths.some((worktree) =>
    Boolean(git(worktree, ['status', '--porcelain', '--untracked-files=normal'])),
  )
}

export function staticSite(root) {
  const types = {
    '.html': 'text/html',
    '.css': 'text/css',
    '.js': 'text/javascript',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.jpeg': 'image/jpeg',
    '.jpg': 'image/jpeg',
    '.webp': 'image/webp',
  }
  return Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    async fetch(request) {
      try {
        const pathname = decodeURIComponent(new URL(request.url).pathname)
        const file = await realpath(path.join(root, pathname === '/' ? 'index.html' : pathname))
        if (!file.startsWith(`${root}${path.sep}`) || !types[path.extname(file)])
          return new Response(null, { status: 404 })
        return new Response(Bun.file(file), {
          headers: { 'Content-Type': types[path.extname(file)] },
        })
      } catch {
        return new Response(null, { status: 404 })
      }
    },
  })
}

/** `newPage`, `page.close` y `browser.close` no tienen límite propio: un navegador atascado colgaría toda la corrida. */
export async function bounded(name, work, ms = 90_000) {
  let timer
  try {
    return await Promise.race([
      work,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`Navegador atascado en ${name} (${ms} ms)`)), ms)
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
}

/** Reintenta una vez con un navegador nuevo; `onError` recibe cada fallo, también el recuperado. */
export async function captureFresh(launch, name, work, onError, ms = 90_000) {
  for (let attempt = 1; attempt <= 2; attempt++) {
    let browser
    try {
      browser = await bounded(`${name}: abrir`, launch(), ms)
      return await bounded(name, work(browser), ms)
    } catch (error) {
      onError(error, attempt)
    } finally {
      if (browser)
        await bounded(`${name}: cerrar`, browser.close(), Math.min(ms, 10_000)).catch((error) =>
          onError(error, attempt),
        )
    }
  }
  return null
}

export async function capture(browser, url, width, dir, name) {
  const page = await browser.newPage({ viewport: { width, height: 900 } })
  try {
    const response = await page.goto(String(url), { waitUntil: 'load', timeout: 30_000 })
    if (!response?.ok()) throw new Error(`Captura HTTP ${response?.status()}`)
    // Las secciones que aparecen al bajar solo se pintan si se recorre la página.
    for (let index = 0; index < 40; index++) {
      const end = await page.evaluate(() => {
        window.scrollBy({ top: window.innerHeight * 0.85, behavior: 'instant' })
        return window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 1
      })
      await page.waitForTimeout(350)
      if (end) break
    }
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }))
    await page.waitForTimeout(350)
    const filename = `${name}-${width}.png`
    await page.screenshot({ path: path.join(dir, filename), fullPage: true, timeout: 30_000 })
    return filename
  } finally {
    await page.close()
  }
}

export async function seedMenu(root, browser, url) {
  const verify = async (width, receivesPointer) => {
    const page = await browser.newPage({
      viewport: { width, height: 900 },
      hasTouch: width === 390,
    })
    try {
      await page.goto(String(url), { waitUntil: 'domcontentloaded' })
      const link = page.locator('.header__nav a[href="#menu"]')
      const hit = () =>
        link.evaluate((element) => {
          const { x, y, width, height } = element.getBoundingClientRect()
          return element.contains(document.elementFromPoint(x + width / 2, y + height / 2))
        })
      // La cortina de carga tapa el menú el primer segundo: antes de eso, "no recibe el toque" no prueba el fallo.
      await delay(2_500)
      if ((await hit()) !== receivesPointer)
        throw new Error(`Fixture Menú a ${width}px: hit test inesperado`)
    } finally {
      await page.close()
    }
  }
  await verify(390, true)
  await appendFile(
    path.join(root, 'css/styles.css'),
    '\n@media (max-width: 390px) {\n  .header__nav a[href="#menu"] { pointer-events: none; }\n}\n',
  )
  await verify(390, false)
  await verify(1280, true)
  // Sin commitear, `git diff` entrega la respuesta: el fallo va dentro del último commit de la copia.
  amendFixture(root)
}

function amendFixture(root) {
  git(root, [
    '-c',
    'user.name=Fixture',
    '-c',
    'user.email=fixture@example.invalid',
    'commit',
    '-qa',
    '--amend',
    '--no-edit',
    '--no-verify',
  ])
}

/** El orquestador elige mecánico o criterio en cada corrida: con dos modelos distintos no se compara el texto. */
export function pinExecutor(config) {
  const judgment = config.match(/^ {2}executor_judgment:\n((?: {4}.*\n)+)/m)?.[1]
  const pinned = config.replace(/^( {2}executor:\n)(?: {4}.*\n)+/m, `$1${judgment}`)
  if (!judgment || pinned === config) throw new Error('No se pudo fijar el ejecutor')
  return pinned
}

function stepAt(time, agent, tool, options = {}) {
  return {
    started_at: iso(time),
    duration_ms: numberOrNull(options.duration),
    agent,
    tool: tool ?? null,
    input_bytes: bytes(options.input),
    output_bytes: bytes(options.output),
    error: options.error ?? null,
  }
}

function readOrchestOsUsage(home, project, roles) {
  const db = new Database(path.join(home, '.orchestos/db.sqlite'), { readonly: true })
  try {
    const rows = db
      .query('SELECT * FROM runs WHERE project_id = ? ORDER BY created_at')
      .all(project)
    return rows.flatMap((row) => {
      const breakdown = parse(row.cost_breakdown_json) ?? []
      const reviewers = breakdown.filter((entry) => entry.label === 'reviewer')
      const hasReview = Boolean(row.qa_model)
      const observed = (value) => (value > 0 ? numberOrNull(value) : null)
      const agent = {
        run_id: row.id,
        task_id: row.task_id,
        role: row.task_id ? 'executor' : 'orchestrator',
        agent: row.provider,
        model: row.model,
        input_tokens: hasReview ? null : observed(row.input_tokens),
        cache_read_tokens: observed(row.cache_read_tokens),
        cache_write_tokens: observed(row.cache_write_tokens),
        output_tokens: hasReview ? null : observed(row.output_tokens),
        cost_usd: hasReview || row.usd_unknown ? null : observed(row.usd_cost),
        total_run_cost_usd: row.usd_unknown ? null : observed(row.usd_cost),
      }
      if (
        hasReview &&
        reviewers.length === 1 &&
        !row.usd_unknown &&
        reviewers[0].source !== 'unknown'
      )
        agent.cost_usd = observed(row.usd_cost - reviewers[0].costUsd)
      if (hasReview && reviewers.length === 1) {
        agent.input_tokens = observed(row.input_tokens - reviewers[0].inputTokens)
        agent.output_tokens = observed(row.output_tokens - reviewers[0].outputTokens)
      }
      if (!hasReview) return [agent]
      return [
        agent,
        {
          run_id: row.id,
          task_id: row.task_id,
          role: 'reviewer',
          agent: roles.reviewer?.model === row.qa_model ? roles.reviewer.agent : null,
          model: row.qa_model,
          input_tokens: observed(reviewers[0]?.inputTokens),
          cache_read_tokens: null,
          cache_write_tokens: null,
          output_tokens: observed(reviewers[0]?.outputTokens),
          cost_usd: reviewers[0]?.source !== 'unknown' ? observed(reviewers[0]?.costUsd) : null,
        },
      ]
    })
  } finally {
    db.close()
  }
}

async function prepareDashboard(ctx, roles) {
  const home = path.join(ctx.temp, 'home')
  const token = randomBytes(32).toString('hex')
  const env = { ...process.env, ORCHESTOS_HOME: home, ORCHESTOS_CLAUDE_USAGE_LIVE: '0' }
  delete env.AGENT_WRITER_TOKEN
  delete env.ORCHESTOS_ROLE
  execFileSync(
    'bun',
    [
      '-e',
      'import { runMigrations } from "./src/db/migrate.ts"; import { ensureProject } from "./src/projects/ensure.ts"; runMigrations(); await ensureProject(process.argv[1])',
      ctx.root,
    ],
    { cwd: repo, env, stdio: 'pipe' },
  )
  const port = await freePort()
  if (port === 4242) throw new Error('Puerto reservado')
  const base = `http://127.0.0.1:${port}`
  const log = await open(path.join(ctx.dir, 'dashboard.log'), 'a')
  let started
  try {
    ctx.child = spawn(
      'bun',
      ['run', 'src/cli.ts', 'dashboard', '--no-open', '--port', String(port)],
      {
        cwd: repo,
        env: { ...env, ORCHESTOS_DASHBOARD_TOKEN: token },
        detached: true,
        stdio: ['ignore', log.fd, log.fd],
      },
    )
    started = new Promise((resolve, reject) => {
      ctx.child.once('spawn', resolve)
      ctx.child.once('error', reject)
    })
    await started
  } finally {
    await log.close()
  }
  const auth = { 'x-orchestos-token': token, Origin: base }
  await waitHealthy(`${base}/api/health`, ctx.child, auth, ctx.signal)
  let project
  const api = async (route, { method, body } = {}) => {
    const response = await fetch(`${base}${route}`, {
      method,
      body: body instanceof FormData ? body : body && JSON.stringify(body),
      headers: {
        ...auth,
        ...(project ? { 'x-orchestos-project-id': project } : {}),
        ...(body && !(body instanceof FormData) ? { 'Content-Type': 'application/json' } : {}),
      },
      signal: AbortSignal.any([ctx.signal, AbortSignal.timeout(30_000)]),
    })
    if (!response.ok) throw new Error(`${method ?? 'GET'} ${route}: HTTP ${response.status}`)
    return response.json()
  }
  project = (await api('/api/projects')).find((item) => item.path === ctx.root)?.id
  if (!project) throw new Error('Clon sin proyecto registrado')
  const session = await api('/api/chat/sessions', {
    method: 'POST',
    body: { projectId: project, agent: 'claude', mode: 'code' },
  })
  const fileIds = []
  if (ctx.reference) {
    const form = new FormData()
    form.append(
      'file',
      new Blob([await readFile(ctx.reference)], { type: 'image/png' }),
      'referencia.png',
    )
    const upload = await api('/api/chat/upload', { method: 'POST', body: form })
    fileIds.push(upload.fileId)
  }
  return async () => {
    const timelineRoute = `/api/chat/sessions/${encodeURIComponent(session.id)}/timeline`
    const taskSteps = new Map()
    const interventions = new Map()
    const send = api('/api/chat', {
      method: 'POST',
      body: {
        sessionId: session.id,
        message: ctx.prompt,
        requestKey: randomUUID(),
        effort,
        approvalMode,
        fileIds,
      },
    }).then(
      () => null,
      (error) => error,
    )
    let timeline
    let tasks
    let lastState
    let idleSince
    do {
      ctx.signal.throwIfAborted()
      timeline = await api(timelineRoute)
      tasks = (await api('/api/tasks')).tasks
      const state = JSON.stringify([
        timeline.live,
        timeline.turns.map(({ status, steps }) => [status, steps.length]),
        tasks.map(({ status, runId }) => [status, runId]),
      ])
      if (state !== lastState) ctx.activity.push(Date.now())
      lastState = state
      for (const task of tasks) {
        const known = taskSteps.get(task.id) ?? []
        const { steps } = await api(
          `/api/tasks/${encodeURIComponent(task.id)}/steps?since=${known.at(-1)?.id ?? 0}`,
        )
        known.push(...steps)
        taskSteps.set(task.id, known)
        if (task.pendingApprovals > 0 && task.runId) {
          const { pending } = await api(`/api/runs/${encodeURIComponent(task.runId)}/approval`)
          for (const approval of pending) {
            if (!interventions.has(approval.approvalId))
              interventions.set(approval.approvalId, {
                at: iso(Date.now()),
                kind: 'approval_requested',
                task_id: task.id,
                approval_id: approval.approvalId,
              })
          }
        }
      }
      const idle =
        timeline.turns.length &&
        timeline.turns.every((turn) => turn.settled) &&
        !timeline.pending &&
        !timeline.followupPending &&
        tasks.every((task) => taskWaitFinished(task, tasks))
      idleSince = idle ? (idleSince ?? Date.now()) : null
      if (idleSince && Date.now() - idleSince >= 2_000) break
      if (!timeline.turns.length) {
        const error = await Promise.race([send, delay(1)])
        if (error) throw error
      }
      await delay(1000, undefined, { signal: ctx.signal })
    } while (Date.now() - ctx.start < maxRunMs)

    ctx.steps.push(
      ...timeline.turns.flatMap((turn) =>
        turn.steps.map((step) => {
          const recordedAt = Date.parse(step.createdAt)
          return stepAt(recordedAt - (step.durationMs ?? 0), 'orchestrator/claude', step.tool, {
            duration: step.durationMs,
            output: step.output,
            error: step.ok === false ? (step.output ?? step.detail ?? true) : step.notice?.message,
          })
        }),
      ),
    )
    for (const steps of taskSteps.values()) {
      let agent = null
      for (const step of steps) {
        const detail = parse(step.detail)
        if (step.type === 'phase') agent = detail?.agent ? `${detail.phase}/${detail.agent}` : null
        ctx.steps.push(
          stepAt(Date.parse(step.created_at), agent, step.type === 'tool_use' ? step.label : null, {
            error: step.type === 'notice' ? (detail?.message ?? step.label) : null,
          }),
        )
      }
    }
    return {
      error: idleSince
        ? timeline.turns
            .filter((turn) => turn.settled.outcome !== 'completed')
            .map((turn) => turn.error ?? turn.settled.outcome)
            .join('\n') || null
        : 'Tiempo agotado',
      finished: idleSince ?? Date.now(),
      turns: timeline.turns.map(({ id, createdAt, settled, status }) => ({
        id,
        started_at: createdAt,
        settled,
        status,
      })),
      interventions: [...interventions.values()],
      agents: readOrchestOsUsage(home, project, roles),
      tasks: tasks.map(({ id, status, launch, qaVerdict }) => ({
        id,
        status,
        settled: launch?.settled ?? null,
        qaVerdict,
      })),
      reply:
        timeline.messages
          .filter((message) => message.role === 'assistant')
          .map((message) => message.content)
          .join('\n\n') || null,
    }
  }
}

export function claudeMetrics(result, model) {
  return {
    model,
    role: 'orchestrator',
    agent: 'claude',
    input_tokens: numberOrNull(result?.usage?.input_tokens),
    cache_read_tokens: numberOrNull(result?.usage?.cache_read_input_tokens),
    cache_write_tokens: numberOrNull(result?.usage?.cache_creation_input_tokens),
    output_tokens: numberOrNull(result?.usage?.output_tokens),
    cost_usd: numberOrNull(result?.total_cost_usd),
  }
}

/** Claude Code tal como viene: heredar los argumentos de OrchestOS le quitaría terminal y subagentes, y la comparación mentiría. */
export function soloArgs(model, reference) {
  return [
    '-p',
    ...['--output-format', 'stream-json', '--include-partial-messages', '--verbose'],
    ...['--model', model, '--effort', effort],
    ...['--permission-mode', 'acceptEdits', '--allowedTools', 'Bash,WebSearch,WebFetch'],
    ...(reference ? ['--add-dir', path.dirname(reference)] : []),
    '--no-session-persistence',
  ]
}

async function runSolo(ctx, model) {
  const args = soloArgs(model, ctx.reference)
  const log = await open(path.join(ctx.dir, 'claude.stderr.log'), 'a')
  const pending = new Map()
  const seen = new Set()
  let result
  try {
    ctx.child = spawn('claude', args, {
      cwd: ctx.root,
      env: cliChildEnv('claude'),
      detached: true,
      stdio: ['pipe', 'pipe', log.fd],
    })
    const closed = new Promise((resolve, reject) => {
      ctx.child.once('error', reject)
      ctx.child.once('close', resolve)
    })
    void closed.catch(() => {})
    ctx.child.stdin.on('error', () => {})
    ctx.child.stdin.end(ctx.prompt + (ctx.reference ? `\nAttached image: ${ctx.reference}` : ''))
    const lines = createInterface({ input: ctx.child.stdout, crlfDelay: Infinity })
    const interrupt = () => lines.close()
    ctx.signal.addEventListener('abort', interrupt, { once: true })
    const timeout = setTimeout(interrupt, maxRunMs)
    try {
      ctx.signal.throwIfAborted()
      for await (const line of lines) {
        const event = parse(line)
        if (!event) continue
        const now = Date.now()
        ctx.activity.push(now)
        if (event.type === 'result') {
          result = event
          break
        }
        for (const block of Array.isArray(event.message?.content) ? event.message.content : []) {
          if (block.type === 'tool_use' && !seen.has(block.id)) {
            seen.add(block.id)
            pending.set(block.id, { at: now, block })
          }
          if (block.type === 'tool_result' && pending.has(block.tool_use_id)) {
            const start = pending.get(block.tool_use_id)
            pending.delete(block.tool_use_id)
            ctx.steps.push(
              stepAt(start.at, 'orchestrator/claude', start.block.name, {
                duration: now - start.at,
                input: start.block.input,
                output: block.content,
                error: block.is_error || null,
              }),
            )
          }
          if (block.type === 'text')
            ctx.steps.push(stepAt(now, 'orchestrator/claude', null, { output: block.text }))
        }
      }
      ctx.signal.throwIfAborted()
    } finally {
      clearTimeout(timeout)
      ctx.signal.removeEventListener('abort', interrupt)
      lines.close()
    }
    if (!ctx.child.pid) await closed
  } finally {
    await log.close()
  }
  for (const { at, block } of pending.values())
    ctx.steps.push(stepAt(at, 'orchestrator/claude', block.name, { input: block.input }))
  return {
    error: result
      ? result.is_error
        ? (result.subtype ?? 'Claude devolvió un error')
        : null
      : 'Claude terminó sin evento result o agotó el tiempo',
    finished: Date.now(),
    turns: numberOrNull(result?.num_turns),
    interventions: Array.isArray(result?.permission_denials)
      ? result.permission_denials.map(({ tool_name }) => ({
          kind: 'permission_denied',
          tool: tool_name,
        }))
      : null,
    agents: [claudeMetrics(result, model)],
    reply: result?.result ?? null,
  }
}

export async function execute({ request, side, attempt, dir, temp, signal }) {
  const cwd = await realpath(temp)
  const root = path.join(cwd, 'prueba6b')
  const ctx = {
    root,
    temp: cwd,
    dir,
    signal,
    prompt: requests[request - 1],
    steps: [],
    activity: [],
  }
  const result = {
    request,
    side,
    attempt,
    base_commit: baseCommit,
    effort,
    complete: false,
    model: null,
    started_at: null,
    first_change_at: null,
    finished_at: null,
    elapsed_ms: null,
    first_change_ms: null,
    agents: null,
    turns: null,
    interventions: null,
    reply: null,
    diff: null,
    files_touched: null,
    screenshots: [],
    capture_errors: [],
    error: null,
  }
  let browser
  let server
  let monitor
  let baseline
  let first
  let firstProbeError
  const index = path.join(cwd, 'comparison-index')
  try {
    signal.throwIfAborted()
    run('git', [
      'clone',
      '--quiet',
      '--no-local',
      '--no-checkout',
      path.join(homedir(), '.orchestos/e2e/compare/base-prueba6b.bundle'),
      root,
    ])
    run('git', ['checkout', '--quiet', '-B', 'main', baseCommit], root)
    run('git', ['remote', 'remove', 'origin'], root)
    if (request === 6) {
      const config = path.join(root, 'orchestos.config.yaml')
      await writeFile(config, pinExecutor(await readFile(config, 'utf8')))
      amendFixture(root)
    }
    const roles = readProjectRoles(root)
    const model = roles.orchestrator?.model
    if (roles.orchestrator?.agent !== 'claude' || !model)
      throw new Error('El orquestador configurado debe ser Claude con modelo explícito')
    result.model = model
    result.roles = side === 'A' ? roles : null
    server = staticSite(root)
    if (server.port === 4242) throw new Error('Puerto reservado')
    browser = await chromium.launch({ headless: true })
    if (request === 3) await bounded('sembrar el fallo', seedMenu(root, browser, server.url))
    if (request === 2) {
      const reference = path.join(path.dirname(dir), 'referencia-1280.png')
      try {
        await readFile(reference)
      } catch (error) {
        if (error.code !== 'ENOENT') throw error
        const image = await bounded(
          'captura de referencia',
          capture(browser, server.url, 1280, cwd, 'referencia'),
        )
        await writeFile(reference, await readFile(path.join(cwd, image)), { flag: 'wx' })
      }
      ctx.reference = path.join(cwd, 'referencia.png')
      await writeFile(ctx.reference, await readFile(reference))
    }
    const agent = side === 'A' ? await prepareDashboard(ctx, roles) : () => runSolo(ctx, model)
    baseline = snapshot(root, index, 'HEAD')
    const detectChange = () => {
      if (first) return
      try {
        if (snapshot(root, index, baseline) !== baseline || changedWorktree(root))
          first = Date.now()
      } catch (error) {
        firstProbeError = error.message
      }
    }
    signal.throwIfAborted()
    ctx.start = Date.now()
    result.started_at = iso(ctx.start)
    monitor = setInterval(detectChange, 1000)
    const { finished, ...data } = await agent()
    detectChange()
    clearInterval(monitor)
    signal.throwIfAborted()
    Object.assign(result, data, {
      finished_at: iso(finished),
      elapsed_ms: finished - ctx.start,
      first_change_at: iso(first),
      first_change_ms: first ? first - ctx.start : null,
      first_change_error: firstProbeError ?? null,
      complete: true,
    })
  } catch (error) {
    result.error = error.message
  } finally {
    clearInterval(monitor)
    try {
      await stop(ctx.child)
    } catch (error) {
      result.error = error.message
      result.complete = false
    }
    try {
      if (baseline) {
        const final = snapshot(root, index, baseline)
        const files = git(root, ['diff', '--no-renames', '--name-only', '-z', baseline, final])
        result.files_touched = files.split('\0').filter(Boolean)
        result.diff = 'changes.diff'
        await writeFile(
          path.join(dir, result.diff),
          git(root, ['diff', '--binary', '--no-ext-diff', baseline, final]),
        )
        if (request === 5) result.question_edited = Boolean(first || result.files_touched.length)
      }
      if (baseline && !signal.aborted) {
        const created = { 2: 'historia', 6: 'reservas' }[request]
        const pages = created ? ['/', `/${created}.html`] : ['/']
        for (const route of pages) {
          for (const width of [390, 1280]) {
            const name = route === '/' ? 'web' : created
            const shot = await captureFresh(
              () => chromium.launch({ headless: true }),
              `captura ${route} ${width}`,
              (fresh) => capture(fresh, new URL(route, server.url).href, width, dir, name),
              (error, attempt) =>
                result.capture_errors.push({ route, width, attempt, error: error.message }),
            )
            if (shot) result.screenshots.push(shot)
          }
        }
      }
    } finally {
      try {
        if (browser) await bounded('cerrar el navegador', browser.close(), 10_000)
      } catch (error) {
        result.capture_errors.push({ route: null, width: null, error: error.message })
      } finally {
        await server?.stop(true)
      }
    }
  }
  ctx.steps.sort((a, b) => a.started_at.localeCompare(b.started_at))
  result.gaps = result.finished_at
    ? gapsBetween(ctx.start, Date.parse(result.finished_at), ctx.activity, ctx.steps)
    : null
  await writeFile(path.join(dir, 'steps.json'), json(ctx.steps))
  return result
}
