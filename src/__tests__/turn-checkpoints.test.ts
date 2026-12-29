import { afterEach, describe, expect, it, setDefaultTimeout } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readlinkSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileNoticeUpdate } from '../chat/context-delta.ts'
import {
  beginTurnCheckpoint,
  checkpointProbes,
  pendingFileNotice,
  previewChanges,
  restoreChanges,
  sessionTurnChanges,
} from '../chat/turn-checkpoints.ts'
import { handleApiChat } from '../dashboard/handlers/chat.ts'
import {
  handleApiChatSessionChanges,
  handleApiChatSessionMessages,
  handleApiChatSessionRewind,
} from '../dashboard/handlers/chat-sessions.ts'
import { stopActiveChatTurn } from '../dashboard/handlers/chat-turn-registry.ts'
import { createChatSession, listChatMessages } from '../db/chat-sessions.ts'
import { beginTurn, commitTurnSuccess } from '../db/chat-turns.ts'
import { getProject, purgeProject, upsertProject } from '../db/projects.ts'
import { insertRun } from '../db/runs.ts'
import { db } from '../db/sqlite.ts'
import { cliChatAdapterFor } from '../run/executors/chat-adapters.ts'
import { uninstrumentedReadAudit } from '../run/read-audit.ts'

// Cada respuesta son decenas de procesos git.
setDefaultTimeout(60_000)

const roots: string[] = []
const probes = { ...checkpointProbes }
afterEach(() => {
  Object.assign(checkpointProbes, probes)
  for (const root of roots.splice(0)) {
    const project = getProject(root)
    if (project) purgeProject(project.id)
    rmSync(root, { recursive: true, force: true })
  }
})

const git = (root: string, ...args: string[]) =>
  execFileSync(
    'git',
    ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args],
    { cwd: root, encoding: 'utf8', stdio: 'pipe' },
  )

const write = (root: string, path: string, content: string | Uint8Array) => {
  mkdirSync(dirname(join(root, path)), { recursive: true })
  writeFileSync(join(root, path), content)
}
const read = (root: string, path: string) =>
  existsSync(join(root, path)) ? readFileSync(join(root, path), 'utf8') : null

function repo(files: Record<string, string> = {}, commit = true) {
  const root = mkdtempSync(join(tmpdir(), 'orchestos-undo-'))
  roots.push(root)
  git(root, 'init', '-q')
  for (const [path, content] of Object.entries(files)) write(root, path, content)
  if (commit) {
    git(root, 'add', '-A')
    git(root, 'commit', '-q', '--allow-empty', '-m', 'base')
  }
  return root
}

function chat(root: string) {
  upsertProject(root, { name: 'undo' } as never, '')
  const projectId = getProject(root)?.id as string
  const session = createChatSession({ projectId, agent: 'claude', mode: 'code' })
  const claim = () => {
    const result = beginTurn({
      sessionId: session.id,
      projectId,
      requestKey: randomUUID(),
      inputFingerprint: 'x',
      owner: 'test',
    })
    if (result.kind !== 'claimed') throw new Error(result.kind)
    return result.turn.id
  }
  const commit = (turnId: string) =>
    commitTurnSuccess({
      turnId,
      owner: 'test',
      run: {
        project_id: projectId,
        prompt: 'p',
        task_class: 'chat',
        model: 'm',
        provider: 'claude',
        status: 'done',
        input_tokens: 0,
        output_tokens: 0,
        usd_cost: 0,
      } as never,
      userContent: 'do it',
      assistantContent: 'done',
      envelope: {},
    })
  /** Una respuesta completa: foto, cambios del "agente", foto, commit. */
  const reply = async (change: () => void) => {
    const turnId = claim()
    const checkpoint = await beginTurnCheckpoint({ turnId, projectId, root })
    change()
    await checkpoint?.finish()
    commit(turnId)
    return turnId
  }
  const scope = (turnId: string) => ({ root, projectId, sessionId: session.id, turnId })
  const preview = (turnId: string, action: 'undo' | 'redo' = 'undo') =>
    previewChanges({ ...scope(turnId), action })
  const restore = async (turnId: string, action: 'undo' | 'redo' = 'undo') => {
    const { fingerprint } = await preview(turnId, action)
    return restoreChanges({ ...scope(turnId), action, fingerprint })
  }
  return { projectId, session, claim, commit, reply, scope, preview, restore }
}

