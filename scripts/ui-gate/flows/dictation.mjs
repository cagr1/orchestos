// UX.3 — dictado con el motor real. El micrófono es un WAV que Chromium reproduce como dispositivo.
// ORCHESTOS_GATE_WHISPER = carpeta con `whisper-cli` y `ggml-small-q5_1.bin`.
import { spawnSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { run, writeGateRoles } from '../lib.mjs'

const voice = resolve('scripts/ui-gate/fixtures/dictation/factura-es.wav')
export const launchOptions = {
  args: [
    '--use-fake-device-for-media-stream',
    '--use-fake-ui-for-media-stream',
    `--use-file-for-fake-audio-capture=${voice}`,
  ],
}

export default async function dictation({
  page,
  api,
  step,
  shot,
  note,
  visible,
  hidden,
  cleanup,
  databasePath,
  dashboardPid,
  expectHttpError,
}) {
  const engine = process.env.ORCHESTOS_GATE_WHISPER
  if (!engine || !existsSync(join(engine, 'whisper-cli')))
    throw new Error('ORCHESTOS_GATE_WHISPER must point to whisper-cli and its model')
  const root = mkdtempSync(join(tmpdir(), 'orchestos-dictation-'))
  let projectId
  cleanup(async () => {
    if (projectId)
      await api(`/api/projects/${encodeURIComponent(projectId)}/purge`, { method: 'POST' })
    rmSync(root, { recursive: true, force: true })
  })
  writeFileSync(join(root, 'README.md'), '# Dictation\n')
  run('git', ['init', '-q'], root)
  run('bun', ['run', resolve('src/cli.ts'), 'init', root], process.cwd())
  writeGateRoles(root)
  projectId = ((await api('/api/projects')).data ?? []).find((item) => item.path === root)?.id
  if (!projectId) throw new Error('temporary project was not registered')

  const sends = []
  const external = []
  page.on('request', (request) => {
    const url = new URL(request.url())
    if (request.method() === 'POST' && url.pathname === '/api/chat') sends.push(request.url())
    if (
      /^https?:$/.test(url.protocol) &&
      url.hostname !== '127.0.0.1' &&
      url.hostname !== 'localhost'
    )
      external.push(request.url())
  })
  await page.addInitScript(() => {
    const original = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices)
    globalThis.gateMic = { mode: 'voice', tracks: [], calls: 0 }
    navigator.mediaDevices.getUserMedia = async (constraints) => {
      const mic = globalThis.gateMic
      mic.calls++
      if (mic.mode === 'denied') throw new DOMException('denied', 'NotAllowedError')
      let stream = await original(constraints)
      if (mic.mode === 'silence') {
        for (const track of stream.getTracks()) track.stop()
        const audio = new AudioContext()
        stream = audio.createMediaStreamDestination().stream
      }
      mic.tracks.push(...stream.getTracks())
      return stream
    }
  })
  const mic = (mode) =>
    page.evaluate((value) => {
      globalThis.gateMic.mode = value
    }, mode)
  const calls = () => page.evaluate(() => globalThis.gateMic.calls)
  const released = () =>
    page
      .waitForFunction(
        () => globalThis.gateMic.tracks.every((t) => t.readyState === 'ended'),
        null,
        { timeout: 5000 },
      )
      .then(
        () => true,
        () => false,
      )

  await page.reload({ waitUntil: 'domcontentloaded' })
  const input = page
    .locator('textarea[placeholder*="Message"], textarea[placeholder*="Loading"]')
    .first()
  const dictate = page.getByRole('button', { name: 'Dictate', exact: true }).first()
  const listening = page.getByText('Listening', { exact: true })
  const confirm = page.getByRole('button', { name: /^(Confirm|Finish)( dictation)?$/ }).first()
  const send = page.getByRole('button', { name: 'Send message', exact: true })

  const engines = () =>
    spawnSync('pgrep', ['-P', String(dashboardPid()), '-f', 'ggml-small'], { encoding: 'utf8' })
      .stdout.split('\n')
      .filter(Boolean).length
  const enginesReach = async (count) => {
    for (let i = 0; i < 30 && engines() !== count; i++) await page.waitForTimeout(100)
    return engines() === count
  }

  const dictatePhrase = async (label) => {
    await input.fill('Borrador ')
    await input.press('End')
    await dictate.click()
    await step(`${label}: Listening`, await visible(listening))
    await step(`${label}: send hidden`, !(await send.isVisible()))
    await page.waitForTimeout(2500)
    await shot(`${label}-listening`)
    await step(`${label}: one engine while speaking`, await enginesReach(1), String(engines()))
    const confirmed = Date.now()
    await confirm.click()
    await step(`${label}: Transcribing`, await visible(page.getByText('Transcribing'), 3000))
    const inserted = await page
      .waitForFunction(
        (el) => /n[uú]mero de factura/i.test(el.value),
        await input.elementHandle(),
        { timeout: 20_000 },
      )
      .then(
        () => true,
        () => false,
      )
    note(`${label}: text after ${Date.now() - confirmed} ms`)
    await step(`${label}: engine closed after`, await enginesReach(0), String(engines()))
    await step(`${label}: text inserted`, inserted, await input.inputValue())
    await step(`${label}: draft kept`, (await input.inputValue()).startsWith('Borrador '))
    await step(`${label}: tracks ended`, await released())
    await shot(`${label}-inserted`)
    await page.keyboard.press('ControlOrMeta+z')
    await step(
      `${label}: one undo`,
      (await input.inputValue()).trim() === 'Borrador',
      await input.inputValue(),
    )
  }

  await step('microphone in Chat', await visible(dictate))
  await dictate.click()
  await step(
    'Setup before permission',
    (await visible(page.getByText('Setup').first())) && (await calls()) === 0,
  )
  await shot('setup')
  await page.keyboard.press('Escape')

  const target = join(dirname(databasePath), 'whisper')
  mkdirSync(target, { recursive: true })
  for (const file of readdirSync(engine))
    if (!existsSync(join(target, file))) symlinkSync(join(engine, file), join(target, file))
  await step('engine ready', (await api('/api/dictation')).ready === true)

  await dictatePhrase('chat')

  await input.fill('No me borres')
  await dictate.click()
  await visible(listening)
  await page.keyboard.press('Escape')
  await step('Escape cancels', await hidden(listening, 3000))
  await step('Escape keeps draft', (await input.inputValue()) === 'No me borres')
  await step('Escape ends tracks', await released())
  await dictate.click()
  await visible(listening)
  await step('engine open before cancel', await enginesReach(1), String(engines()))
  await page.keyboard.press('Escape')
  await step('cancel closes the engine', await enginesReach(0), String(engines()))

  expectHttpError(/\/api\/dictation/)
  await mic('silence')
  await dictate.click()
  await page.waitForTimeout(1500)
  await shot('silence')
  if (await confirm.isVisible()) await confirm.click()
  await step('silence says so', await visible(page.getByText(/no speech/i).first()))
  await step('silence keeps draft', (await input.inputValue()) === 'No me borres')

  await mic('denied')
  await dictate.click()
  await step(
    'denied says so',
    await visible(page.getByText(/microphone|permission|denied|blocked/i).first()),
  )
  await step(
    'keyboard works after denial',
    (await input.fill('sigo').then(() => input.inputValue())) === 'sigo',
  )
  await shot('denied')
  await mic('voice')

  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.setViewportSize({ width: 480, height: 900 })
  await dictate.click()
  await step('compact + reduced motion', await visible(confirm))
  await shot('compact')
  await page.keyboard.press('Escape')
  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.emulateMedia({ reducedMotion: 'no-preference' })

  await page.getByRole('button', { name: 'Dev', exact: true }).click()
  await page.getByRole('button', { name: basename(root), exact: true }).click()
  await visible(dictate)
  await dictatePhrase('dev')

  await dictate.click()
  await visible(listening)
  await page.getByRole('button', { name: 'Chat', exact: true }).click()
  await step('leaving the view ends tracks', await released())
  await page.waitForTimeout(1500)
  await step('no late text', !/factura/i.test(await input.inputValue()), await input.inputValue())

  // Enter durante una subida deja el envío en espera: lo dictado no puede salir con él.
  await input.fill('Pendiente')
  let finishUpload
  const uploadHeld = new Promise((done) => {
    finishUpload = done
  })
  await page.route('**/api/chat/upload', async (route) => {
    await uploadHeld
    await route.continue()
  })
  await page
    .locator('input[type="file"]')
    .first()
    .setInputFiles({ name: 'nota.txt', mimeType: 'text/plain', buffer: Buffer.from('nota') })
  await input.press('Enter')
  await dictate.click()
  await visible(listening)
  await page.waitForTimeout(2500)
  await confirm.click()
  await page.waitForFunction((el) => /factura/i.test(el.value), await input.elementHandle())
  const uploaded = page.waitForResponse((response) => response.url().includes('/api/chat/upload'))
  finishUpload()
  await uploaded
  await page.waitForTimeout(1000)
  await step('pending send never takes the dictation', sends.length === 0, sends.join())

  const headers = { 'x-orchestos-project-id': projectId, 'Content-Type': 'application/json' }
  for (const title of ['Sesion A', 'Sesion B']) {
    const created = await api('/api/chat/sessions', {
      method: 'POST',
      headers,
      body: JSON.stringify({ projectId, title }),
    })
    if (!created.ok) throw new Error(JSON.stringify(created))
  }
  await input.fill('')
  await dictate.click()
  await visible(listening)
  await step('engine open before reload', await enginesReach(1), String(engines()))
  await page.reload({ waitUntil: 'domcontentloaded' })
  await step('reload closes the engine', await enginesReach(0), String(engines()))
  await page.getByRole('button', { name: 'Dev', exact: true }).click()
  if (!(await visible(page.getByText('Sesion A'), 3000)))
    await page.getByRole('button', { name: basename(root), exact: true }).click()
  await page.getByText('Sesion A').first().click()
  const box = page.locator('textarea[placeholder*="Message"]:visible').first()
  const micButton = page.locator('button[aria-label="Dictate"]:visible').first()

  await micButton.click()
  await visible(listening)
  await page.evaluate(() => {
    for (const track of globalThis.gateMic.tracks) track.dispatchEvent(new Event('ended'))
  })
  await step('lost device says so', await visible(page.getByText('Mic lost')))
  await step('lost device ends tracks', await released())
  await page.keyboard.press('Escape')

  let answered = false
  await page.route('**/api/dictation?*', async (route) => {
    const response = await route.fetch().catch(() => null)
    await new Promise((done) => setTimeout(done, 1500))
    answered = true
    if (response) await route.fulfill({ response }).catch(() => {})
  })
  await micButton.click()
  await visible(listening)
  await page.waitForTimeout(2500)
  await page.locator('button[aria-label="Confirm dictation"]:visible').click()
  await visible(page.getByText('Transcribing'))
  await page.getByText('Sesion B').first().click()
  const deadline = Date.now() + 10_000
  while (!answered && Date.now() < deadline) await page.waitForTimeout(100)
  await page.waitForTimeout(500)
  await step('late text ignored in the new session', answered && (await box.inputValue()) === '')
  await page.getByText('Sesion A').first().click()
  await step('late text ignored in the old session', (await box.inputValue()) === '')
  await shot('session-switch')

  await step('zero sends', sends.length === 0, sends.join())
  await step('no external traffic', external.length === 0, external.join())
  note(`getUserMedia calls: ${await calls()}`)
}
