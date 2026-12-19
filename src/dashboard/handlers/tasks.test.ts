import { afterAll, describe, expect, spyOn, test } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { db } from '../../db/sqlite.ts'
import { getTaskLaunch, taskLaunchSettled } from '../../db/task-launches.ts'
import { deleteTaskRunWatch, getTaskRunWatch, upsertTaskRunWatch } from '../../db/task-run-watch.ts'
import {
  createApprovalRun,
  finishApprovalRun,
  pendingApprovals,
  resolveApproval,
} from '../../run/approvals.ts'
import { taskEngineForCli } from '../../run/executors/task-engines.ts'
import { loadTasks, tasksPath as taskFilePath, updateTaskStatus } from '../../tasks/loader.ts'
import {
  createTaskRecord,
  handleApiTaskLaunch,
  handleApiTasks,
  handleApiTasksCommitRun,
  handleApiTasksCreate,
  handleApiTasksRun,
  loadTaskRows,
  resolveTaskRunProjectId,
  spawnTaskRun,
} from './tasks.ts'

const roots: string[] = []

test('task creation routes required image generation and keeps ordinary tasks on their engine', async () => {
  const root = mkdtempSync(join(tmpdir(), 'orchestos-task-capability-'))
  roots.push(root)
  const probe = spyOn(taskEngineForCli('codex')!, 'findBinary').mockReturnValue('/bin/codex')
  const params = {
    description: 'Create a picture',
    output: ['out.png'],
    engine: 'external',
    executor_model: 'claude-model',
    cli_effort: 'high',
  }
  const create = (id: string, needs?: string[]) =>
    handleApiTasksCreate(
      new Request('http://localhost/api/tasks', {
        method: 'POST',
        body: JSON.stringify({ ...params, id, needs }),
      }),
      root,
    )
  // Codex no corre con modelo vacío: el desvío toma el modelo de un rol de Codex en la config.
  writeFileSync(
    join(root, 'orchestos.config.yaml'),
    'roles:\n  reviewer: { agent: codex, model: codex-test }\n',
  )
  try {
    expect((await create('image', ['image_generation'])).status).toBe(200)
    expect(loadTasks(root).tasks[0]).toMatchObject({
      engine: 'codex',
      executor_model: 'codex-test',
      cli_effort: undefined,
      needs: ['image_generation'],
    })
    probe.mockReturnValue(null)
    const missing = await create('missing', ['image_generation'])
    expect(missing.status).toBe(400)
    expect(await missing.json()).toMatchObject({
      error:
        'This task needs image generation and none of your installed CLIs can do it (Codex can).',
    })
    const pinned = await handleApiTasksCreate(
      new Request('http://localhost/api/tasks', {
        method: 'POST',
        body: JSON.stringify({
          ...params,
          engine: 'codex',
          id: 'pinned',
          needs: ['image_generation'],
        }),
      }),
      root,
    )
    expect(pinned.status).toBe(400)
    expect((await create('ordinary')).status).toBe(200)
    probe.mockReturnValue('/bin/codex')
    writeFileSync(
      join(root, 'orchestos.config.yaml'),
      'roles:\n  executor: { agent: codex, model: test }\n',
    )
    const api = await handleApiTasksCreate(
      new Request('http://localhost/api/tasks', {
        method: 'POST',
        body: JSON.stringify({
          id: 'api-model',
          description: 'Create a picture',
          output: ['out.png'],
          executor_model: 'gpt-4o',
          needs: ['image_generation'],
        }),
      }),
      root,
    )
    expect(api.status).toBe(200)
    expect(loadTasks(root).tasks.map(({ id, engine }) => [id, engine])).toEqual([
      ['image', 'codex'],
      ['ordinary', 'external'],
      ['api-model', 'codex'],
    ])
  } finally {
    probe.mockRestore()
  }
})
test('createTaskRecord persists the requested executor level through YAML reload', () => {
  const root = mkdtempSync(join(tmpdir(), 'orchestos-executor-level-'))
  roots.push(root)
  for (const executor_level of ['mechanical', 'judgment'] as const) {
    const result = createTaskRecord(root, {
      id: executor_level,
      description: 'Level task',
      output: ['out.txt'],
      executor_level,
    })
    expect(result).toEqual({ id: executor_level })
    expect(loadTasks(root).tasks.find((task) => task.id === executor_level)?.executor_level).toBe(
      executor_level,
    )
  }
})
test('createTaskRecord rechaza un criterio dom en un proyecto móvil y lo acepta en uno web', () => {
  const plain = mkdtempSync(join(tmpdir(), 'orchestos-proof-plain-'))
  const web = mkdtempSync(join(tmpdir(), 'orchestos-proof-web-'))
  roots.push(plain, web)
  writeFileSync(join(plain, 'pubspec.yaml'), 'name: app')
  writeFileSync(join(web, 'index.html'), '<h1>hola</h1>')
  const params = {
    description: 'Boton',
    output: ['index.html'],
    acceptance_criteria: [{ kind: 'dom', text: 'hay botón', selector: 'button' }],
  }
  expect(createTaskRecord(plain, { ...params, id: 'plain' })).toEqual({
    error:
      '"acceptance_criteria[0]" This project is not a web app: use `command`, `file` or `judgment` for dom "button"',
    status: 400,
  })
  expect(createTaskRecord(web, { ...params, id: 'web' })).toEqual({ id: 'web' })
})
afterAll(() =>
  roots.forEach((root) => {
    db.run('DELETE FROM task_run_watch WHERE root = ?', [root])
    db.run('DELETE FROM task_launches WHERE root = ?', [root])
    rmSync(root, { recursive: true, force: true })
  }),
)

