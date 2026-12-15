#!/usr/bin/env node

import { execFileSync, spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright'
import {
  cleanOldUiGateDirs,
  describeFlowError,
  formatResult,
  lintFlowSource,
  stripAnsi,
} from './lib.mjs'

const dashboardToken = randomBytes(32).toString('hex')
const tokenHeaders = { 'x-orchestos-token': dashboardToken }

const flows = process.argv.slice(2)
const idleGate = flows.includes('chat-timeout')
if (idleGate) {
  if (flows.length !== 1) throw new Error('chat-timeout runs alone with its fake CLI')
  process.env.ORCHESTOS_IDLE_WARN_MS = '3000'
  process.env.ORCHESTOS_IDLE_RECOVER_MS = '9500'
}
const cleanedRunDirs = cleanOldUiGateDirs(os.tmpdir(), Date.now(), 24 * 60 * 60 * 1000)
if (cleanedRunDirs > 0) process.stdout.write(`cleaned ${cleanedRunDirs} old ui-gate dirs\n`)
const runDir = path.join(os.tmpdir(), `ui-gate-${process.pid}`)
const home = process.env.ORCHESTOS_GATE_EVIDENCE_HOME || path.join(runDir, 'home')
const databasePath = path.join(home, '.orchestos', 'db.sqlite')
const captureDir = path.join(runDir, 'gate-captures')
const statuslineHome = path.join(runDir, 'claude-statusline-home')
const dashboardLog = path.join(runDir, 'dashboard.log')
const idleBin = path.join(runDir, 'idle-bin')
let dashboard
let dashboardLogFd
let cleaning = false
const pendingCleanups = []
const results = []

function stdout(line) {
  process.stdout.write(`${line}\n`)
}

async function freePort() {
  return await new Promise((resolve, reject) => {
    const server = net.createServer()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address()
      server.close(() => resolve(port))
    })
  })
}

// R.8.4 — el arranque vive en una función para que `ctx.restartDashboard()` lo repita
// con el mismo ORCHESTOS_HOME, puerto y log.
function startDashboard(port) {
  dashboard = spawn(
    'bun',
    [
      'run',
      ...(flows.includes('skills-library')
        ? ['--preload', './scripts/ui-gate/skills-library-probe.ts']
        : []),
      'src/cli.ts',
      'dashboard',
      '--port',
      String(port),
    ],
    {
      cwd: process.cwd(),
      env: {
        ...process.env,
        ...(idleGate
          ? {
              PATH: `${idleBin}${path.delimiter}${process.env.PATH}`,
              ORCHESTOS_CLI_SEARCH_PATH: '1',
            }
          : {}),
        ORCHESTOS_HOME: home,
        ORCHESTOS_DASHBOARD_TOKEN: dashboardToken,
        ORCHESTOS_GATE_CAPTURE_DIR: captureDir,
        ORCHESTOS_CLAUDE_STATUSLINE_HOME: statuslineHome,
        ORCHESTOS_CLAUDE_USAGE_LIVE: '0',
        ORCHESTOS_OPENROUTER_TEST_URL: 'http://127.0.0.1:9/',
        ORCHESTOS_TEST_PROJECT_CLONE_FILE: '1',
      },
      stdio: ['ignore', dashboardLogFd, dashboardLogFd],
    },
  )
}

// `whileStopped` corre con el dashboard ya detenido y antes de volver a levantarlo: permite
// modelar "el runner murió junto con el dashboard" sin que el callback `exited` del
// dashboard viejo alcance a reportar.
async function restartDashboard(base, port, whileStopped) {
  await killDashboard()
  if (whileStopped) await whileStopped()
  startDashboard(port)
  if (!(await waitForHealth(base)))
    throw new Error('dashboard did not become healthy after restart')
}

async function killDashboard() {
  if (!dashboard || dashboard.killed) return
  try {
    process.kill(dashboard.pid, 'SIGTERM')
  } catch (error) {
    if (error.code !== 'ESRCH') throw error
    return
  }
  const deadline = Date.now() + 3000
  while (dashboard.exitCode === null && Date.now() < deadline) await delay(50)
  if (dashboard.exitCode === null) {
    try {
      process.kill(dashboard.pid, 'SIGKILL')
    } catch (error) {
      if (error.code !== 'ESRCH') throw error
    }
  }
}

