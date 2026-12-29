import { expect, test } from 'bun:test'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { getProject, purgeProject, upsertProject } from '../../db/projects.ts'
import { db } from '../../db/sqlite.ts'
import { getTaskLaunch, insertTaskLaunch, settleTaskLaunch } from '../../db/task-launches.ts'
import { upsertTaskRunWatch } from '../../db/task-run-watch.ts'
import { killTree, spawnTree } from '../../run/process-tree.ts'
import { loadTasks, tasksPath as taskFilePath } from '../../tasks/loader.ts'
import { handleApiTasksStop } from './tasks.ts'

test('Stop rejects missing and settled launches and pauses a live runner with a detached child', async () => {
  const root = mkdtempSync(join(tmpdir(), 'orchestos-stop-'))
  const id = `stop-${randomUUID()}`
  const url = new URL(`http://localhost/api/tasks/${id}/stop`)
  upsertProject(root, {} as never, '')
  const projectId = getProject(root)?.id ?? null
  const childFile = join(root, 'child.pid')
  const script = join(root, 'runner.cjs')
  writeFileSync(
    taskFilePath(root),
    `version: 1\nproject: stop\ntasks:\n  - id: ${id}\n    description: Stop test\n    input: []\n    output: [out.txt]\n    depends_on: []\n    status: running\n    retry_count: 0\n    resume:\n      worktree: ${root}\n      branch: orchestos/test\n`,
  )
  writeFileSync(join(root, 'out.txt'), 'preserved')
  writeFileSync(
    script,
    `
    const { spawn } = require('node:child_process');
    const child = spawn(process.execPath, ['-e', "process.on('SIGTERM', () => {}); setInterval(() => {}, 1000)"], { detached: true, stdio: 'ignore' });
    require('node:fs').writeFileSync(${JSON.stringify(childFile)}, String(child.pid));
    process.on('SIGTERM', () => {});
    setInterval(() => {}, 1000);
  `,
  )
  let runner: ReturnType<typeof spawnTree> | undefined
  let childPid: number | undefined
  const launchId = randomUUID()
  try {
    expect((await handleApiTasksStop(url, root)).status).toBe(409)
    runner = spawnTree([process.execPath, script, 'task', 'run', '--id', id], {
      stdout: 'ignore',
      stderr: 'ignore',
    })
    for (let n = 0; n < 100; n++) {
      try {
        childPid = Number(readFileSync(childFile, 'utf8'))
        break
      } catch {
        await Bun.sleep(25)
      }
    }
    expect(childPid).toBeGreaterThan(0)
    insertTaskLaunch({
      id: launchId,
      root,
      task_id: id,
      project_id: projectId,
      session_id: null,
      pid: runner.pid,
      started_at: new Date().toISOString(),
    })
    upsertTaskRunWatch({
      root,
      task_id: id,
      project_id: projectId,
      session_id: null,
      launch_id: launchId,
      pid: runner.pid,
    })
    const stopResponse = await handleApiTasksStop(url, root)
    expect(stopResponse.status).toBe(200)
    await runner.exited
    for (let n = 0; n < 100; n++) {
      try {
        process.kill(childPid as number, 0)
      } catch {
        break
      }
      await Bun.sleep(25)
    }
    expect(() => process.kill(childPid as number, 0)).toThrow()
    const task = loadTasks(root).tasks[0]
    expect(task?.status).toBe('paused')
    expect(task?.retry_reason).toBe('stopped by you')
    expect(task?.resume?.worktree).toBe(root)
    expect(readFileSync(join(root, 'out.txt'), 'utf8')).toBe('preserved')
    expect(getTaskLaunch(launchId)?.outcome).toBe('interrupted')
    expect(getTaskLaunch(launchId)?.reason).toBe('stopped by you')
    expect(await stopResponse.json()).toEqual({ ok: true, id, status: 'paused' })
    expect((await handleApiTasksStop(url, root)).status).toBe(409)
    upsertTaskRunWatch({
      root,
      task_id: id,
      project_id: projectId,
      session_id: null,
      launch_id: launchId,
      pid: process.pid,
    })
    settleTaskLaunch(launchId, 'completed', null)
    expect((await handleApiTasksStop(url, root)).status).toBe(409)
  } finally {
    if (runner) {
      killTree(runner, 'SIGKILL')
      await runner.exited
    }
    if (childPid) {
      try {
        killTree(
          { pid: childPid, kill: (signal) => process.kill(childPid as number, signal) },
          'SIGKILL',
        )
      } catch {}
    }
    db.run('DELETE FROM task_run_watch WHERE root = ?', [root])
    db.run('DELETE FROM task_launches WHERE root = ?', [root])
    const stored = getProject(root)
    if (stored) purgeProject(stored.id)
    rmSync(root, { recursive: true, force: true })
  }
}, 15000)