describe('dashboard task run project binding', () => {
  test('uses the request-selected project id instead of re-resolving by path', () => {
    expect(resolveTaskRunProjectId('/path-that-is-not-registered', 'request-project')).toBe(
      'request-project',
    )
  })
})

describe('dashboard task run session reporting', () => {
  test('rechaza sessionId desconocido sin lanzar un CLI real', async () => {
    const root = mkdtempSync(join(tmpdir(), 'orchestos-task-run-session-'))
    roots.push(root)
    writeFileSync(
      taskFilePath(root),
      'version: 1\nproject: test\ntasks:\n  - id: task-test\n    description: Test\n    executor: openrouter\n    input: []\n    output: [out.txt]\n    depends_on: []\n    status: running\n    retry_count: 0\n',
    )
    for (const args of [
      ['init', '-b', 'main'],
      [
        '-c',
        'user.name=OrchestOS test',
        '-c',
        'user.email=test@invalid',
        'commit',
        '--allow-empty',
        '-m',
        'fixture',
      ],
    ]) {
      const proc = Bun.spawnSync(['git', ...args], { cwd: root, stdout: 'pipe', stderr: 'pipe' })
      expect(proc.exitCode, new TextDecoder().decode(proc.stderr)).toBe(0)
    }
    writeFileSync(
      join(root, 'orchestos.config.yaml'),
      'roles:\n  executor: { agent: codex, model: test }\n  reviewer: { agent: codex, model: test }\n',
    )
    const originalSpawn = Bun.spawn
    Bun.spawn = (() => ({ pid: 424242, exited: Promise.resolve(0) })) as unknown as typeof Bun.spawn
    try {
      const response = await handleApiTasksRun(
        new Request('http://localhost/api/tasks/task-test/run', {
          method: 'POST',
          body: JSON.stringify({ sessionId: 'unknown-session' }),
        }),
        new URL('http://localhost/api/tasks/task-test/run'),
        root,
      )
      expect(response.status).toBe(400)
      expect(await response.json()).toMatchObject({ error: 'Session does not belong to project' })
    } finally {
      Bun.spawn = originalSpawn
    }
  })
})

