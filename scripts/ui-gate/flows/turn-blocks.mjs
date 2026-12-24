import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml'
import { completedReply, knownTurnIds, run, writeGateRoles } from '../lib.mjs'

// USO.93 — cada bloque que crece un turno en vivo (razonamiento, texto, grupo de herramientas) entra con
// fundido; con prefers-reduced-motion llega a opacidad 1 sin transición.
// La burbuja enviada sube desde el compositor; con reduced-motion aparece ya en reposo.
async function installBlockObserver(page) {
  await page.evaluate(() => {
    window.__blockObserver?.disconnect()
    const blocks = []
    const sends = []
    const pose = (el) => {
      const style = getComputedStyle(el)
      const matrix = new DOMMatrix(style.transform === 'none' ? undefined : style.transform)
      return { x: matrix.m41, y: matrix.m42, scale: matrix.a, opacity: Number(style.opacity) }
    }
    const sent = '[data-entered].self-end'
    const noteSend = (el) => {
      if (el.getAttribute('data-entered') !== 'animate') return
      const send = { start: pose(el), end: null }
      sends.push(send)
      // La copia del servidor puede reemplazar el nodo optimista: el reposo se mide en el último.
      setTimeout(() => {
        const last = [...document.querySelectorAll(sent)].at(-1)
        if (last) send.end = pose(last)
      }, 600)
    }
    const note = (el) => {
      if (el.getAttribute('data-block-enter') !== 'animate') return
      const block = { start: Number(getComputedStyle(el).opacity), end: null }
      blocks.push(block)
      setTimeout(() => {
        block.end = Number(getComputedStyle(el).opacity)
      }, 600)
    }
    const observer = new MutationObserver((records) => {
      for (const record of records) {
        for (const node of record.addedNodes) {
          if (!(node instanceof Element)) continue
          // USO.117 — los bloques viven en la fila plegada del turno en curso: se abre al aparecer.
          document
            .querySelector('[data-thread-working] [data-turn-toggle][aria-expanded="false"]')
            ?.click()
          if (node.matches(sent)) noteSend(node)
          for (const inner of node.querySelectorAll(sent)) noteSend(inner)
          if (node.hasAttribute('data-block-enter')) note(node)
          for (const inner of node.querySelectorAll('[data-block-enter]')) note(inner)
        }
      }
    })
    observer.observe(document.body, { subtree: true, childList: true })
    window.__blockObserver = observer
    window.__blocks = blocks
    window.__sends = sends
  })
}

async function toolTurn(page, api, session, composer, attempt) {
  await composer.fill(
    `Usa tu herramienta Glob con el patrón "*" y dime cuántas entradas hay, en una línea. (intento ${attempt})`,
  )
  const knownIds = await knownTurnIds(api, session.projectId, session.id)
  await composer.press('Enter')
  const reply = await completedReply(page, api, session.projectId, session.id, knownIds)
  const turnId = await reply.getAttribute('data-turn-id')
  const timeline = await api(
    `/api/chat/sessions/${encodeURIComponent(session.id)}/timeline${session.projectId ? '' : '?project=none'}`,
    { headers: session.projectId ? { 'x-orchestos-project-id': session.projectId } : {} },
  )
  const turn = timeline.data?.turns?.find((item) => item.id === turnId)
  await page.waitForTimeout(700)
  return {
    usedTool: (turn?.steps ?? []).some((item) => item.type === 'tool_use'),
    blocks: await page.evaluate(() => window.__blocks),
    sends: await page.evaluate(() => window.__sends),
  }
}

async function sampleTurn(page, api, session, composer) {
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    await installBlockObserver(page)
    const result = await toolTurn(page, api, session, composer, attempt)
    if (result.usedTool) return result
  }
  return null
}