async function cleanup() {
  if (cleaning) return
  cleaning = true
  try {
    await killDashboard()
  } finally {
    if (dashboardLogFd !== undefined) {
      fs.closeSync(dashboardLogFd)
      dashboardLogFd = undefined
    }
  }
}

process.on('exit', () => {
  if (dashboard && dashboard.exitCode === null) {
    try {
      process.kill(dashboard.pid, 'SIGKILL')
    } catch {}
  }
  if (dashboardLogFd !== undefined) {
    try {
      fs.closeSync(dashboardLogFd)
    } catch {}
  }
})
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, async () => {
    for (const cleanupFn of pendingCleanups.splice(0).reverse()) {
      try {
        await cleanupFn()
      } catch (error) {
        process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`)
      }
    }
    await cleanup()
    process.exit(1)
  })
}

async function removeOrphanedUiProjects(base) {
  const response = await fetch(`${base}/api/projects`, { headers: tokenHeaders })
  if (!response.ok) return
  const projects = await response.json()
  const tempRoot = path.resolve(os.tmpdir())
  const prefix = `${tempRoot}${path.sep}orchestos-ui-`
  for (const project of Array.isArray(projects) ? projects : []) {
    const projectPath = typeof project.path === 'string' ? path.resolve(project.path) : ''
    if (!projectPath.startsWith(prefix)) continue
    await fetch(`${base}/api/projects/${encodeURIComponent(project.id)}/purge`, {
      method: 'POST',
      headers: tokenHeaders,
    })
    await fsp.rm(projectPath, { recursive: true, force: true })
  }
}

async function waitForHealth(base) {
  const deadline = Date.now() + 30_000
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${base}/api/health`, { headers: tokenHeaders })
      if (response.status === 200) return true
    } catch {}
    await delay(250)
  }
  return false
}

async function preserveCodexHome(base) {
  const response = await fetch(`${base}/api/projects`, { headers: tokenHeaders })
  if (!response.ok) throw new Error(`projects returned HTTP ${response.status}`)
  const projects = await response.json()
  const prefix = `${path.resolve(os.tmpdir())}${path.sep}orchestos-ui-`
  const homes = [
    {
      source: path.join(process.env.ORCHESTOS_HOME, '.orchestos', 'general-chat'),
      name: 'general-chat',
    },
  ]
  for (const project of Array.isArray(projects) ? projects : []) {
    if (typeof project.path !== 'string' || !path.resolve(project.path).startsWith(prefix)) continue
    homes.push({
      source: path.join(project.path, '.orchestos', 'agent-home', 'codex'),
      name: project.id,
    })
  }
  for (const { source: codexHome, name } of homes) {
    for (const directory of ['log', 'sessions']) {
      const source = path.join(codexHome, directory)
      try {
        await fsp.access(source)
      } catch (error) {
        if (error.code === 'ENOENT') continue
        throw error
      }
      await fsp.cp(source, path.join(runDir, 'codex-home', name, directory), { recursive: true })
    }
  }
}

