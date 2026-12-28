import { execFileSync } from 'node:child_process'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, delimiter, join, resolve } from 'node:path'
import { waitLaunchSettled } from '../lib.mjs'

const SERVER = `const server = Bun.serve({
  hostname: '127.0.0.1',
  port: 0,
  fetch: () => new Response('<!doctype html><h1>first task</h1>', { headers: { 'content-type': 'text/html' } }),
})
console.log('http://localhost:' + server.port + '/')
`
const PACKAGE = JSON.stringify({ name: 'new-project', scripts: { dev: 'bun server.ts' } })

/** CUPO.1.8 — an empty folder with no roles runs its first task, and the web it makes shows by itself. */
export default async function projectNew({
  page,
  api,
  step,
  shot,
  visible,
  cleanup,
  restartDashboard,
}) {
  const temp = realpathSync(mkdtempSync(join(tmpdir(), 'orchestos-new-')))
  const chosen = join(temp, 'chosen')
  const bin = join(temp, 'bin')
  const preload = join(temp, 'simulated-agents.ts')
  mkdirSync(bin)
  // Stands in for the macOS folder dialog.
  writeFileSync(join(bin, 'osascript'), `#!/bin/sh\ncat "${chosen}"\n`)
  chmodSync(join(bin, 'osascript'), 0o755)
  // With no roles the default is whichever CLI this machine has, so all of them are simulated.
  const source = (path) => JSON.stringify(resolve('src/run/executors', path))
  writeFileSync(
    preload,
    `
import { codexEngine } from ${source('codex.ts')}
import { externalEngine } from ${source('external.ts')}
import { opencodeEngine } from ${source('opencode.ts')}
import { cliChatAdapterFor } from ${source('chat-adapters.ts')}
for (const id of ['claude', 'codex', 'opencode']) {
  const adapter = cliChatAdapterFor(id)
  if (adapter) adapter.runRole = async (input) => ({ text: JSON.stringify({ verdict: 'pass', reason: 'simulated reviewer' }), inputTokens: 0, outputTokens: 0, model: input.model, usd: 0 })
}
for (const engine of [codexEngine, externalEngine, opencodeEngine])
  engine.run = async () => ({ files: [{ path: 'package.json', content: ${JSON.stringify(PACKAGE)} }, { path: 'server.ts', content: ${JSON.stringify(SERVER)} }], inputTokens: 0, outputTokens: 0, usd: 0, iterations: 1, costByIteration: [], log: [], finalText: 'simulated executor completed' })
`,
  )
  const previous = { ...process.env }
  const projects = []
  cleanup(async () => {
    for (const project of projects) {
      const path = `/api/dev-processes?project=${encodeURIComponent(project.id)}`
      for (const server of (await api(path)).data ?? [])
        if (server.code === null)
          await api(
            `/api/dev-processes/${encodeURIComponent(server.id)}/stop?project=${encodeURIComponent(project.id)}`,
            { method: 'POST' },
          )
      await api(`/api/projects/${encodeURIComponent(project.id)}/purge`, { method: 'POST' })
    }
    for (const key of Object.keys(process.env)) if (!(key in previous)) delete process.env[key]
    Object.assign(process.env, previous)
    await restartDashboard()
    rmSync(temp, { recursive: true, force: true })
  })
  process.env.PATH = `${bin}${delimiter}${process.env.PATH}`
  process.env.BUN_OPTIONS = `${previous.BUN_OPTIONS ?? ''} --preload=${preload}`.trim()
  for (const role of ['AUTHOR', 'COMMITTER']) {
    process.env[`GIT_${role}_NAME`] ??= 'ui-gate'
    process.env[`GIT_${role}_EMAIL`] ??= 'ui-gate@example.invalid'
  }
  await restartDashboard()
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.getByRole('button', { name: 'Dev', exact: true }).click()

  for (const variant of ['plain', 'ignored']) {
    const root = join(temp, `${basename(temp)}-${variant}`)
    const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' })
    mkdirSync(root)
    writeFileSync(chosen, `${root}\n`)
    await page.getByRole('button', { name: 'Add or Upload Project', exact: true }).click()
    await page.getByRole('menuitem', { name: 'Open folder', exact: true }).click()
    await step(
      `${variant}: the empty folder opens as a project`,
      await visible(page.getByRole('button', { name: basename(root), exact: true }), 30_000),
    )
    const project = (await api('/api/projects')).data.find((item) => item.path === root)
    if (!project) throw new Error(`project was not registered: ${root}`)
    projects.push(project)
    const config = join(root, 'orchestos.config.yaml')
    await step(
      `${variant}: it has git history and no roles`,
      git('rev-list', '--count', 'HEAD').trim() === '1' &&
        !(existsSync(config) && /^roles:/m.test(readFileSync(config, 'utf8'))),
      readdirSync(root).join(' '),
    )
    if (variant === 'ignored')
      writeFileSync(join(root, '.gitignore'), '.orchestos/\nnode_modules/\n')
    writeFileSync(join(root, 'mine.txt'), 'unsaved\n')
    const before = git('rev-parse', 'HEAD')
    const headers = { 'content-type': 'application/json', 'x-orchestos-project-id': project.id }
    const created = await api('/api/tasks', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        description: 'Create the web',
        output: ['package.json', 'server.ts'],
      }),
    })
    const launched = await api(`/api/tasks/${created.data?.id}/run`, {
      method: 'POST',
      headers,
      body: '{}',
    })
    await step(
      `${variant}: the first task starts`,
      created.ok && launched.ok,
      JSON.stringify([created.data, launched.data]),
    )
    const { settled } = await waitLaunchSettled(api, project.id, created.data.id, null, 90_000)
    await step(
      `${variant}: the first task finishes`,
      settled.outcome === 'completed',
      JSON.stringify(settled),
    )
    await step(
      `${variant}: its files arrive and the unsaved one stays as it was`,
      readFileSync(join(root, 'server.ts'), 'utf8') === SERVER &&
        readFileSync(join(root, 'mine.txt'), 'utf8') === 'unsaved\n' &&
        git('status', '--porcelain', 'mine.txt').trim() === '?? mine.txt' &&
        git('rev-parse', 'HEAD') === before,
      git('status', '--porcelain'),
    )

    await page.getByRole('button', { name: basename(root), exact: true }).click()
    const panel = page.locator('[data-dev-preview]')
    if (!(await panel.isVisible())) await page.locator('[data-preview-toggle]').click()
    const server = await api(`/api/dev-processes?project=${encodeURIComponent(project.id)}`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ command: 'bun run dev', origin: 'agent' }),
    })
    await step(
      `${variant}: the web shows by itself when the agent starts it`,
      server.ok &&
        (await visible(
          panel
            .frameLocator('iframe[title="Preview"]')
            .getByRole('heading', { name: 'first task' }),
          30_000,
        )),
      JSON.stringify(server.data),
    )
    await shot(`web-${variant}`)
  }
}