describe('dashboard task commit-run (ERP.4.13)', () => {
  function git(root: string, ...args: string[]) {
    const proc = Bun.spawnSync(
      ['git', '-c', 'user.name=OrchestOS test', '-c', 'user.email=test@invalid', ...args],
      {
        cwd: root,
        env: { PATH: process.env.PATH ?? '', HOME: root },
        stdout: 'pipe',
        stderr: 'pipe',
      },
    )
    expect(proc.exitCode, proc.stderr.toString()).toBe(0)
    return proc.stdout.toString().trim()
  }

  function fixture() {
    const root = mkdtempSync(join(tmpdir(), 'orchestos-commit-run-'))
    roots.push(root)
    writeFileSync(
      taskFilePath(root),
      'version: 1\nproject: test\ntasks:\n  - id: task-dirty\n    description: Test\n    executor: openrouter\n    input: []\n    output: [out.txt]\n    depends_on: []\n    status: pending\n    retry_count: 0\n    retry_reason: "uncommitted changes: a.txt"\n',
    )
    git(root, 'init', '-b', 'main')
    git(root, 'config', 'user.name', 'OrchestOS test')
    git(root, 'config', 'user.email', 'test@invalid')
    writeFileSync(
      join(root, 'orchestos.config.yaml'),
      'roles:\n  executor: { agent: codex, model: test }\n  reviewer: { agent: codex, model: test }\n',
    )
    git(root, 'add', 'orchestos.config.yaml')
    git(root, 'commit', '-m', 'fixture')
    writeFileSync(join(root, 'a.txt'), 'a')
    writeFileSync(join(root, 'b.txt'), 'b')
    return root
  }

  const call = (root: string, body: unknown) =>
    handleApiTasksCommitRun(
      new Request('http://localhost/api/tasks/task-dirty/commit-run', {
        method: 'POST',
        body: JSON.stringify(body),
      }),
      new URL('http://localhost/api/tasks/task-dirty/commit-run'),
      root,
    )

  test('rechaza rutas con .. o absolutas sin commitear nada', async () => {
    const root = fixture()
    const head = git(root, 'rev-parse', 'HEAD')
    for (const file of ['../a.txt', '/etc/passwd']) {
      const response = await call(root, { files: ['a.txt', file] })
      expect(response.status).toBe(400)
      expect(JSON.stringify(await response.json())).toContain(file)
    }
    expect(git(root, 'rev-parse', 'HEAD')).toBe(head)
  })

  test('con el árbol ya limpio corre la tarea en vez de devolver 400', async () => {
    const root = fixture()
    git(root, 'add', 'a.txt', 'b.txt')
    git(root, 'commit', '-m', 'limpio')
    const originalSpawn = Bun.spawn
    Bun.spawn = (() => ({
      pid: 424247,
      exited: new Promise<number>(() => {}),
    })) as unknown as typeof Bun.spawn
    try {
      for (const body of [{ files: ['a.txt'] }, { files: [] }, {}]) {
        const response = await call(root, body)
        expect(response.status).toBe(200)
        expect(await response.json()).toMatchObject({ ok: true, id: 'task-dirty' })
      }
      expect(git(root, 'log', '--format=%s')).not.toContain('commit pending changes')
    } finally {
      Bun.spawn = originalSpawn
    }
  })

  test('spawnTaskRun returns a launch ID bound to its watch and exposes scoped results', async () => {
    const root = fixture()
    const originalSpawn = Bun.spawn
    let exit!: (code: number) => void
    Bun.spawn = (() => ({
      pid: 424246,
      exited: new Promise<number>((resolve) => {
        exit = resolve
      }),
    })) as unknown as typeof Bun.spawn
    try {
      const id = spawnTaskRun(root, 'task-dirty', undefined, 'selected-project')
      const watch = required(getTaskRunWatch(root, 'task-dirty'))
      expect(watch.launch_id).toBe(id)
      expect(getTaskLaunch(id)).toMatchObject({
        root,
        task_id: 'task-dirty',
        pid: watch.pid,
        project_id: 'selected-project',
      })
      expect(taskLaunchSettled(required(getTaskLaunch(id)))).toBeNull()
      expect(loadTaskRows(root)[0]?.launch).toEqual({
        id,
        startedAt: required(getTaskLaunch(id)).started_at,
        settled: null,
      })
      const url = new URL(`http://localhost/api/tasks/launches/${id}`)
      expect(await handleApiTaskLaunch(url, root, 'selected-project').json()).toEqual({
        id,
        taskId: 'task-dirty',
        startedAt: required(getTaskLaunch(id)).started_at,
        settled: null,
      })
      expect(handleApiTaskLaunch(url, root, 'another-project').status).toBe(404)
      expect(handleApiTaskLaunch(url, '/another-root', 'selected-project').status).toBe(404)
      expect(
        handleApiTaskLaunch(
          new URL('http://localhost/api/tasks/launches/missing'),
          root,
          'selected-project',
        ).status,
      ).toBe(404)
    } finally {
      exit(0)
      await new Promise((resolve) => setTimeout(resolve, 0))
      Bun.spawn = originalSpawn
    }
  })

  test('run returns ok, task id and launchId and stores the watch binding', async () => {
    const root = fixture()
    const originalSpawn = Bun.spawn
    let exit!: (code: number) => void
    Bun.spawn = (() => ({
      pid: 424247,
      exited: new Promise<number>((resolve) => {
        exit = resolve
      }),
    })) as unknown as typeof Bun.spawn
    try {
      const response = await handleApiTasksRun(
        new Request('http://localhost/api/tasks/task-dirty/run', { method: 'POST', body: '{}' }),
        new URL('http://localhost/api/tasks/task-dirty/run'),
        root,
      )
      expect(response.status).toBe(200)
      const body = await response.json()
      expect(body).toEqual({ ok: true, id: 'task-dirty', launchId: expect.any(String) })
      expect(getTaskRunWatch(root, 'task-dirty')?.launch_id).toBe(body.launchId)
      expect(getTaskLaunch(body.launchId)?.task_id).toBe('task-dirty')
      const again = await handleApiTasksRun(
        new Request('http://localhost/api/tasks/task-dirty/run', { method: 'POST', body: '{}' }),
        new URL('http://localhost/api/tasks/task-dirty/run'),
        root,
      )
      const second = await again.json()
      expect(second.launchId).not.toBe(body.launchId)
      expect(getTaskLaunch(body.launchId)).toMatchObject({
        outcome: 'interrupted',
        reason: 'Superseded by a new launch',
      })
    } finally {
      exit(0)
      await new Promise((resolve) => setTimeout(resolve, 0))
      Bun.spawn = originalSpawn
    }
  })

  test('commitea solo los archivos pedidos y lanza la tarea', async () => {
    const root = fixture()
    const originalSpawn = Bun.spawn
    let spawned = 0
    Bun.spawn = (() => {
      spawned += 1
      return { pid: 424243, exited: Promise.resolve(0) }
    }) as unknown as typeof Bun.spawn
    try {
      const response = await call(root, { files: ['a.txt'] })
      expect(response.status).toBe(200)
      expect(spawned).toBe(1)
      const payload = await response.json()
      expect(payload).toEqual({ ok: true, id: 'task-dirty', launchId: expect.any(String) })
      expect(getTaskLaunch(payload.launchId)?.task_id).toBe('task-dirty')
      const message = git(root, 'log', '--grep=chore: commit pending changes', '-1', '--format=%s')
      expect(message).toBe('chore: commit pending changes before task-dirty (dashboard)')
      const files = git(
        root,
        'log',
        '--grep=chore: commit pending changes',
        '-1',
        '--name-only',
        '--format=',
      )
      expect(files).toBe('a.txt')
      expect(git(root, 'status', '--porcelain')).toContain('b.txt')
      expect(readFileSync(taskFilePath(root), 'utf8')).not.toContain('uncommitted changes')
    } finally {
      Bun.spawn = originalSpawn
    }
  })

  test.each(['failed', 'failed_permanent', 'paused'] as const)(
    'reinicia retry_count al relanzar manualmente una tarea %s agotada',
    async (status) => {
      const root = fixture()
      const path = taskFilePath(root)
      writeFileSync(
        path,
        readFileSync(path, 'utf8')
          .replace('status: pending', `status: ${status}`)
          .replace('retry_count: 0', 'retry_count: 3'),
      )
      const resume = {
        worktree: join(root, '.orchestos/worktrees/kept'),
        branch: 'orchestos/kept/1',
      }
      updateTaskStatus(root, 'task-dirty', { resume })
      const originalSpawn = Bun.spawn
      Bun.spawn = (() => ({
        pid: 424244,
        exited: Promise.resolve(0),
      })) as unknown as typeof Bun.spawn
      try {
        const response = await handleApiTasksRun(
          new Request('http://localhost/api/tasks/task-dirty/run', { method: 'POST', body: '{}' }),
          new URL('http://localhost/api/tasks/task-dirty/run'),
          root,
        )
        expect(response.status).toBe(200)
        expect(loadTasks(root).tasks[0]?.resume).toEqual(resume)
        expect(readFileSync(path, 'utf8')).toContain('verify_first: true')
        expect(readFileSync(path, 'utf8')).toContain('retry_count: 0')
        expect(readFileSync(path, 'utf8')).toContain('status: pending')
      } finally {
        Bun.spawn = originalSpawn
      }
    },
  )

  test('relanzar una tarea con intentos restantes conserva los ya gastados', async () => {
    const root = fixture()
    const path = taskFilePath(root)
    writeFileSync(
      path,
      readFileSync(path, 'utf8')
        .replace('status: pending', 'status: paused')
        .replace('retry_count: 0', 'retry_count: 1'),
    )
    const originalSpawn = Bun.spawn
    // A run that never exits: its settlement must not rewrite the task before the assertion.
    Bun.spawn = (() => ({
      pid: 424245,
      exited: new Promise(() => {}),
    })) as unknown as typeof Bun.spawn
    try {
      const response = await handleApiTasksRun(
        new Request('http://localhost/api/tasks/task-dirty/run', { method: 'POST', body: '{}' }),
        new URL('http://localhost/api/tasks/task-dirty/run'),
        root,
      )
      expect(response.status).toBe(200)
      expect(loadTasks(root).tasks[0]?.retry_count).toBe(1)
    } finally {
      Bun.spawn = originalSpawn
    }
  })

  test('relanzar una tarea pausada sin resume no marca verify_first', async () => {
    const root = fixture()
    updateTaskStatus(root, 'task-dirty', { status: 'paused' })
    const originalSpawn = Bun.spawn
    Bun.spawn = (() => ({ pid: 424244, exited: Promise.resolve(0) })) as unknown as typeof Bun.spawn
    try {
      const url = new URL('http://localhost/api/tasks/task-dirty/run')
      const response = await handleApiTasksRun(
        new Request(url, { method: 'POST', body: '{}' }),
        url,
        root,
      )
      expect(response.status).toBe(200)
      expect(readFileSync(taskFilePath(root), 'utf8')).not.toContain('verify_first')
    } finally {
      Bun.spawn = originalSpawn
    }
  })

  test('sin identidad git el commit se rechaza con 409 y la tarea no se lanza', async () => {
    const root = fixture()
    // Una identidad local vacía tapa la identidad global del host.
    git(root, 'config', 'user.name', '')
    git(root, 'config', 'user.email', '')
    git(root, 'config', 'user.useConfigOnly', 'true')
    const originalSpawn = Bun.spawn
    let spawned = 0
    Bun.spawn = (() => {
      spawned += 1
      return { pid: 424244, exited: Promise.resolve(0) }
    }) as unknown as typeof Bun.spawn
    try {
      const response = await call(root, { files: ['a.txt'] })
      expect(response.status).toBe(409)
      expect(spawned).toBe(0)
    } finally {
      Bun.spawn = originalSpawn
    }
  })
})

