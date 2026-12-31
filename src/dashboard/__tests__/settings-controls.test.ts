import { afterAll, afterEach, beforeEach, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  getProject,
  purgeProject,
  updateProjectSettings,
  upsertProject,
} from '../../db/projects.ts'
import { handleApiChatCliModels, readOpenRouterChatModels } from '../handlers/chat.ts'
import { handleApiClisSet } from '../handlers/clis.ts'
import { handleApiHealth, handleApiSettingsGet } from '../handlers/setup.ts'
import { firstOllamaModel } from '../llm/clients.ts'

const dirs: string[] = []
const temp = () => {
  const dir = mkdtempSync(join(tmpdir(), 'orchestos-settings-controls-'))
  dirs.push(dir)
  return dir
}
const API_KEYS = ['OPENAI_API_KEY', 'ANTHROPIC_API_KEY', 'OPENROUTER_API_KEY'] as const
const KEYS = ['ORCHESTOS_HOME', 'OLLAMA_HOST', ...API_KEYS] as const
let saved: Record<string, string | undefined> = {}
let home = ''

beforeEach(() => {
  saved = Object.fromEntries(KEYS.map((key) => [key, process.env[key]]))
  home = temp()
  mkdirSync(join(home, '.orchestos'))
  process.env.ORCHESTOS_HOME = home
  delete process.env.OLLAMA_HOST
  // Whoever runs the tests may have real keys exported.
  for (const key of API_KEYS) delete process.env[key]
})
afterEach(() => {
  for (const key of KEYS) {
    if (saved[key] === undefined) delete process.env[key]
    else process.env[key] = saved[key]
  }
})
afterAll(() => {
  for (const dir of dirs) {
    const project = getProject(dir)
    if (project) purgeProject(project.id)
    rmSync(dir, { recursive: true, force: true })
  }
})

const envFile = (text: string) => writeFileSync(join(home, '.orchestos', '.env'), text)

async function ollamaRequest(): Promise<string> {
  let url = ''
  await firstOllamaModel((async (input: string | URL | Request) => {
    url = String(input)
    return Response.json({ models: [] })
  }) as typeof fetch)
  return url
}

test('PUL.14 — Ollama requests go to the saved or environment URL', async () => {
  expect(await ollamaRequest()).toBe('http://localhost:11434/api/tags')
  process.env.OLLAMA_HOST = 'https://ollama.example:8080/'
  expect(await ollamaRequest()).toBe('https://ollama.example:8080/api/tags')
  envFile('OLLAMA_HOST=10.0.0.5\n')
  expect(await ollamaRequest()).toBe('http://10.0.0.5:11434/api/tags')
})

test('PUL.14 — a CLI turned off in the picker is marked, not removed', async () => {
  writeFileSync(join(home, '.orchestos', 'config.yaml'), 'hiddenClis:\n  - codex\n')
  const catalogs = ['claude', 'codex'].map((id) => ({ id, models: [], efforts: [] }))
  const body = await (
    await handleApiChatCliModels({
      catalogs: (async () => catalogs) as never,
      health: (async () => []) as never,
    })
  ).json()
  expect(body.map((item: { hidden: boolean }) => item.hidden)).toEqual([false, true])
})

test('PUL.14 — a custom CLI used by another project cannot be removed', async () => {
  writeFileSync(
    join(home, '.orchestos', 'config.yaml'),
    'clis:\n  - id: fake\n    label: Fake\n    command: fake\n    args: []\n',
  )
  const current = temp()
  const other = temp()
  writeFileSync(
    join(other, 'orchestos.config.yaml'),
    'roles:\n  reviewer:\n    agent: fake\n    model: default\n',
  )
  upsertProject(other, {} as never, '')
  updateProjectSettings(getProject(other)?.id ?? '', { display_name: 'Shop' })
  const res = await handleApiClisSet(
    new Request('http://localhost/api/clis', { method: 'PUT', body: '{"clis":[]}' }),
    current,
  )
  expect(res.status).toBe(400)
  const { error } = (await res.json()) as { error: string }
  expect(error).toContain('Shop (reviewer)')
})

test('PUL.14 — a key from the environment says so', async () => {
  envFile('OPENAI_API_KEY=sk-file-000000000000\n')
  const read = async () =>
    (await (await handleApiSettingsGet(temp())).json()).OPENAI_API_KEY as { env?: boolean }
  expect((await read()).env).toBeUndefined()
  process.env.OPENAI_API_KEY = 'sk-env-1111111111111'
  expect(await read()).toMatchObject({ env: true, masked: 'sk-env••••1111' })
})

test('PUL.14 — the OpenRouter catalog uses the key Settings shows', async () => {
  envFile('OPENROUTER_API_KEY=from-file\n')
  process.env.OPENROUTER_API_KEY = 'from-env'
  let sent = ''
  await readOpenRouterChatModels(async (_input, init) => {
    sent = new Headers(init?.headers).get('authorization') ?? ''
    throw new Error('stop')
  }).catch(() => {})
  expect(sent).toBe('Bearer from-env')
})

test('PUL.14 — Health says null, not zero, when specs cannot be read', async () => {
  const root = temp()
  mkdirSync(join(root, '.orchestos'))
  writeFileSync(join(root, '.orchestos', 'specs'), 'not a directory')
  const res = await handleApiHealth(root, async () => ({ available: true }) as never, 'pul14-none')
  const body = (await res.json()) as { pendingApproval: { draftSpecs: number | null } }
  expect(body.pendingApproval.draftSpecs).toBeNull()
})
