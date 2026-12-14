// Gate en vivo USO.92: la salida de un update fallido sigue visible tras recargar la página. Dashboard real, HOME
// temporal y un Codex de prueba instalado "por npm" cuyo `npm` falla de verdad. Uso: node scripts/live/uso92-update-salida.mjs <out>
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import {
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { createRequire } from 'node:module'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'

const repo = process.cwd()
const out = path.resolve(process.argv[2] ?? path.join(tmpdir(), 'uso92-live'))
const { chromium } = createRequire(path.join(repo, 'package.json'))('playwright')
const tmp = mkdtempSync(path.join(tmpdir(), 'uso92-live-'))
const prefix = path.join(tmp, 'npm-prefix')
const pkgBin = path.join(prefix, 'lib/node_modules/@openai/codex/bin')
const token = randomBytes(32).toString('hex')
const evidence = {}
let dash
let browser
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const freePort = () =>
  new Promise((resolve) => {
    const server = createServer().listen(0, '127.0.0.1', () => {
      const { port } = server.address()
      server.close(() => resolve(port))
    })
  })

try {
  mkdirSync(out, { recursive: true })
  mkdirSync(pkgBin, { recursive: true })
  mkdirSync(path.join(prefix, 'bin'))
  writeFileSync(
    path.join(pkgBin, 'codex'),
    '#!/bin/sh\ncase "$1" in\n--version) echo "codex-cli 0.0.1";;\nlogin) echo "Logged in";;\nesac\n',
    { mode: 0o755 },
  )
  symlinkSync(path.join(pkgBin, 'codex'), path.join(prefix, 'bin/codex'))
  writeFileSync(
    path.join(prefix, 'bin/npm'),
    '#!/bin/sh\necho "npm ERR! code EACCES (uso92 fixture)" >&2\nexit 243\n',
    { mode: 0o755 },
  )
  const codex = path.join(prefix, 'bin/codex')
  const preload = path.join(tmp, 'probe.ts')
  // Solo el descubrimiento apunta al Codex de prueba; detección, update y su fallo son los reales.
  writeFileSync(
    preload,
    `import { systemCliDiscoveryProbe } from ${JSON.stringify(path.join(repo, 'src/run/executors/cli-discovery.ts'))}
import { systemCliHealthProbe } from ${JSON.stringify(path.join(repo, 'src/run/executors/cli-health.ts'))}
const which = (binary) => binary === 'codex' ? ${JSON.stringify(codex)} : null
Object.assign(systemCliDiscoveryProbe, { loginPath: () => null, which })
Object.assign(systemCliHealthProbe, { loginPath: () => null, which })
`,
  )
  const port = await freePort()
  const base = `http://127.0.0.1:${port}`
  const log = openSync(path.join(tmp, 'dashboard.log'), 'a')
  dash = spawn(
    'bun',
    [`--preload=${preload}`, 'run', 'src/cli.ts', 'dashboard', '--port', String(port)],
    {
      cwd: repo,
      env: {
        ...process.env,
        ORCHESTOS_HOME: path.join(tmp, 'home'),
        ORCHESTOS_DASHBOARD_TOKEN: token,
        ORCHESTOS_CLAUDE_USAGE_LIVE: '0',
      },
      detached: true,
      stdio: ['ignore', log, log],
    },
  )
  for (let i = 0; ; i++) {
    const ok = await fetch(`${base}/api/health`, { headers: { 'x-orchestos-token': token } }).then(
      (r) => r.ok,
      () => false,
    )
    if (ok) break
    if (i > 60 || dash.exitCode !== null) throw new Error('dashboard did not start')
    await sleep(500)
  }
  browser = await chromium.launch({ headless: true })
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
  await page.goto(`${base}/#t=${token}`, { waitUntil: 'domcontentloaded' })
  const entry = page.locator('[data-cli-updates-entry]')
  await entry.waitFor({ timeout: 60_000 })
  await entry.click()
  const row = page.locator('[data-cli-update-row="codex"]')
  await row.getByRole('button', { name: 'Update', exact: true }).click()
  const result = row.locator('[data-cli-update-result="error"]')
  await result.waitFor({ timeout: 60_000 })
  evidence.firstText = (await result.innerText()).trim()
  await page.reload({ waitUntil: 'domcontentloaded' })
  await entry.waitFor({ timeout: 60_000 })
  await entry.click()
  await result.waitFor({ timeout: 10_000 })
  await result.locator('summary').click()
  evidence.afterReload = (await result.innerText()).trim()
  await page
    .locator('[data-cli-update-row="codex"]')
    .screenshot({ path: path.join(out, 'after-reload.png') })
  await page.screenshot({ path: path.join(out, 'page.png') })
  evidence.ok = /EACCES \(uso92 fixture\)/.test(evidence.afterReload)
  if (!evidence.ok) process.exitCode = 1
} catch (error) {
  evidence.ok = false
  evidence.error = String(error)
  try {
    evidence.log = readFileSync(path.join(tmp, 'dashboard.log'), 'utf8').slice(-2000)
  } catch {}
  process.exitCode = 1
} finally {
  await browser?.close()
  if (dash?.pid && dash.exitCode === null) process.kill(-dash.pid, 'SIGTERM')
  await sleep(500)
  rmSync(tmp, { recursive: true, force: true })
  writeFileSync(path.join(out, 'result.json'), JSON.stringify(evidence, null, 2))
  console.log(JSON.stringify(evidence, null, 2))
}