test.skipIf(process.platform === 'win32')(
  'Stop preserves a task completed by the runner during SIGTERM',
  async () => {
    const root = mkdtempSync(join(tmpdir(), 'orchestos-stop-done-'))
    const id = `stop-done-${randomUUID()}`
    const url = new URL(`http://localhost/api/tasks/${id}/stop`)
    upsertProject(root, {} as never, '')
    const projectId = getProject(root)?.id ?? null
    const script = join(root, 'runner.cjs')
    const readyFile = join(root, 'runner.ready')
    writeFileSync(
      taskFilePath(root),
      `version: 1\nproject: stop\ntasks:\n  - id: ${id}\n    description: Stop done test\n    input: []\n    output: [out.txt]\n    depends_on: []\n    status: running\n    retry_count: 0\n`,
    )
    writeFileSync(
      script,
      `
    const { readFileSync, writeFileSync } = require('node:fs');
    const path = ${JSON.stringify(taskFilePath(root))};
    writeFileSync(${JSON.stringify(readyFile)}, 'ready');
    process.on('SIGTERM', () => {
      writeFileSync(path, readFileSync(path, 'utf8').replace('status: running', 'status: done'));
      process.exit(0);
    });
    setInterval(() => {}, 1000);
  `,
    )
    let runner: ReturnType<typeof spawnTree> | undefined
    const launchId = randomUUID()
    try {
      runner = spawnTree([process.execPath, script, 'task', 'run', '--id', id], {
        stdout: 'ignore',
        stderr: 'ignore',
      })
      for (let n = 0; n < 100; n++) {
        try {
          readFileSync(readyFile, 'utf8')
          break
        } catch {
          await Bun.sleep(25)
        }
      }
      expect(readFileSync(readyFile, 'utf8')).toBe('ready')
      insertTaskLaunch({
        id: launchId,
        root,
        task_id: id,
        project_id: projectId,
        session_id: null,
        pid: runner.pid,
        started_at: new Date().toISOString(),
      })
      upsertTaskRunWatch({
        root,
        task_id: id,
        project_id: projectId,
        session_id: null,
        launch_id: launchId,
        pid: runner.pid,
      })
      const response = await handleApiTasksStop(url, root)
      expect(response.status).toBe(200)
      await runner.exited
      expect(loadTasks(root).tasks[0]?.status).toBe('done')
      expect(getTaskLaunch(launchId)?.outcome).toBe('completed')
      expect(await response.json()).toEqual({ ok: true, id, status: 'done' })
    } finally {
      if (runner) {
        killTree(runner, 'SIGKILL')
        await runner.exited
      }
      db.run('DELETE FROM task_run_watch WHERE root = ?', [root])
      db.run('DELETE FROM task_launches WHERE root = ?', [root])
      const stored = getProject(root)
      if (stored) purgeProject(stored.id)
      rmSync(root, { recursive: true, force: true })
    }
  },
  15000,
)
