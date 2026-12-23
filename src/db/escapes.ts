import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { basename } from 'node:path'
import { loadTasks } from '../tasks/loader.ts'
import { criterionKind, type Task } from '../tasks/schema.ts'
import { listProjects } from './projects.ts'
import { latestTaskRun } from './runs.ts'
import { db } from './sqlite.ts'

export interface EscapeStat {
  projectId: string
  name: string
  escaped: number
  done: number
}

function tasksAt(root: string): Task[] | null {
  // loadTasks crea `.orchestos/`: sin esta comprobación recrearía una carpeta borrada.
  if (!existsSync(root)) return null
  try {
    return loadTasks(root).tasks
  } catch {
    return null
  }
}

/** Solo una tarea `done` de este proyecto puede escaparse; en otro caso no se registra nada. */
export function recordEscape(input: {
  projectId: string
  root: string
  taskId: string
  note: string
  source: string
}): { id: string; title: string } | null {
  const task = tasksAt(input.root)?.find((entry) => entry.id === input.taskId)
  if (task?.status !== 'done') return null
  const runId = latestTaskRun(task.id, input.projectId)?.id ?? null
  // El agente reporta cada queja: con dos registros, `Undo` en uno dejaría el otro contado.
  const counted = db
    .query('SELECT 1 FROM escapes WHERE project_id = ? AND task_id = ? AND run_id IS ?')
    .get(input.projectId, task.id, runId)
  if (counted) return null
  const id = randomUUID()
  db.run(
    'INSERT INTO escapes (id, project_id, task_id, run_id, created_at, source, note) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [id, input.projectId, task.id, runId, new Date().toISOString(), input.source, input.note],
  )
  return { id, title: task.title ?? task.description.split('\n')[0] ?? task.id }
}

/** El aviso del chat se va con el registro: al recargar diría que sigue contado. */
export function deleteEscape(id: string, projectId: string): boolean {
  return db.transaction(() => {
    const { changes } = db.run('DELETE FROM escapes WHERE id = ? AND project_id = ?', [
      id,
      projectId,
    ])
    if (changes > 0)
      db.run(
        "DELETE FROM chat_turn_steps WHERE type = 'notice' AND json_valid(detail) AND json_extract(detail, '$.escape.id') = ?",
        [id],
      )
    return changes > 0
  })()
}

const VERIFIABLE = new Set(['file', 'command', 'http', 'dom'])

export function escapeStats(): EscapeStat[] {
  return listProjects().flatMap((project) => {
    const tasks = tasksAt(project.path)
    if (!tasks) return []
    const done = tasks.filter(
      (task) =>
        task.status === 'done' &&
        task.acceptance_criteria?.some((criterion) => VERIFIABLE.has(criterionKind(criterion))),
    )
    const reported = new Set(
      db
        .query<{ task_id: string }, [string]>('SELECT task_id FROM escapes WHERE project_id = ?')
        .all(project.id)
        .map((row) => row.task_id),
    )
    return [
      {
        projectId: project.id,
        name: project.display_name ?? basename(project.path),
        escaped: done.filter((task) => reported.has(task.id)).length,
        done: done.length,
      },
    ]
  })
}
