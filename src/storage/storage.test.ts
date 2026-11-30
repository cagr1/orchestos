import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import {
  handleApiChatSessionArchive,
  handleApiChatSessionDelete,
} from '../dashboard/handlers/chat-sessions.ts'
import {
  handleApiStorage,
  handleApiStorageClean,
  handleApiStorageRetention,
} from '../dashboard/handlers/storage.ts'
import {
  createChatSession,
  deleteChatSession,
  getChatSession,
  setClaudeChatSession,
  setCodexChatThread,
} from '../db/chat-sessions.ts'
import { cleanStorage } from './clean.ts'
import { readRetention, runRetention, startStorageRetention, writeRetention } from './retention.ts'
import { DAY, type StorageOptions, scanStorage } from './scan.ts'
import { removeChatTranscripts } from './transcripts.ts'

let home: string
let options: StorageOptions
const now = Date.now()
function file(path: string, bytes = 20, age = 40) {
  const full = join(home, path)
  mkdirSync(dirname(full), { recursive: true })
  writeFileSync(full, 'x'.repeat(bytes))
  utimesSync(full, new Date(now - age * DAY), new Date(now - age * DAY))
  return full
}
function request(path: string, body: unknown, method = 'POST') {
  return new Request(`http://localhost/api/storage/${path}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}
function category(id: string) {
  return scanStorage(options)
    .snapshot.tools.flatMap((tool) => tool.categories)
    .find((row) => row.id === id)!
}
beforeEach(() => {
  home = realpathSync(mkdtempSync(join(tmpdir(), 'uso64-test-')))
  options = { home, orchestosHome: join(home, '.orchestos'), now }
})
afterEach(() => rmSync(home, { recursive: true, force: true }))

describe('storage categories', () => {
  test('missing tools are absent; every category measures bytes and files without overlap', () => {
    expect(scanStorage(options).snapshot.totalBytes).toBe(0)
    const paths = [
      '.codex/packages/codex/releases/old/bin',
      '.codex/cache/item',
      '.codex/sessions/old.jsonl',
      '.codex/generated_images/picture.png',
      '.codex/plugins/item',
      '.claude/projects/project/session.jsonl',
      '.claude/other',
      '.local/share/opencode/state',
      '.cache/opencode/cache',
      '.orchestos/nightly/2020-01-01/result',
      '.orchestos/general-chat/cache/item',
      '.orchestos/general-chat/sessions/old.jsonl',
      '.orchestos/other',
    ]
    paths.forEach((path) => file(path))
    const { snapshot } = scanStorage(options)
    expect(snapshot.tools.map((tool) => tool.id)).toEqual([
      'codex',
      'claude',
      'opencode',
      'orchestos',
    ])
    expect(snapshot.totalBytes).toBe(paths.length * 20)
    expect(snapshot.reclaimableBytes).toBe(8 * 20)
    for (const id of [
      'codex-old-versions',
      'codex-cache',
      'codex-sessions',
      'codex-images',
      'codex-other',
      'claude-sessions',
      'claude-other',
      'orchestos-nightly',
      'orchestos-chat-cache',
      'orchestos-chat-sessions',
      'orchestos-other',
    ]) {
      expect(category(id).bytes).toBe(20)
      expect(category(id).files).toBe(1)
    }
    expect(category('opencode').bytes).toBe(40)
    expect(category('claude-other').note).toBe('Auto-clean after 30 days')
    expect(category('codex-sessions').preselected).toBe(false)
    expect(category('codex-cache').preselected).toBe(true)
  })
  test('age thresholds, Claude settings and nested session folders', () => {
    file('.codex/sessions/recent.jsonl', 20, 15)
    file('.claude/projects/p/one.jsonl', 30, 50)
    file('.claude/projects/p/one/subagents/agent.jsonl', 40, 50)
    file('.orchestos/general-chat/claude/projects/p/two.jsonl', 50, 50)
    file('.claude/settings.json')
    writeFileSync(join(home, '.claude/settings.json'), JSON.stringify({ cleanupPeriodDays: 14 }))
    expect(category('codex-sessions').bytes).toBe(0)
    expect(
      scanStorage({ ...options, olderThanDays: 7 }).candidates.some((row) =>
        row.path.endsWith('recent.jsonl'),
      ),
    ).toBe(true)
    expect(scanStorage({ ...options, olderThanDays: 90 }).candidates).toHaveLength(0)
    expect(category('claude-sessions').bytes).toBe(70)
    expect(category('orchestos-chat-sessions').bytes).toBe(50)
    expect(category('claude-other').note).toBe('Auto-clean after 14 days')
    expect(() => scanStorage({ ...options, timeoutMs: -1 })).toThrow('timed out')
  })
})

describe('cleanup protections', () => {
  test('protected files, live sessions, current release and worktree survive all selections', () => {
    const protectedFiles = [
      '.codex/cache/auth.json',
      '.codex/cache/state.sqlite',
      '.codex/cache/state.sqlite-wal',
      '.codex/cache/settings.local.json',
      '.codex/cache/config.toml',
      '.codex/cache/memory/note',
      '.claude/projects/p/memory/note',
      '.codex/packages/pkg/releases/new/bin',
      '.orchestos/nightly/worktree/keep',
      '.orchestos/nightly/2020-01-01/memory/note',
    ].map((path) => file(path))
    const active = file('.codex/cache/live.jsonl', 10, 0)
    protectedFiles.push(active)
    symlinkSync('releases/new', join(home, '.codex/packages/pkg/current'))
    const oldVersion = file('.codex/packages/pkg/releases/old/bin')
    const cache = file('.codex/cache/clean/me')
    const nightly = file('.orchestos/nightly/2020-01-01/clean')
    const roots = ['.codex', '.claude', '.orchestos'].map((root) => join(home, root))
    const candidates = scanStorage(options).candidates
    const result = cleanStorage([...new Set(candidates.map((row) => row.category))], options)
    expect(result).toEqual({ freedBytes: 60, files: 3 })
    for (const path of protectedFiles) expect(existsSync(path)).toBe(true)
    for (const path of [oldVersion, cache, nightly]) expect(existsSync(path)).toBe(false)
    expect(existsSync(dirname(cache))).toBe(false)
    roots.forEach((root) => expect(existsSync(root)).toBe(true))
    expect(lstatSync(join(home, '.codex/packages/pkg/current')).isSymbolicLink()).toBe(true)
  })
  test('links are removed as links; linked ancestors and roots never expose external files', () => {
    const outside = file('outside/keep', 100)
    mkdirSync(join(home, '.codex/cache'), { recursive: true })
    symlinkSync(join(home, 'outside'), join(home, '.codex/cache/link'))
    const link = join(home, '.codex/cache/link')
    expect(category('codex-cache').bytes).toBe(lstatSync(link).size)
    expect(cleanStorage(['codex-cache'], options).files).toBe(1)
    expect(existsSync(outside)).toBe(true)
    symlinkSync(join(home, 'outside'), join(home, '.claude'))
    expect(scanStorage(options).snapshot.tools.some((tool) => tool.id === 'claude')).toBe(false)
    expect(cleanStorage(['claude-sessions'], options).files).toBe(0)
  })
  test('cleanup rescans instead of trusting a stale snapshot', () => {
    const path = file('.codex/sessions/old.jsonl')
    expect(category('codex-sessions').files).toBe(1)
    utimesSync(path, new Date(now), new Date(now))
    expect(cleanStorage(['codex-sessions'], options).files).toBe(0)
    expect(existsSync(path)).toBe(true)
  })
})

describe('API and retention', () => {
  test('unknown and read-only categories, malformed input and ages return 400', async () => {
    for (const body of [
      { categories: ['nope'], olderThanDays: 30 },
      { categories: ['codex-other'], olderThanDays: 30 },
      { categories: ['opencode'], olderThanDays: 30 },
      { categories: ['codex-cache'], olderThanDays: 0 },
      { categories: ['/tmp'], olderThanDays: 30 },
      null,
      [],
    ])
      expect((await handleApiStorageClean(request('clean', body), options)).status).toBe(400)
    expect(
      handleApiStorage(new URL('http://localhost/api/storage?olderThanDays=2'), options).status,
    ).toBe(400)
    expect(
      (await handleApiStorageRetention(request('retention', { days: 2 }, 'PUT'), options)).status,
    ).toBe(400)
    expect(
      (await handleApiStorageRetention(request('retention', null, 'PUT'), options)).status,
    ).toBe(400)
    const invalid = new Request('http://localhost', { method: 'POST', body: '{' })
    expect((await handleApiStorageClean(invalid, options)).status).toBe(400)
  })
  test('GET, POST and PUT use injected home; default Off deletes nothing; retention only cleans sessions', async () => {
    const old = file('.codex/sessions/old.jsonl')
    const claude = file('.claude/projects/p/old.jsonl')
    const orchestos = file('.orchestos/general-chat/sessions/old.jsonl')
    const cache = file('.codex/cache/keep')
    expect(readRetention(options)).toBe(0)
    expect(runRetention(options)).toEqual({ freedBytes: 0, files: 0 })
    const offTimer = startStorageRetention(options)
    offTimer.stop()
    expect(existsSync(old)).toBe(true)
    const put = await handleApiStorageRetention(request('retention', { days: 30 }, 'PUT'), options)
    expect(await put.json()).toEqual({ retentionDays: 30 })
    expect(JSON.parse(readFileSync(join(home, '.orchestos/storage.json'), 'utf8'))).toEqual({
      sessionRetentionDays: 30,
    })
    expect(
      (await handleApiStorage(new URL('http://localhost/api/storage'), options).json())
        .retentionDays,
    ).toBe(30)
    expect(runRetention(options)).toEqual({ freedBytes: 60, files: 3 })
    for (const path of [old, claude, orchestos]) expect(existsSync(path)).toBe(false)
    expect(existsSync(cache)).toBe(true)
    expect(
      await (
        await handleApiStorageClean(
          request('clean', { categories: ['codex-cache'], olderThanDays: 30 }),
          options,
        )
      ).json(),
    ).toEqual({ freedBytes: 20, files: 1 })
    writeRetention(0, options)
    expect(readRetention(options)).toBe(0)
  })
})

describe('chat transcripts', () => {
  test('deleting a chat removes exactly its transcripts; archiving preserves them', () => {
    const session = createChatSession({ agent: 'codex', projectId: null })
    setClaudeChatSession(session.id, 'claude-one', 'hash', 1)
    setCodexChatThread(session.id, 'codex-one', 'hash')
    const targets = [
      file('.claude/projects/p/claude-one.jsonl'),
      file('.claude/projects/p/claude-one/subagents/agent.jsonl'),
      file('.codex/sessions/2020/rollout-codex-one.jsonl'),
      file('.orchestos/general-chat/claude/projects/p/claude-one.jsonl'),
      file('.orchestos/general-chat/sessions/rollout-codex-one.jsonl'),
    ]
    const survivors = [
      file('.claude/projects/p/claude-other.jsonl'),
      file('.codex/sessions/rollout-codex-other.jsonl'),
      file('.claude/projects/p/memory/claude-one.jsonl'),
    ]
    try {
      const url = new URL(`http://localhost/api/chat/sessions/${session.id}`)
      expect(handleApiChatSessionArchive(url).status).toBe(200)
      targets.forEach((path) => expect(existsSync(path)).toBe(true))
      expect(handleApiChatSessionDelete(url, options).status).toBe(200)
      expect(getChatSession(session.id)).toBe(null)
      targets.forEach((path) => expect(existsSync(path)).toBe(false))
      survivors.forEach((path) => expect(existsSync(path)).toBe(true))
    } finally {
      deleteChatSession(session.id)
    }
  })
  test('unsafe IDs and symlinked projects do not reach files outside roots', () => {
    const outside = file('outside/claude-one.jsonl')
    mkdirSync(join(home, '.claude/projects'), { recursive: true })
    symlinkSync(join(home, 'outside'), join(home, '.claude/projects/link'))
    removeChatTranscripts({ claudeSessionId: 'claude-one', codexThreadId: null }, options)
    removeChatTranscripts(
      { claudeSessionId: '../outside/claude-one', codexThreadId: '../../outside/claude-one' },
      options,
    )
    expect(existsSync(outside)).toBe(true)
  })
})