export default async function turnBlocks({ page, api, step, visible, cleanup }) {
  const projectRoot = mkdtempSync(join(tmpdir(), 'orchestos-ui-turn-blocks-'))
  writeFileSync(join(projectRoot, 'README.md'), '# Bloques del turno\n')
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
  writeFileSync(
    join(projectRoot, 'tasks.yaml'),
    stringifyYaml({ version: 1, project: basename(projectRoot), tasks: [] }),
  )
  writeGateRoles(projectRoot)
  const configPath = join(projectRoot, 'orchestos.config.yaml')
  const config = parseYaml(readFileSync(configPath, 'utf8'))
  config.roles = Object.fromEntries(
    ['orchestrator', 'executor', 'reviewer', 'auxiliary'].map((role) => [
      role,
      { agent: 'claude', model: 'haiku', effort: 'low' },
    ]),
  )
  writeFileSync(configPath, stringifyYaml(config))
  const projects = await api('/api/projects')
  const project = (projects.data ?? []).find((item) => item.path === projectRoot)
  if (!project) throw new Error(`temporary project was not registered: ${projectRoot}`)
  cleanup(async () => {
    await api(`/api/projects/${encodeURIComponent(project.id)}/purge`, { method: 'POST' })
    rmSync(projectRoot, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })
  })

  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.getByRole('button', { name: 'Dev', exact: true }).click()
  const projectButton = page.getByRole('button', { name: basename(projectRoot), exact: true })
  if (!(await visible(projectButton))) throw new Error('temporary project not visible')
  await projectButton.click()
  await page.getByRole('button', { name: 'Chat', exact: true }).click()
  await page.getByRole('button', { name: 'New chat', exact: true }).click()
  const dialog = page.getByRole('dialog')
  const projectOption = dialog.getByRole('button', { name: basename(projectRoot), exact: true })
  if (await projectOption.isVisible()) await projectOption.click()
  const claude = dialog.getByRole('button', { name: /Claude/ }).first()
  if (!(await visible(claude, 15_000)))
    throw new Error(`Claude unavailable: ${await dialog.innerText()}`)
  await claude.click()
  const created = page.waitForResponse(
    (response) =>
      response.request().method() === 'POST' &&
      new URL(response.url()).pathname === '/api/chat/sessions',
  )
  await page.getByRole('button', { name: 'Start Chat', exact: true }).click()
  const session = await (await created).json()
  cleanup(() =>
    api(`/api/chat/sessions/${encodeURIComponent(session.id)}?project=none`, { method: 'DELETE' }),
  )
  const modelControl = page
    .locator('[data-composer-region] button.font-mono:not([aria-label])')
    .last()
  if (!(await visible(modelControl, 15_000))) throw new Error('composer model control not visible')
  await modelControl.click()
  await page.getByRole('button', { name: /haiku/i }).first().click()
  await page.keyboard.press('Escape')
  const composer = page.locator('textarea:visible').last()

  const animated = await sampleTurn(page, api, session, composer)
  await step(
    'live turn blocks fade in',
    Boolean(animated) &&
      animated.blocks.length > 0 &&
      animated.blocks.every((block) => block.start < 1 && block.end === 1),
    animated ? `blocks=${JSON.stringify(animated.blocks)}` : 'no tool turn in 3 attempts',
  )

  await step(
    'sent message travels from the composer',
    Boolean(animated) &&
      animated.sends.length === 1 &&
      animated.sends.every(
        ({ start, end }) =>
          start.x < 0 &&
          start.y > 0 &&
          start.scale === 1 &&
          start.opacity < 1 &&
          end?.x === 0 &&
          end.y === 0 &&
          end.scale === 1 &&
          end.opacity === 1,
      ),
    animated ? `sends=${JSON.stringify(animated.sends)}` : 'no tool turn in 3 attempts',
  )

  await page.emulateMedia({ reducedMotion: 'reduce' })
  const reduced = await sampleTurn(page, api, session, composer)
  await page.emulateMedia({ reducedMotion: null })
  await step(
    'reduced motion: live turn blocks arrive with opacity 1',
    Boolean(reduced) &&
      reduced.blocks.length > 0 &&
      reduced.blocks.every((block) => block.start === 1),
    reduced ? `blocks=${JSON.stringify(reduced.blocks)}` : 'no tool turn in 3 attempts',
  )
  await step(
    'reduced motion: sent message arrives at rest',
    Boolean(reduced) &&
      reduced.sends.length === 1 &&
      reduced.sends.every(
        ({ start }) => start.x === 0 && start.y === 0 && start.scale === 1 && start.opacity === 1,
      ),
    reduced ? `sends=${JSON.stringify(reduced.sends)}` : 'no tool turn in 3 attempts',
  )
}
