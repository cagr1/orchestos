// Prueba en vivo de VIS.1: Preview arranca el dev server del proyecto solo. Uso: node run.mjs <repo> <out>
import { execFileSync, spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdirSync, mkdtempSync, openSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'

const [repo, out] = process.argv.slice(2)
const { chromium } = createRequire(path.join(repo, 'package.json'))('playwright')
mkdirSync(out, { recursive: true })
const tmp = mkdtempSync(path.join(tmpdir(), 'vis23-'))
const home = path.join(tmp, 'home')
const root = path.join(tmp, 'vis23-proj')
mkdirSync(root, { recursive: true })
writeFileSync(
  path.join(root, 'package.json'),
  JSON.stringify(
    {
      name: 'vis1',
      private: true,
      type: 'module',
      scripts: { dev: 'vite' },
      devDependencies: { vite: '^5.4.0' },
    },
    null,
    2,
  ),
)
writeFileSync(
  path.join(root, 'index.html'),
  '<!doctype html><html><head><title>t</title></head><body style="font-family:sans-serif;padding:40px"><h1 class="hero w-[18px]">VIS.2.3 live</h1><button class="cta">Order now</button></body></html>\n',
)
const git = (...a) => execFileSync('git', ['-C', root, ...a], { stdio: 'pipe' })
git('init', '-q', '-b', 'main')
git('add', '.')
git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'init')
const env = { ...process.env, ORCHESTOS_HOME: home, ORCHESTOS_CLAUDE_USAGE_LIVE: '0' }
execFileSync(
  'bun',
  [
    '-e',
    'import { runMigrations } from "./src/db/migrate.ts"; import { ensureProject } from "./src/projects/ensure.ts"; runMigrations(); await ensureProject(process.argv[1])',
    root,
  ],
  { cwd: repo, env, stdio: 'pipe' },
)
const port = await new Promise((r) => {
  const s = createServer()
  s.listen(0, () => {
    const p = s.address().port
    s.close(() => r(p))
  })
})
const token = randomBytes(32).toString('hex')
const base = `http://127.0.0.1:${port}`
const log = openSync(path.join(out, 'dashboard.log'), 'a')
const dash = spawn('bun', ['run', 'src/cli.ts', 'dashboard', '--port', String(port)], {
  cwd: repo,
  env: { ...env, ORCHESTOS_DASHBOARD_TOKEN: token },
  detached: true,
  stdio: ['ignore', log, log],
})
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
let browser
const result = {}
try {
  for (let i = 0; i < 60; i++) {
    try {
      if ((await fetch(`${base}/api/health`, { headers: { 'x-orchestos-token': token } })).ok) break
    } catch {}
    await sleep(500)
  }
  browser = await chromium.launch({ headless: true })
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  const posts = []
  page.on('request', (req) => {
    if (req.method() === 'POST' && req.url().includes('/api/dev-processes'))
      posts.push(req.postData())
  })
  await page.goto(`${base}/#t=${token}`, { waitUntil: 'domcontentloaded' })
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.getByRole('button', { name: 'Dev', exact: true }).click()
  const pb = page.getByRole('button', { name: path.basename(root), exact: true })
  await pb.click()
  await pb.hover()
  await pb.locator('..').getByRole('button', { name: 'Launch new agent', exact: true }).click()
  await page
    .getByRole('dialog', { name: 'Launch agent' })
    .locator('[role="option"][aria-selected="true"][aria-disabled="false"]')
    .click()
  const composer = page.locator('textarea:visible[placeholder^="Message "]')
  await composer.waitFor()
  await page.getByRole('button', { name: 'Browser', exact: true }).click()
  const frame = page.frameLocator('iframe[title="Preview"]')
  await frame.getByText('VIS.2.3 live').waitFor({ timeout: 120_000 })
  result.iframeSrc = await page.locator('iframe[title="Preview"]').getAttribute('src')
  result.urlInput = await page
    .locator('input[value^="http"]')
    .first()
    .inputValue()
    .catch(() => null)
  await page.getByRole('button', { name: 'Select element' }).click()
  await sleep(500)
  const iframeBox = await page.locator('iframe[title="Preview"]').boundingBox()
  const h1 = await frame.locator('h1').boundingBox()
  await page.mouse.move(h1.x + 20, h1.y + 10)
  await sleep(400)
  await page.screenshot({ path: path.join(out, 'hover.png') })
  await frame.locator('h1').click()
  await frame.locator('button.cta').click()
  await sleep(500)
  await sleep(2500)
  result.trayRows = await page.locator('input[placeholder="What to change"]').count()
  result.trayThumbs = await page.locator('section img[src^="data:image/png"]').count()
  const shots = await page
    .locator('section img[src^="data:image/png"]')
    .evaluateAll((els) => els.map((e) => e.src))
  shots.forEach((src, i) =>
    writeFileSync(path.join(out, `element-${i + 1}.png`), Buffer.from(src.split(',')[1], 'base64')),
  )
  await page.getByLabel('Feedback 1').fill('Make the title bigger')
  await page.screenshot({ path: path.join(out, 'tray.png') })
  await page.getByRole('button', { name: 'Add to chat' }).click()
  await sleep(500)
  result.composer = await composer.inputValue()
  result.attachments = await page
    .locator('[data-attachment-name]')
    .evaluateAll((els) =>
      els.map((e) => [
        e.getAttribute('data-attachment-name'),
        e.getAttribute('data-attachment-status'),
      ]),
    )
  result.composerFocused = await composer.evaluate((el) => el === document.activeElement)
  await page.screenshot({ path: path.join(out, 'composer.png') })
  writeFileSync(
    path.join(root, 'index.html'),
    '<!doctype html><html><head><title>t</title></head><body style="font-family:sans-serif;padding:40px"><h1 class="hero">VIS.2.2 HMR works</h1></body></html>\n',
  )
  await frame.getByText('VIS.2.2 HMR works').waitFor({ timeout: 20_000 })
  result.hmr = true
  await page.screenshot({ path: path.join(out, 'hmr.png') })
} catch (e) {
  result.error = String(e)
  await browser
    ?.contexts()[0]
    ?.pages()[0]
    ?.screenshot({ path: path.join(out, 'error.png') })
    .catch(() => {})
} finally {
  writeFileSync(path.join(out, 'result.json'), JSON.stringify(result, null, 2))
  console.log(JSON.stringify(result))
  await browser?.close()
  try {
    process.kill(-dash.pid, 'SIGTERM')
  } catch {}
  await sleep(2000)
  try {
    execFileSync('pkill', ['-f', tmp])
  } catch {}
  console.log('tmp', tmp)
}