async function runFlow(name, base, port) {
  const result = { flujo: name, pass: false, steps: [], notes: [], errores: [], capturas: [] }
  let secondaryRejections = 0
  const onUnhandledRejection = (error) => {
    const message = describeFlowError(error)
    const secondary = /\b(?:Target )?(?:page|context|browser) has been closed\b/i.test(message)
    result.errores.push(`unhandledRejection${secondary ? ' (secondary)' : ''}: ${message}`)
    if (secondary) secondaryRejections++
    else result.pass = false
  }
  process.on('unhandledRejection', onUnhandledRejection)
  const sourcePath = path.resolve('scripts/ui-gate/flows', `${name}.mjs`)
  let browser
  let page
  let cleanups = []
  try {
    const source = await fsp.readFile(sourcePath, 'utf8')
    const lintError = lintFlowSource(source)
    if (lintError) {
      result.steps.push({ nombre: 'lint', ok: false, detalle: lintError })
      return result
    }

    const flow = await import(`${pathToFileURL(sourcePath).href}?run=${process.pid}-${Date.now()}`)
    browser = await chromium.launch()
    page = await browser.newPage({ viewport: { width: 1440, height: 1000 } })
    const expectedHttpErrors = []
    const unexpectedErrors = []
    cleanups = []
    page.on('pageerror', (error) => unexpectedErrors.push(`pageerror: ${error.message}`))
    page.on('response', (response) => {
      if (response.status() < 400 || !response.url().includes('/api/')) return
      if (!expectedHttpErrors.some((pattern) => pattern.test(response.url()))) {
        unexpectedErrors.push(`HTTP ${response.status()}: ${response.url()}`)
      }
    })

    const ctx = {
      page,
      base,
      runDir,
      databasePath,
      restartDashboard: (whileStopped) => restartDashboard(base, port, whileStopped),
      // PID of this gate's dashboard: lets a flow tell its own children from another dashboard's.
      dashboardPid: () => dashboard?.pid,
      captureDir,
      statuslineHome,
      api: async (apiPath, init = {}) => {
        const response = await fetch(`${base}${apiPath}`, {
          ...init,
          headers: {
            ...(init.headers || {}),
            ...tokenHeaders,
            Origin: base,
            Accept: 'application/json',
          },
        })
        const text = await response.text()
        let data = null
        try {
          data = text ? JSON.parse(text) : null
        } catch {
          data = text
        }
        return { ...data, data, ok: response.ok, status: response.status }
      },
      // Waits for a locator to become visible without letting a timeout fail the flow.
      visible: async (locator, timeoutMs = 15_000) => {
        try {
          await locator.first().waitFor({ state: 'visible', timeout: timeoutMs })
          return true
        } catch {
          return false
        }
      },
      // Waits for a locator to become hidden without letting a timeout fail the flow.
      hidden: async (locator, timeoutMs = 15_000) => {
        try {
          await locator.first().waitFor({ state: 'hidden', timeout: timeoutMs })
          return true
        } catch {
          return false
        }
      },
      step: async (stepName, condition, detail = '') => {
        const ok = Boolean(condition)
        result.steps.push({ nombre: stepName, ok, detalle: detail || (ok ? 'ok' : 'failed') })
        return ok
      },
      // R.8.6 — diagnóstico: queda en result.json y en stdout, no cuenta en el N/N.
      note: (noteName, detail = '') => {
        result.notes.push({ nombre: noteName, detalle: detail })
        stdout(`NOTE ${name}: ${noteName}: ${detail}`)
      },
      shot: async (shotName, options = {}) => {
        const shotDir = path.join(runDir, name)
        await fsp.mkdir(shotDir, { recursive: true })
        const shotPath = path.join(shotDir, `${shotName}.png`)
        // Let the 150 ms tab transitions settle before recording visual evidence.
        await page.waitForTimeout(300)
        await page.screenshot({ path: shotPath, ...options })
        result.capturas.push(shotPath)
      },
      cleanup: (fn) => {
        cleanups.push(fn)
        pendingCleanups.push(fn)
      },
      consoleErrors: () => [...unexpectedErrors],
      expectHttpError: (pattern) =>
        expectedHttpErrors.push(pattern instanceof RegExp ? pattern : new RegExp(pattern)),
    }

    await page.goto(`${base}/#t=${dashboardToken}`, { waitUntil: 'domcontentloaded' })
    await flow.default(ctx)
    result.errores.push(...unexpectedErrors)
    result.pass = result.steps.every((step) => step.ok) && result.errores.length === 0
  } catch (error) {
    const errorMessage = stripAnsi(error instanceof Error ? error.message : String(error))
    result.errores.push(describeFlowError(error))
    result.errorDetalle = errorMessage
    result.pass = false
    if (page) {
      try {
        const shotDir = path.join(runDir, name)
        await fsp.mkdir(shotDir, { recursive: true })
        const shotPath = path.join(shotDir, 'failure.png')
        await page.screenshot({ path: shotPath, fullPage: true, timeout: 5000 })
        result.capturas.push(shotPath)
      } catch (shotError) {
        result.notes.push({
          nombre: 'failure-shot',
          detalle: shotError instanceof Error ? shotError.message : String(shotError),
        })
      }
    }
  } finally {
    // Preserve Codex's own diagnostics before the flow removes its temporary project.
    if (!result.pass) {
      try {
        await preserveCodexHome(base)
      } catch (error) {
        result.errores.push(
          `Codex evidence copy failed: ${error instanceof Error ? error.message : String(error)}`,
        )
      }
    }
    if (process.env.ORCHESTOS_GATE_EVIDENCE_HOME) {
      try {
        const databasePathLiteral = JSON.stringify(databasePath)
        execFileSync(
          'bun',
          [
            '-e',
            `import { Database } from 'bun:sqlite'; const db = new Database(${databasePathLiteral}); try { db.run('UPDATE runs SET project_id = NULL WHERE project_id IS NOT NULL') } finally { db.close() }`,
          ],
          { stdio: 'pipe' },
        )
      } catch (error) {
        result.errores.push(
          `run evidence detach failed: ${error instanceof Error ? error.message : String(error)}`,
        )
        result.pass = false
      }
    }
    for (const cleanupFn of cleanups.reverse()) {
      try {
        await cleanupFn()
      } catch (error) {
        result.errores.push(error instanceof Error ? error.message : String(error))
        result.pass = false
      }
      const index = pendingCleanups.indexOf(cleanupFn)
      if (index >= 0) pendingCleanups.splice(index, 1)
    }
    try {
      if (browser) await browser.close()
    } catch (error) {
      result.errores.push(describeFlowError(error))
    } finally {
      // Node emits orphaned waitForResponse rejections on the next event-loop turn.
      await delay(0)
      process.off('unhandledRejection', onUnhandledRejection)
    }
    result.pass =
      result.steps.every((step) => step.ok) && result.errores.length === secondaryRejections
  }
  return result
}

