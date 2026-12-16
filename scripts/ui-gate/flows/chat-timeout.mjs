import { knownTurnIds, waitTurnSettled } from '../lib.mjs'

const reason = 'No agent activity for 5 min'

export default async function chatTimeout(ctx) {
  const { page, step, shot, api, cleanup, visible, hidden } = ctx
  await page.getByRole('button', { name: 'Chat', exact: true }).click()
  await page.getByRole('button', { name: 'New chat', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: /Codex/ }).first().click()
  const created = page.waitForResponse(
    (res) =>
      res.request().method() === 'POST' && new URL(res.url()).pathname === '/api/chat/sessions',
  )
  await dialog.getByRole('button', { name: 'Start Chat', exact: true }).click()
  const session = await (await created).json()
  const headers = session.projectId ? { 'x-orchestos-project-id': session.projectId } : {}
  const scope = session.projectId ? '' : '?project=none'
  cleanup(async () => {
    const deleted = await api(`/api/chat/sessions/${session.id}${scope}`, {
      method: 'DELETE',
      headers,
    })
    if (!deleted.ok) throw new Error(`Failed to delete fixture chat: ${deleted.status}`)
  })
  ctx.expectHttpError(/\/api\/chat(?:\?|$)/)
  const prompt = 'Run the idle fixture.'
  await page.locator('textarea:visible').last().fill(prompt)
  const knownIds = await knownTurnIds(api, session.projectId, session.id)
  const completed = page.waitForResponse(
    (res) => res.request().method() === 'POST' && new URL(res.url()).pathname === '/api/chat',
  )
  await page.locator('button[aria-label="Send message"]:visible').last().click()
  const working = page.locator('[data-thread-working]')
  await step(
    'an open command replaces the working label',
    await visible(working.getByText(/^Running\b/)),
  )
  await shot('command-running')
  await working.getByText('Paused', { exact: true }).waitFor({ state: 'visible' })
  const warning = working.locator('.tabular-nums').last()
  const first = await warning.innerText()
  await step(
    'the warning starts after at least three seconds',
    Number.parseInt(first, 10) >= 3,
    first,
  )
  await shot('idle-warning')
  await page.waitForFunction(
    (text) =>
      Array.from(document.querySelectorAll('[data-thread-working]')).some(
        (element) =>
          /^Paused/.test(element.textContent) &&
          element.querySelector('.tabular-nums')?.textContent !== text,
      ),
    first,
  )
  await step(
    'the inactivity counter advances',
    (await warning.innerText()) !== first,
    `${first} → ${await warning.innerText()}`,
  )
  const { turnId, settled } = await waitTurnSettled(
    api,
    session.projectId,
    session.id,
    knownIds,
    20_000,
  )
  await step(
    'the silent turn settles as failed',
    settled.outcome === 'failed' && settled.reason === reason,
    JSON.stringify({ turnId, settled }),
  )
  const response = await completed
  const body = await response.json()
  await step(
    'the response exposes the inactivity reason',
    response.status() === 502 && body.notice?.message === reason,
    JSON.stringify(body),
  )
  const notice = page.locator('[data-thread-notice="timeout"]').getByText(reason, { exact: true })
  await step(
    'the warning clears and the failure stays visible',
    (await hidden(warning)) && (await visible(notice)),
  )
  await shot('idle-stopped')
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.getByRole('button', { name: 'Chat', exact: true }).click()
  await page.locator(`[data-thread-id="${session.id}"]`).click()
  await step('reload restores the failure reason', await visible(notice))
}