describe('USO.74.2 — undo the files of a reply', () => {
  it('undoes and redoes byte for byte, leaving everything else alone', async () => {
    const root = repo({
      'changed.txt': 'one\n',
      'gone.txt': 'bye\n',
      'untouched.txt': 'u\n',
      '.gitignore': 'ignored.log\n',
    })
    write(root, 'changed.txt', 'dirty before the reply\n')
    write(root, 'untouched.txt', 'dirty, never touched\n')
    write(root, 'ignored.log', 'log')
    const binary = Uint8Array.from([0, 255, 13, 10, 0, 7])
    write(root, 'bin.dat', binary)
    write(root, 'run.sh', '#!/bin/sh\n')
    chmodSync(join(root, 'run.sh'), 0o755)
    symlinkSync('untouched.txt', join(root, 'link'))
    // Windows no admite `*` ni saltos de línea en un nombre, y no tiene bit de ejecución.
    const windows = process.platform === 'win32'
    const odd = windows ? 'od d á name.txt' : 'od d á*\nname.txt'
    const files = windows ? 6 : 7
    write(root, odd, 'odd\n')
    const indexBefore = git(root, 'ls-files', '-s')
    const c = chat(root)
    const turn = await c.reply(() => {
      write(root, 'changed.txt', 'new\n')
      rmSync(join(root, 'gone.txt'))
      write(root, 'deep/nested/created.txt', 'made\n')
      write(root, 'bin.dat', Uint8Array.from([9, 0, 9]))
      chmodSync(join(root, 'run.sh'), 0o644)
      rmSync(join(root, 'link'))
      symlinkSync('changed.txt', join(root, 'link'))
      write(root, odd, 'odd changed\n')
    })
    write(root, 'mine.txt', 'created by the user afterwards\n')
    expect(sessionTurnChanges(c.session.id).get(turn)).toEqual({
      files,
      state: 'applied',
      canRedo: false,
    })

    await c.restore(turn)
    expect(read(root, 'changed.txt')).toBe('dirty before the reply\n')
    expect(read(root, 'gone.txt')).toBe('bye\n')
    expect(existsSync(join(root, 'deep'))).toBe(false)
    expect(new Uint8Array(readFileSync(join(root, 'bin.dat')))).toEqual(binary)
    if (!windows) expect(lstatSync(join(root, 'run.sh')).mode & 0o111).not.toBe(0)
    expect(readlinkSync(join(root, 'link'))).toBe('untouched.txt')
    expect(read(root, odd)).toBe('odd\n')
    expect(read(root, 'untouched.txt')).toBe('dirty, never touched\n')
    expect(read(root, 'mine.txt')).toBe('created by the user afterwards\n')
    expect(read(root, 'ignored.log')).toBe('log')
    expect(git(root, 'ls-files', '-s')).toBe(indexBefore)
    const saved = `refs/orchestos/undone/${turn}`
    expect(git(root, 'show', `${saved}:changed.txt`)).toBe('new\n')
    expect(sessionTurnChanges(c.session.id).get(turn)).toEqual({
      files,
      state: 'undone',
      canRedo: true,
    })

    await c.restore(turn, 'redo')
    expect(read(root, 'changed.txt')).toBe('new\n')
    expect(read(root, 'gone.txt')).toBe(null)
    expect(read(root, 'deep/nested/created.txt')).toBe('made\n')
    expect(new Uint8Array(readFileSync(join(root, 'bin.dat')))).toEqual(Uint8Array.from([9, 0, 9]))
    if (!windows) expect(lstatSync(join(root, 'run.sh')).mode & 0o111).toBe(0)
    expect(readlinkSync(join(root, 'link'))).toBe('changed.txt')
    expect(read(root, odd)).toBe('odd changed\n')
    expect(pendingFileNotice(c.session.id).notices).toEqual([])
  })

  it('undoing the first reply also undoes the later ones, and warns about later edits', async () => {
    const root = repo({ 'a.txt': '0\n', 'b.txt': '0\n' })
    const c = chat(root)
    const first = await c.reply(() => write(root, 'a.txt', '1\n'))
    await c.reply(() => {
      write(root, 'a.txt', '2\n')
      write(root, 'b.txt', '2\n')
    })
    write(root, 'b.txt', 'hand edit\n')
    const preview = await c.preview(first)
    expect(preview.files).toEqual([
      { path: 'a.txt', effect: 'restore', editedLater: false },
      { path: 'b.txt', effect: 'restore', editedLater: true },
    ])
    write(root, 'b.txt', 'edited after the preview\n')
    await expect(
      restoreChanges({ ...c.scope(first), action: 'undo', fingerprint: preview.fingerprint }),
    ).rejects.toThrow('Files changed')
    expect(read(root, 'a.txt')).toBe('2\n')
    await c.restore(first)
    expect([read(root, 'a.txt'), read(root, 'b.txt')]).toEqual(['0\n', '0\n'])
    expect(git(root, 'show', `refs/orchestos/undone/${first}:b.txt`)).toBe(
      'edited after the preview\n',
    )
    const update = fileNoticeUpdate(pendingFileNotice(c.session.id).notices)
    expect(update).toContain('The user undid your file changes: a.txt, b.txt')
    c.commit(c.claim())
    await expect(c.preview(first, 'redo')).rejects.toThrow('Nothing to redo')
  })

  it('blocks while another session of the project is replying', async () => {
    const root = repo({ 'a.txt': '0\n' })
    const c = chat(root)
    const turn = await c.reply(() => write(root, 'a.txt', '1\n'))
    chat(root).claim()
    await expect(c.restore(turn)).rejects.toThrow('still running')
    expect(read(root, 'a.txt')).toBe('1\n')
  })

  it('leaves out what a task committed during the reply', async () => {
    const root = repo({ 'a.txt': '0\n', 'task.txt': '0\n' })
    const c = chat(root)
    const turn = await c.reply(() => {
      write(root, 'task.txt', 'by the task\n')
      git(root, 'commit', '-qam', 'task')
      const run = insertRun({
        project_id: c.projectId,
        prompt: 'p',
        task_class: 'code',
        model: 'm',
        provider: 'claude',
        status: 'done',
        input_tokens: 0,
        output_tokens: 0,
        usd_cost: 0,
      } as never)
      db.run('UPDATE runs SET commit_sha = ? WHERE id = ?', [
        git(root, 'rev-parse', 'HEAD').trim(),
        run,
      ])
      write(root, 'a.txt', '1\n')
    })
    expect((await c.preview(turn)).files.map((file) => file.path)).toEqual(['a.txt'])
  })

  it('never deletes a file the reply only un-ignored', async () => {
    const root = repo({ '.gitignore': 'secret.env\n' })
    write(root, 'secret.env', 'KEY=1')
    const c = chat(root)
    const turn = await c.reply(() => write(root, '.gitignore', '\n'))
    expect((await c.preview(turn)).files.map((file) => file.path)).toEqual(['.gitignore'])
    await c.restore(turn)
    expect(read(root, 'secret.env')).toBe('KEY=1')
  })

  it('refuses to restore through something that would destroy other files', async () => {
    const root = repo({ a: 'file\n' })
    const c = chat(root)
    const turn = await c.reply(() => rmSync(join(root, 'a')))
    write(root, 'a/mine.txt', 'keep me')
    await expect(c.restore(turn)).rejects.toThrow('Cannot restore')
    expect(read(root, 'a/mine.txt')).toBe('keep me')
  })

  it('rolls back when restoring fails halfway', async () => {
    const root = repo({ 'a.txt': '0\n', 'locked/b.txt': '0\n' })
    const c = chat(root)
    const turn = await c.reply(() => {
      write(root, 'a.txt', '1\n')
      write(root, 'locked/b.txt', '1\n')
      write(root, 'new.txt', '1\n')
    })
    const { beforeReplace } = checkpointProbes
    // En Windows una carpeta de solo lectura admite cambios: el fallo se provoca en la escritura.
    if (process.platform === 'win32')
      checkpointProbes.beforeReplace = (path) => {
        if (path === 'locked/b.txt') throw new Error('EACCES')
      }
    else chmodSync(join(root, 'locked'), 0o555)
    try {
      await expect(c.restore(turn)).rejects.toThrow('Restore failed')
    } finally {
      checkpointProbes.beforeReplace = beforeReplace
      chmodSync(join(root, 'locked'), 0o755)
    }
    expect([read(root, 'a.txt'), read(root, 'locked/b.txt'), read(root, 'new.txt')]).toEqual([
      '1\n',
      '1\n',
      '1\n',
    ])
    expect(sessionTurnChanges(c.session.id).get(turn)?.state).toBe('applied')
  })

  it.skipIf(process.platform !== 'win32')(
    'undoes inside a folder with the Windows read-only attribute',
    async () => {
      const root = repo({ 'locked/b.txt': '0\n' })
      const c = chat(root)
      const turn = await c.reply(() => write(root, 'locked/b.txt', '1\n'))
      chmodSync(join(root, 'locked'), 0o555)
      try {
        await c.restore(turn)
      } finally {
        chmodSync(join(root, 'locked'), 0o755)
      }
      expect(read(root, 'locked/b.txt')).toBe('0\n')
    },
  )

  it('works without commits; without git or when the snapshot fails there is no undo', async () => {
    const empty = repo({ 'a.txt': '0\n' }, false)
    const c = chat(empty)
    const turn = await c.reply(() => write(empty, 'a.txt', '1\n'))
    await c.restore(turn)
    expect(read(empty, 'a.txt')).toBe('0\n')

    const plain = mkdtempSync(join(tmpdir(), 'orchestos-plain-'))
    roots.push(plain)
    expect(await beginTurnCheckpoint({ turnId: 'x', projectId: 'p', root: plain })).toBeNull()

    const broken = repo()
    mkdirSync(join(broken, 'nested'))
    git(join(broken, 'nested'), 'init', '-q')
    expect(await beginTurnCheckpoint({ turnId: 'x', projectId: 'p', root: broken })).toBeNull()
  })
})

