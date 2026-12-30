import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { resolveTurnPolicy } from '../agent-policy/turn-policy.ts'
import { buildChatSystemPrompt } from '../chat/chat-context.ts'
import { contextDelta } from '../chat/context-delta.ts'
import {
  __setLibraryUrlCheckForTests,
  handleApiSkillsLibrary,
  handleApiSkillsLibraryFind,
  handleApiSkillsLibraryRemove,
} from '../dashboard/handlers/skills.ts'
import { chatContextHash } from '../run/executors/codex-app-server.ts'
import { buildClaudeChatArgs } from '../run/executors/external.ts'
import { chatSkills } from '../skills/announce.ts'
import { buildSkillInstructions } from '../skills/catalog.ts'
import { getUserSkillsDir, setSkillEnabled } from '../skills/registry.ts'

const originalHome = process.env.ORCHESTOS_HOME
const originalFetch = globalThis.fetch
let home: string
let root: string
let requested: string[]

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'skill-folders-'))
  root = join(home, 'project')
  mkdirSync(root)
  process.env.ORCHESTOS_HOME = home
  requested = []
  __setLibraryUrlCheckForTests(async () => null)
})
afterEach(() => {
  __setLibraryUrlCheckForTests()
  globalThis.fetch = originalFetch
  if (originalHome === undefined) delete process.env.ORCHESTOS_HOME
  else process.env.ORCHESTOS_HOME = originalHome
  rmSync(home, { recursive: true, force: true })
})

const md = (name: string, body = 'Read [guide](references/guide.md).') =>
  `---\nname: ${name}\ndescription: Use for ${name}.\n---\n${body}`

type Entry = string | { content: string; mode?: string; size?: number; status?: number }

/** A repository as GitHub serves it: refs and tree from the API, files from raw. */
function github(files: Record<string, Entry>, heads: string[] = ['main'], tags: string[] = []) {
  globalThis.fetch = (async (input: URL) => {
    const url = new URL(input)
    requested.push(url.href)
    if (url.hostname === 'api.github.com') {
      if (url.pathname.includes('/matching-refs/'))
        return Response.json(
          url.pathname.includes('/heads/')
            ? heads.map((name) => ({ ref: `refs/heads/${name}` }))
            : tags.map((name) => ({ ref: `refs/tags/${name}` })),
        )
      return Response.json({
        tree: Object.entries(files).map(([path, entry]) => ({
          path,
          type: 'blob',
          mode: typeof entry === 'string' ? '100644' : (entry.mode ?? '100644'),
          size: typeof entry === 'string' ? entry.length : (entry.size ?? entry.content.length),
        })),
      })
    }
    const path = Object.keys(files)
      .sort((a, b) => b.length - a.length)
      .find((file) => url.pathname.endsWith(`/${file}`))
    const entry = files[path ?? ''] ?? ''
    if (typeof entry === 'string') return new Response(entry)
    return new Response(entry.content, { status: entry.status ?? 200 })
  }) as unknown as typeof fetch
}

const post = (body: unknown) =>
  new Request('http://localhost/api/skills/library', {
    method: 'POST',
    body: JSON.stringify(body),
  })
const add = async (body: unknown) => {
  const response = await handleApiSkillsLibrary(post(body))
  return { status: response.status, body: (await response.json()) as any }
}
const library = () => (existsSync(getUserSkillsDir()) ? readdirSync(getUserSkillsDir()) : [])

