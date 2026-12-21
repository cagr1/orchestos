import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  unlinkSync,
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
import { cleanStorage, removeStorageFiles } from './clean.ts'
import { readRetention, runRetention, startStorageRetention, writeRetention } from './retention.ts'
import {
  DAY,
  isOrphanCwd,
  orphanKind,
  protectedStoragePath,
  type StorageOptions,
  scanStorage,
} from './scan.ts'
import { removeChatTranscripts, removeSessionsUnder } from './transcripts.ts'

let home: string
let tmpRoot: string
let options: StorageOptions
const now = Date.now()
function file(path: string, bytes: number | string = 20, age = 40) {
  const full = join(home, path)
  mkdirSync(dirname(full), { recursive: true })
  writeFileSync(full, typeof bytes === 'number' ? 'x'.repeat(bytes) : bytes)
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
  tmpRoot = join(home, 'temp')
  mkdirSync(tmpRoot)
  options = { home, orchestosHome: join(home, '.orchestos'), tmpRoot, now }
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
      'temp',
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

describe('remove sessions under a temporary directory', () => {
  test('removes Claude and Codex sessions whose cwd is inside, preserving outside and active files', () => {
    const dir = join(tmpRoot, 'gate')
    const inside = join(dir, 'project')
    const outside = join(home, 'outside')
    mkdirSync(inside, { recursive: true })
    mkdirSync(outside, { recursive: true })

    const claudeInside = file(
      '.claude/projects/gate/session.jsonl',
      JSON.stringify({ cwd: inside }),
    )
    const claudeOutside = file(
      '.claude/projects/outside/session.jsonl',
      JSON.stringify({ cwd: outside }),
    )
    const codexInside = file(
      '.codex/sessions/2026/12/session-inside.jsonl',
      `${JSON.stringify({ type: 'session_meta', payload: { cwd: inside } })}\n{}`,
    )
    const codexOutside = file(
      '.codex/sessions/2026/12/session-outside.jsonl',
      `${JSON.stringify({ type: 'session_meta', payload: { cwd: outside } })}\n{}`,
    )
    const codexActive = join(home, '.codex/sessions/2026/12/session-active.jsonl')
    mkdirSync(dirname(codexActive), { recursive: true })
    writeFileSync(
      codexActive,
      `${JSON.stringify({ type: 'session_meta', payload: { cwd: inside } })}\n{}`,
    )

    const memory = file('.claude/projects/gate/memory/MEMORY.md', 'keep')
    const result = removeSessionsUnder(dir, options)
    // The gate's own just-written session goes too: its CLI already exited.
    expect(result.files).toBe(3)
    expect(existsSync(claudeInside)).toBe(false)
    expect(existsSync(codexInside)).toBe(false)
    expect(existsSync(codexActive)).toBe(false)
    expect(existsSync(claudeOutside)).toBe(true)
    expect(existsSync(codexOutside)).toBe(true)
    expect(existsSync(memory)).toBe(true)
  })
})

describe('orphaned projects and temporary leftovers', () => {
  test('Claude identifies projects by cwd, reuses it for nested files, and protects active JSONL', () => {
    const temporary = join(tmpRoot, 'project')
    mkdirSync(temporary)
    const missing = file(
      '.claude/projects/ambiguous-name/old.jsonl',
      JSON.stringify({ cwd: join(home, 'missing') }),
      1,
    )
    const nested = file('.claude/projects/ambiguous-name/old/subagents/agent.jsonl', 20, 1)
    const active = file('.claude/projects/ambiguous-name/live.jsonl', 20, 0)
    const temp = file('.claude/projects/temp/old.jsonl', JSON.stringify({ cwd: temporary }), 1)
    const existing = file('.claude/projects/existing/old.jsonl', JSON.stringify({ cwd: home }))
    const { candidates } = scanStorage(options)
    // A temp cwd is a test leftover (preselected); a missing folder elsewhere is real history (not preselected).
    expect(category('claude-orphans')).toMatchObject({ files: 1, preselected: true })
    expect(category('claude-missing')).toMatchObject({ files: 2, preselected: false })
    const paths = (id: string) =>
      candidates
        .filter((row) => row.category === id)
        .map((row) => row.path)
        .sort()
    expect(paths('claude-orphans')).toEqual([temp])
    expect(paths('claude-missing')).toEqual([missing, nested].sort())
    expect(candidates.find((row) => row.path === existing)?.category).toBe('claude-sessions')
    mkdirSync(join(home, '.claude/projects/temp/memory'))
    const real = file('.claude/projects/existing/memory/MEMORY.md', 'keep')
    expect(cleanStorage(['claude-orphans'], options).files).toBe(2)
    expect(existsSync(join(home, '.claude/projects/temp'))).toBe(false)
    expect(existsSync(real)).toBe(true)
    // A folder left with only empty dirs (no session to read a cwd from) is offered too.
    mkdirSync(join(home, '.claude/projects/husk/memory'), { recursive: true })
    expect(cleanStorage(['claude-orphans'], options).files).toBe(1)
    expect(existsSync(join(home, '.claude/projects/husk'))).toBe(false)
    expect(existsSync(real)).toBe(true)
    expect(existsSync(missing)).toBe(true)
    expect(cleanStorage(['claude-missing'], options).files).toBe(2)
    expect(existsSync(active)).toBe(true)
    expect(existsSync(existing)).toBe(true)
  })

  test('Codex uses session_meta on the first line and protects active JSONL', () => {
    const meta = JSON.stringify({ type: 'session_meta', payload: { cwd: join(home, 'missing') } })
    const orphan = file('.codex/sessions/2026/orphan.jsonl', `${meta}\n{broken`, 1)
    const live = file('.codex/sessions/2026/live.jsonl', meta, 0)
    const later = file('.codex/sessions/2026/later.jsonl', `{}\n${meta}`)
    const { candidates } = scanStorage(options)
    expect(category('codex-missing')).toMatchObject({ files: 1, preselected: false })
    expect(candidates.find((row) => row.path === orphan)?.category).toBe('codex-missing')
    expect(candidates.find((row) => row.path === later)?.category).toBe('codex-sessions')
    expect(cleanStorage(['codex-missing'], options).files).toBe(1)
    expect(existsSync(live)).toBe(true)
    expect(existsSync(later)).toBe(true)
  })

  test('un hilo de tarea cuyo worktree ya no existe caduca por edad; la carpeta perdida del usuario no', () => {
    const gone = join(home, 'app/.orchestos/worktrees/t-1')
    const meta = (cwd: string) => JSON.stringify({ type: 'session_meta', payload: { cwd } })
    const old = file('.codex/sessions/2026/old.jsonl', meta(gone), 40)
    const recent = file('.codex/sessions/2026/recent.jsonl', meta(gone), 2)
    const user = file('.codex/sessions/2026/user.jsonl', meta(join(home, 'gone')), 40)
    const claude = file('.claude/projects/wt/old.jsonl', JSON.stringify({ cwd: gone }), 40)
    writeRetention(30, options)
    expect(runRetention(options).files).toBe(2)
    expect([old, claude, recent, user].map((path) => existsSync(path))).toEqual([
      false,
      false,
      true,
      true,
    ])
  })

  test('protected names match regardless of case and a missing cwd under a linked temp root is a test project', () => {
    expect(protectedStoragePath('/r/p/Memory/MEMORY.md', '/r', 0, DAY)).toBe(true)
    expect(protectedStoragePath('/r/p/live.JSONL', '/r', DAY, DAY)).toBe(true)
    const linked = join(home, 'linked-tmp')
    symlinkSync(tmpRoot, linked)
    expect(orphanKind(join(linked, 'gone'), [linked])).toBe('test')
    expect(orphanKind(join(home, 'gone'), [linked])).toBe('missing')
  })

  test('Windows path comparison handles case and checks the directory boundary', () => {
    expect(
      isOrphanCwd(
        'C:\\Users\\A\\AppData\\Local\\Temp\\x',
        'c:\\users\\a\\appdata\\local\\temp',
        'win32',
      ),
    ).toBe(true)
    const child = join(tmpRoot, 'project')
    const sibling = join(home, 'temp-other')
    mkdirSync(child)
    mkdirSync(sibling)
    expect(isOrphanCwd(child, tmpRoot.toUpperCase(), 'win32')).toBe(true)
    expect(isOrphanCwd(sibling, tmpRoot, 'win32')).toBe(false)
  })

  test('Temp counts only old prefixed entries and cleans empty directories', () => {
    const old = file('temp/orchestos-x')
    const recent = file('temp/orchestos-y', 20, 0)
    const unrelated = file('temp/com.apple.z/orchestos-child')
    const empty = join(tmpRoot, 'orchestos-z')
    const leaf = join(empty, 'child')
    mkdirSync(leaf, { recursive: true })
    const oldTime = new Date(now - 2 * DAY)
    utimesSync(empty, oldTime, oldTime)
    const topLevelEmpty = join(tmpRoot, 'writer-lock-empty')
    mkdirSync(topLevelEmpty)
    utimesSync(topLevelEmpty, oldTime, oldTime)
    expect(category('temp-orchestos')).toMatchObject({ bytes: 20, files: 3, preselected: true })
    const dirs = scanStorage(options).candidates.filter((row) => row.kind === 'dir')
    // readdir order differs between macOS and Linux.
    expect(dirs.sort((a, b) => a.path.localeCompare(b.path))).toEqual([
      expect.objectContaining({ path: leaf, bytes: 0 }),
      expect.objectContaining({ path: topLevelEmpty, bytes: 0 }),
    ])
    expect(cleanStorage(['temp-orchestos'], options)).toEqual({
      freedBytes: 20,
      files: 3,
      skipped: 0,
    })
    for (const path of [old, empty, topLevelEmpty]) expect(existsSync(path)).toBe(false)
    for (const path of [recent, unrelated]) expect(existsSync(path)).toBe(true)
  })
})

describe('cleanup protections', () => {
  test('retries read-only files, skips busy files, and continues cleaning', () => {
    const readOnly = file('.codex/cache/a-readonly')
    const busy = file('.codex/cache/b-busy')
    const normal = file('.codex/cache/c-normal')
    chmodSync(readOnly, 0o444)
    let retried = false
    const chmods: [string, number][] = []
    const { candidates } = scanStorage(options)
    const result = removeStorageFiles(candidates, now, {
      chmodSync(path, mode) {
        chmods.push([String(path), Number(mode)])
        chmodSync(path, mode)
        retried = true
      },
      unlinkSync(path) {
        if (path === readOnly && !retried) throw Object.assign(new Error(), { code: 'EPERM' })
        if (path === busy) throw Object.assign(new Error(), { code: 'EBUSY' })
        unlinkSync(path)
      },
    })
    expect(chmods).toEqual([[readOnly, 0o666]])
    expect(result).toEqual({ freedBytes: 40, files: 2, skipped: 1 })
    expect(existsSync(readOnly)).toBe(false)
    expect(existsSync(busy)).toBe(true)
    expect(existsSync(normal)).toBe(false)
  })

  test('an empty directory candidate survives if it gains a file before cleanup', () => {
    const dir = join(tmpRoot, 'orchestos-empty')
    mkdirSync(dir)
    const oldTime = new Date(now - 2 * DAY)
    utimesSync(dir, oldTime, oldTime)
    const { candidates } = scanStorage(options)
    expect(candidates).toHaveLength(1)
    const opened = file('temp/orchestos-empty/new', 20, 0)
    expect(removeStorageFiles(candidates, now).files).toBe(0)
    expect(existsSync(opened)).toBe(true)
  })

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
    expect(result).toEqual({ freedBytes: 60, files: 3, skipped: 0 })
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
    expect(runRetention(options)).toEqual({ freedBytes: 60, files: 3, skipped: 0 })
    for (const path of [old, claude, orchestos]) expect(existsSync(path)).toBe(false)
    expect(existsSync(cache)).toBe(true)
    expect(
      await (
        await handleApiStorageClean(
          request('clean', { categories: ['codex-cache'], olderThanDays: 30 }),
          options,
        )
      ).json(),
    ).toEqual({ freedBytes: 20, files: 1, skipped: 0 })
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