describe('dashboard task rows lastRunAt (UI.26.3)', () => {
  function fixture(runId: string | null) {
    const root = mkdtempSync(join(tmpdir(), 'orchestos-task-lastrun-'))
    roots.push(root)
    const runLine = runId ? `    run_id: ${runId}\n` : ''
    writeFileSync(
      taskFilePath(root),
      `version: 1\nproject: test\ntasks:\n  - id: task-a\n    description: A\n    executor: openrouter\n    input: []\n    output: [out.txt]\n    depends_on: []\n    status: done\n    retry_count: 0\n${runLine}`,
    )
    return root
  }

  test('lastRunAt es el created_at del run enlazado', async () => {
    const runId = `run-lastrun-${crypto.randomUUID()}`
    const createdAt = '2026-10-14T09:30:00.000Z'
    db.run(
      `INSERT INTO runs (id, prompt, task_class, model, provider, status, created_at)
       VALUES (?, 'p', 'code', 'm', 'x', 'done', ?)`,
      [runId, createdAt],
    )
    try {
      const root = fixture(runId)
      expect(loadTaskRows(root)[0]?.lastRunAt).toBe(createdAt)
      const body = (await handleApiTasks(root).json()) as { tasks: { lastRunAt: string | null }[] }
      expect(body.tasks[0]?.lastRunAt).toBe(createdAt)
    } finally {
      db.run('DELETE FROM runs WHERE id = ?', [runId])
    }
  })

  test('phaseSkills contains only applied ids from the linked run and handles legacy or malformed JSON', () => {
    const runId = `run-phases-${crypto.randomUUID()}`
    db.run(
      `INSERT INTO runs (id, prompt, task_class, model, provider, status, created_at) VALUES (?, 'p', 'fix', 'm', 'x', 'done', 'now')`,
      [runId],
    )
    try {
      const root = fixture(runId)
      for (const [json, expected] of [
        [
          JSON.stringify([
            { id: 'tdd', applied: true },
            { id: 'omitted', applied: false },
          ]),
          ['tdd'],
        ],
        [null, []],
        ['invalid', []],
        ['{}', []],
        ['[null, {"applied":true}]', []],
      ] as const) {
        db.run('UPDATE runs SET phase_skills_json = ? WHERE id = ?', [json, runId])
        expect(loadTaskRows(root)[0]?.phaseSkills).toEqual([...expected])
      }
      expect(loadTaskRows(fixture(null))[0]?.phaseSkills).toEqual([])
      expect(loadTaskRows(fixture('missing'))[0]?.phaseSkills).toEqual([])
    } finally {
      db.run('DELETE FROM runs WHERE id = ?', [runId])
    }
  })

  test('sin run_id, o con un run inexistente, lastRunAt es null', async () => {
    const noRun = fixture(null)
    expect(loadTaskRows(noRun)[0]?.lastRunAt).toBeNull()
    const body = (await handleApiTasks(noRun).json()) as { tasks: { lastRunAt: string | null }[] }
    expect(body.tasks[0]?.lastRunAt).toBeNull()
    expect(loadTaskRows(fixture('run-que-no-existe'))[0]?.lastRunAt).toBeNull()
  })
})