describe('USO.74.2 — races, git conversions and pruning', () => {
  const bytes = (root: string, path: string) => readFileSync(join(root, path), 'latin1')

  it('keeps an edit made while restoring and puts back what it had restored', async () => {
    const root = repo({ 'a.txt': '0\n', 'b.txt': '0\n', 'c.txt': '0\n' })
    const c = chat(root)
    const turn = await c.reply(() => {
      for (const name of ['a.txt', 'b.txt', 'c.txt']) write(root, name, '1\n')
    })
    checkpointProbes.beforeReplace = (path) => {
      if (path === 'c.txt') {
        write(root, 'c.txt', 'mine\n')
        // Edición sobre una ruta ya restaurada: la vuelta atrás tampoco la pisa.
        write(root, 'b.txt', 'also mine\n')
      }
    }
    await expect(c.restore(turn)).rejects.toThrow('Files changed, review again')
    expect([read(root, 'a.txt'), read(root, 'b.txt'), read(root, 'c.txt')]).toEqual([
      '1\n',
      'also mine\n',
      'mine\n',
    ])
    expect(git(root, 'status', '--porcelain')).not.toContain('.orchestos-restore')
    expect(sessionTurnChanges(c.session.id).get(turn)?.state).toBe('applied')
  })

  it('rolling back gives a deleted file its permissions back', async () => {
    const root = repo({ 'z.txt': '0\n' })
    const c = chat(root)
    const turn = await c.reply(() => {
      write(root, 'a.txt', 'secret\n')
      chmodSync(join(root, 'a.txt'), 0o600)
      write(root, 'z.txt', '1\n')
    })
    checkpointProbes.beforeReplace = (path) => {
      if (path === 'z.txt') write(root, 'z.txt', 'mine\n')
    }
    await expect(c.restore(turn)).rejects.toThrow('Files changed')
    expect(read(root, 'a.txt')).toBe('secret\n')
    if (process.platform !== 'win32') expect(statSync(join(root, 'a.txt')).mode & 0o777).toBe(0o600)
  })

  it('does not delete a file edited while restoring', async () => {
    const root = repo()
    const c = chat(root)
    const turn = await c.reply(() => write(root, 'new.txt', '1\n'))
    checkpointProbes.beforeReplace = () => write(root, 'new.txt', 'mine\n')
    await expect(c.restore(turn)).rejects.toThrow('Files changed')
    expect(read(root, 'new.txt')).toBe('mine\n')
  })

  for (const [name, setup] of [
    ['eol=lf', (root: string) => write(root, '.gitattributes', '*.txt text eol=lf\n')],
    ['core.autocrlf', (root: string) => void git(root, 'config', 'core.autocrlf', 'true')],
  ] as const)
    it(`restores exact bytes with ${name}`, async () => {
      const root = repo()
      setup(root)
      write(root, 'crlf.txt', 'a\r\nb\r\n')
      write(root, 'mixed.txt', 'a\r\nb\nc\r\n')
      git(root, 'add', '-A')
      git(root, 'commit', '-qm', 'files')
      const index = git(root, 'ls-files', '-s')
      const c = chat(root)
      const turn = await c.reply(() => {
        write(root, 'crlf.txt', 'x\r\ny\n')
        write(root, 'mixed.txt', 'z\n')
      })
      await c.restore(turn)
      expect(bytes(root, 'crlf.txt')).toBe('a\r\nb\r\n')
      expect(bytes(root, 'mixed.txt')).toBe('a\r\nb\nc\r\n')
      await c.restore(turn, 'redo')
      expect(bytes(root, 'crlf.txt')).toBe('x\r\ny\n')
      expect(bytes(root, 'mixed.txt')).toBe('z\n')
      expect(git(root, 'ls-files', '-s')).toBe(index)

      const { fingerprint } = await c.preview(turn)
      write(root, 'crlf.txt', 'x\ny\n')
      await expect(
        restoreChanges({ ...c.scope(turn), action: 'undo', fingerprint }),
      ).rejects.toThrow('Files changed')
      expect(bytes(root, 'crlf.txt')).toBe('x\ny\n')
    })

  it('keeps tracked ignored files and drops newly ignored ones in raw mode', async () => {
    const root = repo({ 'kept.log': '0\n' })
    git(root, 'config', 'core.autocrlf', 'true')
    write(root, '.gitignore', '*.log\n')
    const c = chat(root)
    await c.reply(() => write(root, 'other.env', 'KEY=1\n'))
    write(root, '.gitignore', '*.log\n*.env\n')
    const turn = await c.reply(() => write(root, 'kept.log', '1\n'))
    expect((await c.preview(turn)).files.map((file) => file.path)).toEqual(['kept.log'])
    const before = db
      .query<{ tree_before: string }, [string]>(
        'SELECT tree_before FROM chat_turn_checkpoints WHERE turn_id = ?',
      )
      .get(turn)?.tree_before as string
    expect(git(root, 'ls-tree', '--name-only', before)).not.toContain('other.env')
  })

  it('offers no undo when the conversion cannot be bypassed', async () => {
    const old = repo({ 'a.txt': '0\n' })
    git(old, 'config', 'core.autocrlf', 'true')
    checkpointProbes.attrSource = async () => false
    expect(await beginTurnCheckpoint({ turnId: 'x', projectId: 'p', root: old })).toBeNull()
    checkpointProbes.attrSource = probes.attrSource

    const info = repo({ 'a.txt': '0\n' })
    write(info, '.git/info/attributes', '*.txt text eol=crlf\n')
    expect(await beginTurnCheckpoint({ turnId: 'x', projectId: 'p', root: info })).toBeNull()

    const root = repo({ 'a.txt': '0\n' })
    const c = chat(root)
    const turn = await c.reply(() => {
      write(root, 'a.txt', '1\n')
      write(root, '.gitattributes', '*.txt text eol=lf\n')
    })
    expect(sessionTurnChanges(c.session.id).has(turn)).toBe(false)
  })

  it('prunes only its own refs', async () => {
    const root = repo({ 'a.txt': '0\n' })
    const tree = git(root, 'rev-parse', 'HEAD^{tree}').trim()
    const old = execFileSync(
      'git',
      ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit-tree', tree, '-m', 'old'],
      {
        cwd: root,
        encoding: 'utf8',
        env: { ...process.env, GIT_COMMITTER_DATE: '2000-01-01T00:00:00Z' },
      },
    ).trim()
    for (const ref of ['other/x', 'undone/x']) git(root, 'update-ref', `refs/orchestos/${ref}`, old)
    await chat(root).reply(() => {})
    const refs = git(root, 'for-each-ref', '--format=%(refname)')
    expect(refs).toContain('refs/orchestos/other/x')
    expect(refs).not.toContain('refs/orchestos/undone/x')
  })
})