async function main() {
  if (flows.length === 0) {
    process.stderr.write('Usage: node scripts/ui-gate/run.mjs <flujo> [<flujo>...]\n')
    process.exitCode = 2
    return
  }

  const build = spawn('bun', ['run', 'build:app'], { cwd: process.cwd(), stdio: 'inherit' })
  const buildExitCode = await new Promise((resolve, reject) => {
    build.once('error', reject)
    build.once('exit', (code) => resolve(code ?? 1))
  })
  if (buildExitCode !== 0) {
    process.stderr.write(`Frontend build failed with exit code ${buildExitCode}\n`)
    process.exitCode = Number(buildExitCode)
    return
  }

  await fsp.mkdir(runDir, { recursive: true })
  await fsp.mkdir(home, { recursive: true })
  process.env.ORCHESTOS_HOME = home
  await fsp.mkdir(statuslineHome, { recursive: true })
  if (idleGate) {
    await fsp.mkdir(idleBin, { recursive: true })
    const fixture = path.resolve('scripts/ui-gate/fixtures/idle-codex.mjs')
    await fsp.writeFile(path.join(idleBin, 'codex'), `#!/bin/sh\nexec node "${fixture}" "$@"\n`, {
      mode: 0o755,
    })
  }
  const port = await freePort()
  dashboardLogFd = fs.openSync(dashboardLog, 'a')
  startDashboard(port)
  const base = `http://127.0.0.1:${port}`
  if (!(await waitForHealth(base))) {
    results.push({
      flujo: 'boot',
      pass: false,
      steps: [{ nombre: 'boot', ok: false, detalle: 'health timeout' }],
      errores: [],
      capturas: [],
    })
    stdout('FAIL boot: health timeout')
  } else {
    const actualDatabasePath = await fsp.realpath(databasePath)
    const actualHome = await fsp.realpath(home)
    if (!actualDatabasePath.startsWith(`${actualHome}${path.sep}`)) {
      throw new Error(`dashboard database escaped home: ${actualDatabasePath}`)
    }
    try {
      await removeOrphanedUiProjects(base)
    } catch (error) {
      stdout(`WARN orphan cleanup: ${error instanceof Error ? error.message : String(error)}`)
    }
    for (const name of flows) {
      const result = await runFlow(name, base, port)
      results.push(result)
      stdout(formatResult(result))
    }
  }
  await cleanup()
  const evidencePath = path.join(runDir, 'result.json')
  await fsp.writeFile(evidencePath, JSON.stringify(results, null, 2))
  stdout(`EVIDENCE ${evidencePath}`)
  process.exitCode =
    results.length === flows.length && results.every((result) => result.pass) ? 0 : 1
}

main().catch(async (error) => {
  const detail = error instanceof Error ? error.stack : String(error)
  results.push({
    flujo: 'runner',
    pass: false,
    steps: [],
    errores: [describeFlowError(error)],
    errorDetalle: detail,
    capturas: [],
  })
  try {
    await cleanup()
  } finally {
    await fsp.mkdir(runDir, { recursive: true })
    const evidencePath = path.join(runDir, 'result.json')
    await fsp.writeFile(evidencePath, JSON.stringify(results, null, 2))
    stdout(`EVIDENCE ${evidencePath}`)
  }
  process.stderr.write(`${detail}\n`)
  process.exitCode = 1
})