describe('task approval rows (ERP.7.1b)', () => {
  test('counts live requests, binds the watch session and clears both outside running', async () => {
    const root = mkdtempSync(join(tmpdir(), 'task-approval-'))
    roots.push(root)
    const path = taskFilePath(root)
    const yaml =
      'version: 1\nproject: test\ntasks:\n  - id: approval-task\n    description: Approval\n    executor: openrouter\n    output: [out.txt]\n    status: running\n'
    writeFileSync(path, yaml)
    const runId = crypto.randomUUID()
    const adapter = createApprovalRun(runId, 'approval-task', null, 'supervised')
    upsertTaskRunWatch({
      root,
      task_id: 'approval-task',
      project_id: null,
      session_id: 'chat-session',
      pid: process.pid,
    })
    const requests = [
      adapter.requestApproval({ kind: 'command', detail: { command: 'mkdir a' } }),
      adapter.requestApproval({ kind: 'edit', detail: { files: ['out.txt'], diff: '+hello' } }),
    ]
    try {
      expect(loadTaskRows(root)[0]).toMatchObject({
        runId,
        pendingApprovals: 2,
        sessionId: 'chat-session',
      })
      expect((await handleApiTasks(root).json()).tasks[0].pendingApprovals).toBe(2)
      const first = pendingApprovals(runId)[0]!
      resolveApproval(runId, first.approvalId, 'approve')
      expect(loadTaskRows(root)[0]?.pendingApprovals).toBe(1)
      finishApprovalRun(runId)
      expect(loadTaskRows(root)[0]?.pendingApprovals).toBe(0)
      writeFileSync(path, yaml.replace('status: running', 'status: done'))
      expect(loadTaskRows(root)[0]).toMatchObject({ pendingApprovals: 0, sessionId: null })
    } finally {
      finishApprovalRun(runId)
      await Promise.all(requests)
      const watch = getTaskRunWatch(root, 'approval-task')
      if (watch) deleteTaskRunWatch(watch)
      db.run('DELETE FROM approval_events WHERE run_id = ?', [runId])
      db.run('DELETE FROM action_approvals WHERE run_id = ?', [runId])
      db.run('DELETE FROM approval_runs WHERE id = ?', [runId])
    }
  })
})

