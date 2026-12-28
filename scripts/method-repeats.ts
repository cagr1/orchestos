/**
 * CUPO.1.6 — un error repetido se da por aprendido solo si un check lo caza. Lee las corridas reales y los fallos que se
 * escaparon de un cierre; una lección que solo es texto cuenta como abierta.
 */
import { Database } from 'bun:sqlite'
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { parseJson, z } from '../src/boundary/index.ts'
import { MAX_RETRIES } from '../src/run/qa.ts'
import { mergeFixes, parseCommits, parseEscapes } from './method-escapes.ts'

export interface RepeatedTask {
  task: string
  project: string
  failed: number
  kinds: string
  last: string
}

export interface EscapedFix {
  item: string
  sha: string
  why: string
  /** El arreglo tocó un test, gate o hook. */
  hasCheck: boolean
}

export interface Repeat {
  case: string
  detail: string
  /** Vacío si un check lo caza; si no, por qué sigue abierto. */
  open: string
}

/** `docs/method-checks.json`: qué check caza cada caso. `failed`: los fallos que ya había al registrarlo. */
const ChecksSchema = z.array(
  z.object({ case: z.string(), check: z.string(), failed: z.number().optional() }),
)
export type RegisteredCheck = z.infer<typeof ChecksSchema>[number]

const CHECK_FILE =
  /\.test\.(?:tsx?|m?js)$|^scripts\/ui-gate\/flows\/|^scripts\/(?:check-|[\w-]+-gate)|(?:^|\/)hooks\//

/** Más fallos que el tope de una tarea: alguien la relanzó sobre el mismo error. */
export function repeatedTasks(database: Database): RepeatedTask[] {
  // Los gates purgan su proyecto: sus fallos son a propósito.
  return database
    .query<RepeatedTask, [number]>(
      `SELECT r.task_id AS task, p.path AS project, COUNT(*) AS failed,
              GROUP_CONCAT(DISTINCT r.failure_kind) AS kinds, MAX(r.created_at) AS last
       FROM runs r JOIN projects p ON p.id = r.project_id
       WHERE r.status = 'failed' AND r.task_id IS NOT NULL
       GROUP BY r.project_id, r.task_id HAVING COUNT(*) > ? ORDER BY last DESC`,
    )
    .all(MAX_RETRIES)
}

/** `archivo#texto`: el archivo es un check y contiene ese texto (el nombre del test o del paso). */
export function checkProblem(check: string, read: (path: string) => string | null): string {
  const at = check.indexOf('#')
  const path = at < 0 ? check : check.slice(0, at)
  const text = at < 0 ? '' : check.slice(at + 1)
  if (!CHECK_FILE.test(path)) return `${path} no es un test, gate ni hook`
  const content = read(path)
  if (content === null) return `${path} no existe`
  if (!text) return `falta decir qué prueba de ${path} lo caza`
  return content.includes(text) ? '' : `${path} no contiene «${text}»`
}

export function findRepeats(input: {
  tasks: RepeatedTask[]
  fixes: EscapedFix[]
  checks: RegisteredCheck[]
  read: (path: string) => string | null
}): Repeat[] {
  const registered = new Map(input.checks.map((entry) => [entry.case, entry]))
  const problem = (id: string): string => {
    const entry = registered.get(id)
    return entry ? checkProblem(entry.check, input.read) : 'sin check'
  }
  const tasks = input.tasks.map(({ task, project, failed, kinds, last }): Repeat => {
    const known = registered.get(task)?.failed ?? failed
    return {
      case: task,
      detail: `${failed} intentos fallidos · ${kinds ?? 'sin tipo'} · ${project} · ${last.slice(0, 10)}`,
      open:
        problem(task) ||
        (failed > known ? `volvió a fallar: ${known} → ${failed} con el check` : ''),
    }
  })
  const byItem = Map.groupBy(input.fixes, ({ item }) => item)
  const items = [...byItem].flatMap(([item, fixes]): Repeat[] => {
    if (new Set(fixes.map(({ sha }) => sha)).size < 2) return []
    const open = fixes.flatMap(({ sha, hasCheck, why }) => {
      const missing = hasCheck ? '' : problem(sha)
      return missing ? [`${sha} ${missing} (${why})`] : []
    })
    return [{ case: item, detail: `${fixes.length} fallos tras cerrarlo`, open: open.join('; ') }]
  })
  return [...tasks, ...items]
}