describe('adding a skill from a link', () => {
  test('lists a repository with several skills and adds the chosen folders whole', async () => {
    github({
      'skills/one/SKILL.md': md('One'),
      'skills/one/references/guide.md': 'guide',
      'skills/one/scripts/run.sh': { content: 'echo hi', mode: '100755' },
      'skills/two/SKILL.md': md('Two'),
    })
    const found = await handleApiSkillsLibraryFind(post({ url: 'o/r' })).then((r) => r.json())
    expect(found).toEqual([
      {
        path: 'skills/one',
        name: 'One',
        description: 'Use for One.',
        files: 3,
        installed: false,
      },
      { path: 'skills/two', name: 'Two', description: 'Use for Two.', files: 1, installed: false },
    ])
    expect((await add({ url: 'o/r' })).body.error).toContain('2 skills')
    const result = await add({ url: 'o/r', paths: ['skills/one'] })
    expect(result.status).toBe(200)
    expect(result.body.warnings).toEqual([])
    const folder = join(getUserSkillsDir(), 'one')
    expect(existsSync(join(folder, 'references/guide.md'))).toBe(true)
    expect(statSync(join(folder, 'scripts/run.sh')).mode & 0o111).toBe(0)
    expect(library().sort()).toEqual(['one', 'one.yaml'])
  })

  test('adds a single skill directly and resolves a branch with a slash', async () => {
    github({ 'skills/one/SKILL.md': md('One', 'body') }, ['feature/x'])
    const result = await add({ url: 'https://github.com/o/r/tree/feature/x/skills/one' })
    expect(result.status).toBe(200)
    expect(requested).toContain(
      'https://api.github.com/repos/o/r/git/trees/feature%2Fx?recursive=1',
    )
    expect(requested).toContain(
      'https://raw.githubusercontent.com/o/r/refs/heads/feature/x/skills/one/SKILL.md',
    )
  })

  test('a raw tag link never falls back to a branch with the same prefix', async () => {
    github({ 'SKILL.md': md('One', 'body') }, ['release'], ['release/v2'])
    const link = 'https://raw.githubusercontent.com/o/r/refs/tags/release/v2/SKILL.md'
    expect((await add({ url: link })).status).toBe(200)
    expect(requested).toContain(link)
  })

  test('keeps a nested skill inside its parent folder, but not inside a repository root', async () => {
    github({
      'parent/SKILL.md': md('Parent', 'Read [guide](child/references/guide.md).'),
      'parent/child/SKILL.md': md('Child', 'body'),
      'parent/child/references/guide.md': 'guide',
    })
    const parent = await add({ url: 'o/r', paths: ['parent'] })
    expect(parent.body.warnings).toEqual([])
    expect(existsSync(join(getUserSkillsDir(), 'parent/child/references/guide.md'))).toBe(true)

    github({ 'SKILL.md': md('Root', 'body'), 'skills/x/SKILL.md': md('X', 'body') })
    await add({ url: 'o/r', paths: [''] })
    expect(existsSync(join(getUserSkillsDir(), 'root/skills'))).toBe(false)
  })

  test('removes the folder when the skill cannot be registered', async () => {
    github({ 'SKILL.md': md('One', 'body') })
    mkdirSync(getUserSkillsDir(), { recursive: true })
    // A dangling link is not an installed skill, but the YAML cannot take its name.
    symlinkSync(join(home, 'missing'), join(getUserSkillsDir(), 'one.yaml'))
    expect((await add({ url: 'o/r' })).status).toBe(400)
    expect(library()).toEqual(['one.yaml'])
  })

  test('does not warn about a placeholder that is not a file', async () => {
    github({ 'SKILL.md': md('One', 'Link as [title](URL).') })
    expect((await add({ url: 'o/r' })).body.warnings).toEqual([])
  })

  test('rejects unsafe paths, links and limits without leaving anything behind', async () => {
    const skill = md('One', 'body')
    const many = Object.fromEntries(Array.from({ length: 200 }, (_, i) => [`f${i}`, 'x']))
    const big = { content: 'x', size: 1024 * 1024 + 1 }
    const five = Object.fromEntries(
      Array.from({ length: 6 }, (_, i) => [`f${i}`, { content: 'x', size: 1024 * 1024 }]),
    )
    for (const [files, message] of [
      [{ '../escape': 'x' }, 'Unsafe file path'],
      [{ '/etc/passwd': 'x' }, 'Unsafe file path'],
      [{ link: { content: '/etc', mode: '120000' } }, 'symbolic link'],
      [many, '200 files'],
      [{ big }, '1 MB'],
      [five, '5 MB'],
      // Fails halfway through the download.
      [{ a: 'x', b: { content: '', status: 500 } }, 'HTTP 500'],
      // Fails halfway through the write: a file where a folder is needed.
      [{ a: 'x', 'a/b': 'x' }, ''],
    ] as const) {
      github({ 'SKILL.md': skill, ...files })
      const result = await add({ url: 'o/r' })
      expect(result.status).toBeGreaterThanOrEqual(400)
      expect(result.body.error).toContain(message)
      expect(library()).toEqual([])
    }
  })

  test('says why nothing was found', async () => {
    github({ 'README.md': 'x' })
    expect((await add({ url: 'o/r' })).body.error).toBe('This repository has no SKILL.md')
    globalThis.fetch = (async () => new Response('', { status: 404 })) as unknown as typeof fetch
    expect((await add({ url: 'o/r' })).body.error).toContain('Private repositories')
    globalThis.fetch = (async () =>
      new Response('', {
        status: 403,
        headers: { 'x-ratelimit-remaining': '0' },
      })) as unknown as typeof fetch
    expect((await add({ url: 'o/r' })).body.error).toContain('rate limit')
  })

  test('keeps a body of 33510 characters and removes folder and YAML on confirmation', async () => {
    github({ 'SKILL.md': md('One', 'i'.repeat(33_510)) })
    expect((await add({ url: 'o/r' })).status).toBe(200)
    const url = new URL('http://localhost/api/skills/library/one')
    const remove = (body: unknown) =>
      handleApiSkillsLibraryRemove(
        new Request(url, { method: 'DELETE', body: JSON.stringify(body) }),
        url,
      )
    expect((await remove({})).status).toBe(400)
    expect((await remove({ confirm: true })).status).toBe(200)
    expect(library()).toEqual([])
    expect((await remove({ confirm: true })).status).toBe(404)
  })
})

