/** WIN.11: a real chat with the local Ollama model through the dashboard, in an isolated home. */
import { spawn, spawnSync } from 'node:child_process'
import { setTimeout as delay } from 'node:timers/promises'
import { chromium } from 'playwright'

const base = 'http://127.0.0.1:4301'
const env = { ...process.env, ORCHESTOS_DASHBOARD_TOKEN: 'win11' }
const args = ['run', 'src/cli.ts', 'dashboard', '--port', '4301', '--no-open']
const dashboard = spawn('bun', args, { env, stdio: 'ignore' })
let browser
let failed = true
try {
  for (let i = 0; i < 60; i++) {
    if (await fetch(base).catch(() => null)) break
    await delay(500)
  }
  browser = await chromium.launch()
  const page = await browser.newPage()
  await page.goto(base)
  await page.getByRole('button', { name: 'Chat', exact: true }).click()
  await page.getByRole('button', { name: 'New chat', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await dialog
    .getByRole('button', { name: /ollama/i })
    .first()
    .click()
  await dialog.getByRole('button', { name: 'Start Chat', exact: true }).click()
  await page.getByRole('button', { name: 'I write code', exact: true }).click()
  await delay(1500)
  const settled = page.locator('[data-settled="completed"]')
  const send = async (text) => {
    const before = await settled.count()
    const composer = page.locator('textarea:visible').last()
    await composer.fill(text)
    await composer.press('Enter')
    await settled.nth(before).waitFor({ timeout: 90_000 })
    return (await settled.nth(before).innerText()).replace(/\s+/g, ' ')
  }
  console.log(await send('Recuerda la palabra LIMON. Responde solo: LISTO'))
  const answer = await send('¿Qué palabra te pedí recordar?')
  console.log(answer)
  failed = !/LIM[OÓ]N/i.test(answer)
} finally {
  await browser?.close()
  if (process.platform === 'win32')
    spawnSync('taskkill', ['/PID', String(dashboard.pid), '/T', '/F'])
  else dashboard.kill()
}
process.exit(failed ? 1 : 0)
