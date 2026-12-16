/** VER.3.2 — la miniatura la pide un <img>: sin cabecera de proyecto, solo con `?project=` en la URL. */
import { afterAll, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { orchestosDir } from '../../config/orchestos-home.ts'
import { getRun } from '../../db/runs.ts'
import { db } from '../../db/sqlite.ts'
import { runRecordToRow } from '../handlers/runs.ts'

const { route } = await import('../server.ts')

const projectId = 'ver32-verify-shot-route'
const projectRoot = realpathSync(mkdtempSync(join(tmpdir(), 'ver32-route-')))
const runId = crypto.randomUUID()
const taskId = `chat-${runId}`
const relativeDir = join(projectId, taskId, '1', runId)

afterAll(() => {
  db.run('DELETE FROM runs WHERE id = ?', [runId])
  db.run('DELETE FROM projects WHERE id = ?', [projectId])
  rmSync(join(orchestosDir(), 'verify', projectId), { recursive: true, force: true })
  rmSync(projectRoot, { recursive: true, force: true })
})

test('a thumbnail URL from the runs API loads through the route without a project header', async () => {
  db.run('INSERT INTO projects (id,path,stack_profile,agents_md,last_updated) VALUES (?,?,?,?,?)', [
    projectId,
    projectRoot,
    '{}',
    '',
    new Date().toISOString(),
  ])
  const dir = join(orchestosDir(), 'verify', relativeDir)
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, '390-01.png'), 'shot')
  db.run(
    "INSERT INTO runs (id, project_id, task_id, prompt, task_class, model, provider, status, created_at, checks_json) VALUES (?, ?, ?, '', 'test', 'm', 'test', 'done', CURRENT_TIMESTAMP, ?)",
    [
      runId,
      projectId,
      taskId,
      JSON.stringify([{ verifyShots: [join(relativeDir, '390-01.png')] }]),
    ],
  )
  const row = runRecordToRow(getRun(runId)!)
  expect(row.screenshots).toEqual(['390-01.png'])
  const url = `/api/runs/${runId}/screenshots/390-01.png?project=${projectId}`
  const response = await route(new Request(`http://127.0.0.1:4242${url}`), 4242)
  expect(response.status).toBe(200)
  expect(await response.text()).toBe('shot')
})
