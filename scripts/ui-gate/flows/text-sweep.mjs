import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { completedReply, knownTurnIds, run } from '../lib.mjs'

const staleCopy = [
  'Resume AST sandbox session',
  'Registers the repository within OrchestOS workspace contracts',
  'Middleware & Tool Executions',
  'Task Ready for Git Commit Proof',
  'Reinforcement Learning Engine (orchestos instinct)',
  'Manual instincts start with an authoritative confidence score of',
  'and are immediately compiled into the middleware context',
  'SQLite Vector Embeddings: text-embedding-3-small',
  'Borra permanentemente todos los chats, runs, archivos indexados, memoria y demás datos SQLite de',
  '. No borra la carpeta del proyecto.',
  'This permanently deletes all chats, runs, indexed files, memory, and other SQLite data',
  'Agent Chain-of-Thought',
  'Approve & Merge to Main',
  'Revert Sandbox Worktree',
]

export default async function textSweep({ page, api, step, visible, hidden, cleanup }) {
  const projectRoot = mkdtempSync(join(tmpdir(), 'orchestos-ui-9-8-'))
  writeFileSync(join(projectRoot, 'README.md'), '# UI.9.8\n')
  writeFileSync(join(projectRoot, '.gitignore'), '.orchestos/\n')
  run('git', ['init', '-q'], projectRoot)
  run('git', ['add', 'README.md', '.gitignore'], projectRoot)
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

  const projects = await api('/api/projects')
  const project = (Array.isArray(projects.data) ? projects.data : []).find(
    (item) => item.path === projectRoot,
  )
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

  await page.getByRole('button', { name: 'Chat', exact: true }).click()
  await page.getByRole('button', { name: 'New chat', exact: true }).click()
  const dialog = page.getByRole('dialog')
  const codex = dialog.getByRole('button', { name: /Codex/ }).first()
  await step('Codex selector visible', await visible(codex), 'Codex option visible')
  if (!(await codex.isVisible())) return
  await codex.click()
  const sessionResponse = page.waitForResponse(
    (response) =>
      response.request().method() === 'POST' &&
      new URL(response.url()).pathname === '/api/chat/sessions',
  )
  await page.getByRole('button', { name: 'Start Chat', exact: true }).click()
  const createdSession = await (await sessionResponse).json()
  cleanup(() =>
    api(`/api/chat/sessions/${encodeURIComponent(createdSession.id)}?project=none`, {
      method: 'DELETE',
    }),
  )

  const modelControl = page.locator('[data-composer-region] button.font-mono:not([aria-label])')
  await step('model selector visible', await visible(modelControl), 'composer model selector')
  if (!(await modelControl.isVisible())) return
  await modelControl.click()
  const luna = page.getByRole('button', { name: /gpt-6-luna/i }).first()
  await step('gpt-6-luna visible', await visible(luna), 'Codex cache model')
  if (!(await luna.isVisible())) return
  await luna.click()
  await page.locator('[data-composer-region] [data-effort-control]').last().click()
  const medium = page.getByRole('menuitemradio', { name: /^medium$/i })
  await step('medium visible', await visible(medium), 'reasoning effort')
  if (!(await medium.isVisible())) return
  await medium.click()
  await page.locator('textarea:visible').last().fill('Responde únicamente con OK.')
  const knownIds = await knownTurnIds(api, createdSession.projectId, createdSession.id)
  await page.locator('textarea:visible').last().press('Enter')
  const reply = await completedReply(
    page,
    api,
    createdSession.projectId,
    createdSession.id,
    knownIds,
  )
  await step('real Codex response visible', await visible(reply), 'assistant response')

  const text = await page.locator('body').innerText()
  await step(
    'removed text absent after real turn',
    !staleCopy.some((literal) => text.includes(literal)) &&
      !text.toLowerCase().includes('cli default model'),
    'chat surface sweep complete',
  )
  const presentLiterals = []
  for (const literal of staleCopy) {
    if (!(await hidden(page.getByText(literal, { exact: false })))) presentLiterals.push(literal)
  }
  await step(
    'all stale copy remains absent from the active screen',
    presentLiterals.length === 0,
    presentLiterals.length
      ? `present: ${presentLiterals.join('; ')}`
      : `${staleCopy.length} literals checked`,
  )
  // MR.1.d4: la burbuja en vivo aparece antes de que el turno se persista; esperar el mensaje guardado.
  let session
  let assistant
  for (let attempt = 0; attempt < 60 && !assistant; attempt++) {
    if (attempt) await new Promise((resolve) => setTimeout(resolve, 500))
    const sessions = await api('/api/chat/sessions?project=none')
    session = (Array.isArray(sessions.data) ? sessions.data : []).find(
      (item) => item.id === createdSession.id,
    )
    const messages = session
      ? await api(`/api/chat/sessions/${encodeURIComponent(session.id)}/messages?project=none`)
      : { data: [] }
    assistant = (Array.isArray(messages.data) ? messages.data : []).find(
      (message) => message.role === 'assistant',
    )
  }
  await step(
    'turn records selected model and effort',
    Boolean(assistant?.model?.includes('gpt-6-luna') && session?.lastEffort === 'medium'),
    `model=${assistant?.model ?? 'missing'}, effort=${session?.lastEffort ?? 'missing'}`,
  )
  await step(
    'no CLI default fallback in recorded surface',
    !JSON.stringify({ session, assistant }).toLowerCase().includes('cli default model'),
    'record uses selected model',
  )
  await hidden(
    page.getByText('Registers the repository within OrchestOS workspace contracts', {
      exact: false,
    }),
  )
}