function escapedFixes(root: string): EscapedFix[] {
  const git = (args: string[]): string => {
    const result = Bun.spawnSync(['git', '-c', 'core.quotePath=false', ...args], { cwd: root })
    if (result.exitCode !== 0) throw new Error(result.stderr.toString().trim())
    return result.stdout.toString()
  }
  const commits = parseCommits(git(['log', '--format=%x00%H%x1f%cI%x1f%s%x1f%B']))
  const escapes = readIfExists(join(root, 'docs/method-escapes.jsonl')) ?? ''
  const fixes = mergeFixes(parseEscapes(escapes), commits).filter(
    ({ escape: kind, item, date }) => kind === 'si' && item && date,
  )
  if (!fixes.length) return []
  const shas = [...new Set(fixes.map(({ sha }) => sha))]
  const files = new Map(
    git(['show', '--name-only', '--diff-filter=d', '--format=%x00%H', ...shas])
      .split('\0')
      .filter(Boolean)
      .map((entry) => {
        const [sha = '', ...paths] = entry.split('\n').filter(Boolean)
        return [sha.slice(0, 8), paths] as const
      }),
  )
  return fixes.map(({ item, sha, why }) => ({
    item: item ?? '',
    sha,
    why,
    hasCheck: (files.get(sha) ?? []).some((path) => CHECK_FILE.test(path)),
  }))
}

const readIfExists = (path: string): string | null =>
  existsSync(path) ? readFileSync(path, 'utf8') : null

/** `null` en `tasks` si esta máquina no tiene corridas: no hay nada que afirmar. */
export function loadRepeats(
  root: string,
  // La DB de un worktree es solo la del plan: las corridas están siempre en la del usuario.
  databasePath = join(homedir(), '.orchestos', 'db.sqlite'),
): { repeats: Repeat[]; readRuns: boolean } {
  const parsed = parseJson(
    ChecksSchema,
    readIfExists(join(root, 'docs/method-checks.json')) ?? '[]',
  )
  if (!parsed.ok) throw new Error(`docs/method-checks.json: ${parsed.error}`)
  const readRuns = existsSync(databasePath)
  let tasks: RepeatedTask[] = []
  if (readRuns) {
    const database = new Database(databasePath, { readonly: true })
    try {
      tasks = repeatedTasks(database)
    } finally {
      database.close()
    }
  }
  const repeats = findRepeats({
    tasks,
    fixes: escapedFixes(root),
    checks: parsed.data,
    read: (path) => readIfExists(join(root, path)),
  })
  return { repeats, readRuns }
}

export function formatRepeats({ repeats, readRuns }: ReturnType<typeof loadRepeats>) {
  const open = repeats.filter((repeat) => repeat.open)
  return [
    `Errores repetidos: ${repeats.length} · ${open.length ? `✗ ${open.length} sin check` : '✓ todos con check'}${readRuns ? '' : ' · corridas sin leer: no hay base de datos'}`,
    ...repeats.map(
      ({ case: id, detail, open: reason }) =>
        `${reason ? '✗' : '✓'} ${id} · ${detail}${reason ? ` · ${reason}` : ''}`,
    ),
  ].join('\n')
}

/** Una línea para el arranque; vacía si no hay nada abierto. */
export function repeatsNotice(repeats: Repeat[]): string {
  const open = repeats.filter((repeat) => repeat.open)
  return open.length
    ? `✗ Errores repetidos sin check: ${open.map((repeat) => repeat.case).join(', ')} — \`bun run method:report\`; se registra en docs/method-checks.json.`
    : ''
}
