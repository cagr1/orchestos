import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { basename } from 'node:path'
import { parseJson } from '../boundary/index.ts'
import { redactSensitive } from '../security/secrets.ts'
import { loadTasks } from '../tasks/loader.ts'
import { criterionKind, type Task } from '../tasks/schema.ts'
import { parseScenarios, type Scenario, scenarioListSchema } from '../verify/scenarios.ts'
import { listProjects } from './projects.ts'
import { latestTaskRun } from './runs.ts'
import { db } from './sqlite.ts'

const MAX_PROJECT_SCENARIOS = 8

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
  scenario?: unknown
  /** Mensaje del usuario en ese turno: de ahí sale la `quote` del escenario. */
  message: string
}): { id: string; title: string; scenario?: string } | null {
  const task = tasksAt(input.root)?.find((entry) => entry.id === input.taskId)
  if (task?.status !== 'done') return null
  const runId = latestTaskRun(task.id, input.projectId)?.id ?? null
  // El agente reporta cada queja: con dos registros, `Undo` en uno dejaría el otro contado.
  const counted = db
    .query('SELECT 1 FROM escapes WHERE project_id = ? AND task_id = ? AND run_id IS ?')
    .get(input.projectId, task.id, runId)
  if (counted) return null
  const id = randomUUID()
  const scenario = validScenario(input.scenario, input.message, task)
  db.run(
    'INSERT INTO escapes (id, project_id, task_id, run_id, created_at, source, note, scenario_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    [
      id,
      input.projectId,
      task.id,
      runId,
      new Date().toISOString(),
      input.source,
      input.note,
      scenario?.json ?? null,
    ],
  )
  return {
    id,
    title: task.title ?? task.description.split('\n')[0] ?? task.id,
    ...(scenario ? { scenario: scenario.title } : {}),
  }
}

/** Un escenario que no vale se descarta: la queja se registra igual. */
function validScenario(
  raw: unknown,
  message: string,
  task: Task,
): { json: string; title: string } | null {
  if (raw === undefined) return null
  // Los outputs como rutas: un `goto` a una página que la tarea escribió es real.
  const request = [message, task.description, ...task.output.map((path) => `/${path}`)].join('\n')
  const { scenarios, dropped } = parseScenarios([raw], request)
  const [scenario] = scenarios
  if (!scenario) {
    console.warn(`Scenario dropped: ${dropped[0]?.reason}`)
    return null
  }
  // Sin `goto` empezaría en la página de la tarea que lo corra después, no en la de la queja.
  if (scenario.steps[0]?.action !== 'goto')
    scenario.steps.unshift({ action: 'goto', path: startPage(task) })
  const json = redactSensitive(JSON.stringify(scenario))
  const stored = readScenario(json)
  return stored ? { json, title: stored.title } : null
}

function startPage(task: Task): string {
  const pages = task.output.filter((path) => /\.html$/i.test(path))
  return pages.length === 1 && pages[0] !== 'index.html' ? `/${pages[0]}` : '/'
}

function readScenario(json: string): Scenario | null {
  const parsed = parseJson(scenarioListSchema.element, json)
  return parsed.ok ? parsed.data : null
}

export function escapeScenarios(
  projectId: string,
): Array<{ escapeId: string; scenario: Scenario }> {
  return db
    .query<{ id: string; scenario_json: string }, [string]>(
      'SELECT id, scenario_json FROM escapes WHERE project_id = ? AND scenario_json IS NOT NULL ORDER BY created_at DESC, rowid DESC',
    )
    .all(projectId)
    .flatMap((row) => {
      const scenario = readScenario(row.scenario_json)
      return scenario ? [{ escapeId: row.id, scenario }] : []
    })
    .slice(0, MAX_PROJECT_SCENARIOS)
}

export function scenarioEscapeIds(projectId: string): Set<string> {
  return new Set(
    db
      .query<{ id: string }, [string]>(
        'SELECT id FROM escapes WHERE project_id = ? AND scenario_json IS NOT NULL',
      )
      .all(projectId)
      .map(({ id }) => id),
  )
}

/** Quita el escenario sin borrar la queja: el sitio puede haber cambiado a propósito. */
export function removeEscapeScenario(id: string, projectId: string): boolean {
  return (
    db.run('UPDATE escapes SET scenario_json = NULL WHERE id = ? AND project_id = ?', [
      id,
      projectId,
    ]).changes > 0
  )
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