describe('USO.74.2 — through the chat handlers', () => {
  const adapter = () =>
    cliChatAdapterFor('claude') as NonNullable<ReturnType<typeof cliChatAdapterFor>>
  const original = { runTurn: adapter().runTurn, validate: adapter().validateModel }
  afterEach(() => {
    adapter().runTurn = original.runTurn
    adapter().validateModel = original.validate
  })

  const fake = (work: (input: Parameters<typeof original.runTurn>[0]) => Promise<void>) => {
    adapter().validateModel = () => null
    adapter().runTurn = async (input) => {
      await work(input)
      return {
        text: 'done',
        model: 'fake',
        resultLabel: 'fake',
        inputTokens: 0,
        outputTokens: 0,
        readAudit: uninstrumentedReadAudit(),
      } as never
    }
  }

  const send = (c: ReturnType<typeof chat>, message: string) =>
    handleApiChat(
      new Request('http://localhost:1/api/chat', {
        method: 'POST',
        headers: { 'x-orchestos-project-id': c.projectId },
        body: JSON.stringify({ message, sessionId: c.session.id, agent: 'claude' }),
      }),
    )

  const call = async (
    c: ReturnType<typeof chat>,
    handler: (req: Request, url: URL) => Response | Promise<Response>,
    path: string,
    body?: unknown,
  ) => {
    const url = new URL(`http://localhost/api/chat/sessions/${c.session.id}/${path}`)
    const response = await handler(
      new Request(url, {
        method: body ? 'POST' : 'GET',
        headers: { 'x-orchestos-project-id': c.projectId },
        ...(body ? { body: JSON.stringify(body) } : {}),
      }),
      url,
    )
    return { status: response.status, body: (await response.json()) as any }
  }

  it('marks the reply, tells the agent once, and rewinds with or without the files', async () => {
    const root = repo({ 'a.txt': '0\n' })
    const c = chat(root)
    const prompts: string[] = []
    let next = '1\n'
    fake(async (input) => {
      prompts.push(input.message)
      write(root, 'a.txt', next)
    })
    expect((await send(c, 'first')).status).toBe(200)
    next = '2\n'
    expect((await send(c, 'second')).status).toBe(200)
    const messages = (await call(c, (_req, url) => handleApiChatSessionMessages(url), 'messages'))
      .body
    expect(messages.filter((row: any) => row.changes).map((row: any) => row.role)).toEqual([
      'assistant',
      'assistant',
    ])

    const second = messages[2]
    const kept = await call(c, handleApiChatSessionRewind, 'rewind', { messageId: second.id })
    expect(kept.status).toBe(200)
    expect(read(root, 'a.txt')).toBe('2\n')
    expect(listChatMessages(c.session.id)).toHaveLength(2)

    const first = listChatMessages(c.session.id)[0]
    const turnId = first?.turn_id as string
    const stale = await call(c, handleApiChatSessionRewind, 'rewind', {
      messageId: first?.id,
      restoreFiles: true,
      fingerprint: 'stale',
    })
    expect(stale.status).toBe(409)
    expect(listChatMessages(c.session.id)).toHaveLength(2)
    const preview = await call(c, handleApiChatSessionChanges, `changes?turn=${turnId}&action=undo`)
    // La segunda respuesta se conservó al recortar: el archivo ya no es el que dejó la primera.
    expect(preview.body.files).toEqual([{ path: 'a.txt', effect: 'restore', editedLater: true }])
    const restored = await call(c, handleApiChatSessionRewind, 'rewind', {
      messageId: first?.id,
      restoreFiles: true,
      fingerprint: preview.body.fingerprint,
    })
    expect(restored.status).toBe(200)
    expect(read(root, 'a.txt')).toBe('0\n')
    expect(listChatMessages(c.session.id)).toHaveLength(0)

    fake(async (input) => {
      prompts.push(input.message)
    })
    await send(c, 'third')
    await send(c, 'fourth')
    expect(prompts.at(-2)).toContain('The user undid your file changes: a.txt')
    expect(prompts.at(-1)).not.toContain('undid your file changes')
  }, 60_000)

  it('offers check_result instead of verify_project and marks the reply unchecked', async () => {
    const root = repo({ 'a.txt': '0\n' })
    const c = chat(root)
    let offered: Parameters<typeof original.runTurn>[0] | undefined
    fake(async (input) => {
      offered = input
      write(root, 'a.txt', '1\n')
    })
    const response = await handleApiChat(
      new Request('http://localhost:1/api/chat', {
        method: 'POST',
        headers: { 'x-orchestos-project-id': c.projectId },
        body: JSON.stringify({
          message: 'change',
          sessionId: c.session.id,
          agent: 'claude',
          approvalMode: 'full',
        }),
      }),
    )
    expect(response.status).toBe(200)
    expect(offered?.mcpOffer?.tools).toContain('check_result')
    expect(offered?.mcpOffer?.tools).not.toContain('verify_project')
    expect(offered?.mcpOffer?.session).toBe(c.session.id)
    expect(offered?.system).toContain('mcp__orchestos__check_result')
    const [changes] = [...sessionTurnChanges(c.session.id).values()]
    expect(changes?.check).toEqual({ state: 'unverified' })
  }, 60_000)

  it('checks the fingerprint even when nothing is left to undo', async () => {
    const root = repo({ 'a.txt': '0\n' })
    const c = chat(root)
    const turn = await c.reply(() => write(root, 'a.txt', '1\n'))
    await c.restore(turn)
    const message = listChatMessages(c.session.id)[0]
    const response = await call(c, handleApiChatSessionRewind, 'rewind', {
      messageId: message?.id,
      restoreFiles: true,
      fingerprint: 'stale',
    })
    expect(response.status).toBe(409)
    expect(listChatMessages(c.session.id)).toHaveLength(2)
  }, 60_000)

  it('keeps the undo of a cancelled reply', async () => {
    const root = repo({ 'a.txt': '0\n' })
    const c = chat(root)
    fake(async () => {
      write(root, 'a.txt', 'half\n')
      stopActiveChatTurn(c.session.id)
      throw new Error('aborted')
    })
    await send(c, 'stop me')
    const turn = db
      .query<{ id: string }, [string]>('SELECT id FROM chat_turns WHERE session_id = ?')
      .get(c.session.id)?.id as string
    expect(sessionTurnChanges(c.session.id).get(turn)?.files).toBe(1)
    await c.restore(turn)
    expect(read(root, 'a.txt')).toBe('0\n')
  }, 60_000)
})
