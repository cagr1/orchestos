import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { knownTurnIds, waitTurnSettled } from '../lib.mjs'

export default async function chatRewind({ page, api, step, shot, cleanup, restartDashboard }) {
  const root = mkdtempSync(join(tmpdir(), 'orchestos-rewind-'))
  const capture = join(root, 'inputs.json')
  const preload = join(root, 'probe.ts')
  writeFileSync(
    preload,
    `
import { readFileSync, writeFileSync } from 'node:fs'
import { cliChatAdapterFor } from ${JSON.stringify(resolve('src/run/executors/chat-adapters.ts'))}
import { readCliModelCatalogsCached } from ${JSON.stringify(resolve('src/dashboard/chat-cli-models.ts'))}
await readCliModelCatalogsCached({ read: async () => [] })
const adapter = cliChatAdapterFor('claude')!
adapter.validateModel = () => null
adapter.runTurn = async (input) => {
  let inputs = []
  try { inputs = JSON.parse(readFileSync(${JSON.stringify(capture)}, 'utf8')) } catch {}
  inputs.push({ message: input.message, transcript: input.transcript, historyLength: input.historyLength })
  writeFileSync(${JSON.stringify(capture)}, JSON.stringify(inputs))
  return { text: 'Reply ' + inputs.length, model: 'fixture', resultLabel: 'fixture', inputTokens: 1, outputTokens: 1, usd: 0, readAudit: { status: 'unverified', reason: 'fixture' } }
}
`,
  )
  const previous = process.env.BUN_OPTIONS
  cleanup(async () => {
    if (previous === undefined) delete process.env.BUN_OPTIONS
    else process.env.BUN_OPTIONS = previous
    await restartDashboard()
    rmSync(root, { recursive: true, force: true })
  })
  process.env.BUN_OPTIONS = `${previous ?? ''} --preload=${preload}`.trim()
  await restartDashboard()
  const created = await api('/api/chat/sessions?project=none', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ agent: 'claude', projectId: null, title: 'Rewind gate' }),
  })
  if (!created.ok) throw new Error(JSON.stringify(created))
  const session = created.data
  cleanup(async () => {
    const deleted = await api(`/api/chat/sessions/${session.id}?project=none`, { method: 'DELETE' })
    if (!deleted.ok) throw new Error(JSON.stringify(deleted))
    const sessions = await api('/api/chat/sessions?project=none')
    if (sessions.data.some((row) => row.id === session.id)) throw new Error('Session remains')
  })
  await page.route('**/api/chat/cli-models', (route) =>
    route.fulfill({
      json: [
        {
          id: 'claude',
          chat: true,
          installed: true,
          models: [{ id: 'fixture', name: 'Fixture', short: 'Fixture' }],
          efforts: [],
        },
      ],
    }),
  )
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.getByRole('button', { name: 'Chat', exact: true }).click()
  await page.locator(`[data-thread-id="${session.id}"]`).click()
  const composer = page.locator('textarea:visible').last()
  async function send(text) {
    const known = await knownTurnIds(api, null, session.id)
    await composer.fill(text)
    await page.getByRole('button', { name: 'Send message', exact: true }).click()
    await waitTurnSettled(api, null, session.id, known)
  }
  await send('Keep this message')
  await send('Discard this unique message')
  await send('Later discarded message')
  await page.getByText('Reply 3', { exact: true }).waitFor()
  await step(
    'every user message is editable',
    (await page.getByRole('button', { name: 'Edit', exact: true }).count()) === 3,
    'three user exchanges',
  )
  // Edit is in place, like an ADE: no confirmation, and nothing is discarded until the edit is sent.
  const editor = page.getByRole('textbox', { name: 'Edit message', exact: true })
  await page.getByText('Discard this unique message', { exact: true }).hover()
  await page.getByRole('button', { name: 'Edit', exact: true }).nth(1).click()
  await editor.waitFor()
  await shot('rewind-inline-editor')
  const untouched = await api(`/api/chat/sessions/${session.id}/messages?project=none`)
  await step(
    'opening the editor asks nothing and discards nothing',
    (await page.getByRole('dialog').count()) === 0 &&
      (await editor.inputValue()) === 'Discard this unique message' &&
      untouched.data.length === 6,
    JSON.stringify({
      dialogs: await page.getByRole('dialog').count(),
      rows: untouched.data.length,
    }),
  )
  await page.getByRole('button', { name: 'Cancel', exact: true }).click()
  await editor.waitFor({ state: 'detached' })
  await step(
    'cancel keeps the conversation',
    await page.getByText('Reply 3', { exact: true }).isVisible(),
    'Reply 3 visible',
  )
  await page.getByText('Discard this unique message', { exact: true }).hover()
  await page.getByRole('button', { name: 'Edit', exact: true }).nth(1).click()
  await editor.fill('Edited replacement')
  await page.getByRole('button', { name: 'Send', exact: true }).click()
  await page.getByText('Reply 2', { exact: true }).waitFor({ state: 'detached' })
  await page.getByText('Reply 4', { exact: true }).waitFor()
  const messages = await api(`/api/chat/sessions/${session.id}/messages?project=none`)
  await step(
    'sending the edit replaces the message and later exchanges',
    messages.data.length === 4 &&
      messages.data[0].content === 'Keep this message' &&
      messages.data[2].content === 'Edited replacement',
    JSON.stringify(messages.data),
  )
  const inputs = JSON.parse(readFileSync(capture, 'utf8'))
  await step(
    'resend receives history without discarded exchange',
    inputs.length === 4 &&
      inputs[3].transcript.includes('Keep this message') &&
      !JSON.stringify(inputs[3]).includes('Discard this unique message') &&
      !inputs[3].transcript.includes('Reply 2') &&
      !JSON.stringify(inputs[3]).includes('Later discarded message') &&
      !inputs[3].transcript.includes('Reply 3'),
    JSON.stringify(inputs[3]),
  )
  await shot('rewind-resent')
  await page.getByText('Keep this message', { exact: true }).last().hover()
  await page.getByRole('button', { name: 'Edit', exact: true }).first().click()
  await editor.fill('Fresh start')
  await editor.press('Enter')
  await page.getByText('Reply 4', { exact: true }).waitFor({ state: 'detached' })
  await page.getByText('Reply 5', { exact: true }).waitFor()
  const fresh = await api(`/api/chat/sessions/${session.id}/messages?project=none`)
  await step(
    'editing the first message restarts the conversation from it',
    fresh.data.length === 2 && fresh.data[0].content === 'Fresh start',
    JSON.stringify(fresh.data),
  )
  await shot('rewind-first')
}