describe('an added skill acts', () => {
  const policy = resolveTurnPolicy({ agent: 'claude', surface: 'chat' })
  const system = () =>
    buildChatSystemPrompt({ policy, autoTaskInstruction: '', skills: chatSkills(root) })

  test('is announced to the chat only while enabled, and changes the context hash', async () => {
    github({ 'SKILL.md': md('One', 'body') })
    await add({ url: 'o/r' })
    const off = system()
    expect(off).not.toContain('## Skills')
    setSkillEnabled('one', true, root)
    const on = system()
    const path = join(getUserSkillsDir(), 'one', 'SKILL.md')
    expect(on).toContain(`- One: Use for One. → ${path}`)
    expect(chatContextHash(on)).not.toBe(chatContextHash(off))
    const at = new Date().toISOString()
    const delta = contextDelta(
      { system: off, head: null, at },
      { system: on, head: null, at, commits: [], worktreeChanges: [] },
    )
    expect(delta).toContain(path)

    const args = buildClaudeChatArgs(
      on,
      undefined,
      undefined,
      root,
      undefined,
      undefined,
      undefined,
      false,
      false,
      undefined,
      policy,
      [dirname(path)],
    )
    expect(policy.editFiles).toBe(false)
    expect(args.join('\n')).toContain(`--add-dir\n${dirname(path)}`)
  })

  test('tells a task where the folder is, and points to it when the body does not fit', async () => {
    github({ 'SKILL.md': md('One', 'i'.repeat(50_000)) })
    await add({ url: 'o/r' })
    setSkillEnabled('one', true, root)
    const folder = join(getUserSkillsDir(), 'one')
    const big = buildSkillInstructions({ skill: 'one', description: 'x' }, 'implement', root)
    expect(big.text).toContain(`Read ${join(folder, 'SKILL.md')}`)
    expect(big.text).toContain('Use for One.')
    expect(big.text.length).toBeLessThan(1_000)

    github({ 'SKILL.md': md('Two', 'short body') })
    await add({ url: 'o/r' })
    setSkillEnabled('two', true, root)
    const small = buildSkillInstructions({ skill: 'two', description: 'x' }, 'implement', root)
    expect(small.text).toContain('short body')
    expect(small.text).toContain(`Skill folder: ${join(getUserSkillsDir(), 'two')}`)
  })
})