describe('ONB.2 roles opcionales', () => {
  test('lanza con el Revisor sin asignar, sin tocar el rol', async () => {
    const root = mkdtempSync(join(tmpdir(), 'orchestos-unassigned-'))
    roots.push(root)
    writeFileSync(
      taskFilePath(root),
      'version: 1\nproject: test\ntasks:\n  - id: unassigned\n    description: Test\n    input: []\n    output: [out.txt]\n    status: failed\n',
    )
    writeFileSync(
      join(root, 'orchestos.config.yaml'),
      'roles:\n  executor: { agent: codex, model: test }\n',
    )
    const originalSpawn = Bun.spawn
    Bun.spawn = (() => ({
      pid: 424248,
      exited: new Promise<number>(() => {}),
    })) as unknown as typeof Bun.spawn
    try {
      const response = await handleApiTasksRun(
        new Request('http://localhost/api/tasks/unassigned/run', { method: 'POST', body: '{}' }),
        new URL('http://localhost/api/tasks/unassigned/run'),
        root,
      )
      expect(response.status).toBe(200)
      expect(await response.json()).toMatchObject({ ok: true, id: 'unassigned' })
    } finally {
      Bun.spawn = originalSpawn
    }
  })
})

function required<T>(value: T | null | undefined): T {
  if (value == null) throw new Error('Missing fixture value')
  return value
}
