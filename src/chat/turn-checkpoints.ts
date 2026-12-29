import { spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import {
  chmodSync,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  renameSync,
  rmdirSync,
  rmSync,
  statSync,
  symlinkSync,
  unlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { lstat, readdir, readFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { parseJson, z } from '../boundary/index.ts'
import { db } from '../db/sqlite.ts'
import { commitEnv } from '../run/sandbox.ts'
import type { FileNotice } from './context-delta.ts'

/**
 * USO.74.2 — foto de la carpeta real antes y después de cada respuesta, como árboles git hechos con un índice
 * temporal: no toca el índice, HEAD ni las ramas. Undo devuelve solo los archivos que esas respuestas cambiaron.
 */

const REFS = 'refs/orchestos'
const RETENTION_MS = 30 * 24 * 60 * 60 * 1000
const GITLINK = '160000'

export type CheckpointAction = 'undo' | 'redo'

export interface FileChange {
  path: string
  effect: 'restore' | 'delete' | 'recreate'
  editedLater: boolean
}

export interface TurnCheck {
  state: 'passed' | 'failed' | 'unverified'
  command?: string
  reason?: string
  output?: string
}

export interface TurnChanges {
  files: number
  state: 'applied' | 'undone'
  canRedo: boolean
  check?: TurnCheck
}

export class CheckpointError extends Error {
  constructor(
    message: string,
    readonly status = 409,
  ) {
    super(message)
  }
}

interface Row {
  turn_id: string
  tree_before: string
  tree_after: string | null
  head_before: string | null
  head_after: string | null
  raw: number
  files_json: string | null
  undone_at: string | null
  undone_tree: string | null
  undone_json: string | null
  check_json: string | null
}

const STORED_CHECK = z.union([
  z.object({ state: z.literal('none') }),
  z.object({
    command: z.string(),
    code: z.number(),
    output: z.string(),
    reason: z.string().optional(),
    tree: z.string(),
  }),
])
const NO_CHECK = JSON.stringify({ state: 'none' })

const UNDONE_BATCH = z.object({
  anchor: z.string(),
  lastTurnId: z.string(),
  /** Lo que Undo dejó en cada ruta; `null` = borrada. */
  left: z.array(z.tuple([z.string(), z.string().nullable()])),
})
type UndoneBatch = z.infer<typeof UNDONE_BATCH>

const NOTICES = z.array(z.object({ action: z.enum(['undo', 'redo']), paths: z.array(z.string()) }))

function git(
  cwd: string,
  args: string[],
  options: { env?: Record<string, string>; input?: string; ok?: number[] } = {},
): Promise<{ code: number; stdout: string; bytes: Buffer }> {
  return new Promise((done, fail) => {
    const child = spawn('git', args, {
      cwd,
      env: { ...commitEnv(process.env), GIT_OPTIONAL_LOCKS: '0', ...options.env },
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    const out: Buffer[] = []
    const err: Buffer[] = []
    child.stdout.on('data', (chunk) => out.push(chunk))
    child.stderr.on('data', (chunk) => err.push(chunk))
    child.on('error', fail)
    child.on('close', (code) => {
      const exit = code ?? 1
      if (!(options.ok ?? [0]).includes(exit))
        return fail(new Error(`git ${args[0]} failed: ${Buffer.concat(err).toString().trim()}`))
      const bytes = Buffer.concat(out)
      done({ code: exit, stdout: bytes.toString(), bytes })
    })
    child.stdin.on('error', () => {})
    child.stdin.end(options.input ?? '')
  })
}

const nulList = (output: string): string[] => output.split('\0').filter(Boolean)
const nulInput = (paths: readonly string[]): string => paths.map((path) => `${path}\0`).join('')
const internal = (path: string): boolean => path === '.orchestos' || path.startsWith('.orchestos/')

async function isRepo(root: string): Promise<boolean> {
  const result = await git(root, ['rev-parse', '--is-inside-work-tree'], { ok: [0, 128] })
  return result.stdout.trim() === 'true'
}

async function headOf(root: string): Promise<string | null> {
  const result = await git(root, ['rev-parse', '-q', '--verify', 'HEAD'], { ok: [0, 1, 128] })
  return result.stdout.trim() || null
}

async function lstatOrNull(path: string) {
  try {
    return await lstat(path)
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException
    if (code === 'ENOENT' || code === 'ENOTDIR') return null
    throw error
  }
}

const parentsOf = (path: string): string[] => {
  const parts = path.split('/')
  return parts.slice(1).map((_, index) => parts.slice(0, index + 1).join('/'))
}

async function underSymlink(root: string, path: string): Promise<boolean> {
  for (const parent of parentsOf(path))
    if ((await lstatOrNull(join(root, parent)))?.isSymbolicLink()) return true
  return false
}

/** Sondas sustituibles en los tests. */
export const checkpointProbes = {
  /** `--attr-source` existe desde git 2.41. */
  attrSource: async (root: string, emptyTree: string): Promise<boolean> =>
    (
      await git(root, [`--attr-source=${emptyTree}`, 'rev-parse', '--git-dir'], {
        ok: [0, 128, 129],
      })
    ).code === 0,
  /** Justo antes de comprobar y reemplazar cada ruta. */
  beforeReplace: (_path: string): void => {},
}

const RAW_CONFIG = [
  '-c',
  'core.autocrlf=false',
  '-c',
  'core.eol=lf',
  '-c',
  'core.safecrlf=false',
  '-c',
  'core.attributesFile=/dev/null',
]
const CONVERTING =
  /(?:^|\s)(?:(?:text|crlf|eol|ident|filter|working-tree-encoding)(?:=\S*)?)(?=\s|$)/
const LFS = /(?:^|\s)filter=lfs(?=\s|$)/

const gitPath = async (root: string, name: string): Promise<string> =>
  resolve(root, (await git(root, ['rev-parse', '--git-path', name])).stdout.replace(/\r?\n$/, ''))

async function attributeText(path: string): Promise<string> {
  try {
    return (await readFile(path, 'utf8'))
      .split('\n')
      .filter((line) => !line.trimStart().startsWith('#'))
      .join('\n')
  } catch {
    return ''
  }
}

const config = async (root: string, args: string[]): Promise<string> =>
  (await git(root, ['config', ...args], { ok: [0, 1] })).stdout.trim()

/**
 * `plain`: git no convierte contenido (o usa LFS, que no pierde datos). `raw`: convierte y hay que
 * saltarse la conversión. `null`: convierte y no se puede saltar, así que no hay Undo.
 */
async function snapshotMode(root: string): Promise<'plain' | 'raw' | null> {
  const [listed, infoPath, configured, autocrlf, system] = await Promise.all([
    git(root, [
      'ls-files',
      '-z',
      '-c',
      '-o',
      '--exclude-standard',
      '--',
      ':(glob)**/.gitattributes',
    ]),
    gitPath(root, 'info/attributes'),
    config(root, ['--path', '--get', 'core.attributesFile']),
    config(root, ['--get', 'core.autocrlf']),
    git(root, ['var', 'GIT_ATTR_SYSTEM'], { ok: [0, 1, 128, 129] }),
  ])
  const global =
    configured || join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'git/attributes')
  const [info = '', ...others] = await Promise.all(
    [
      infoPath,
      ...nulList(listed.stdout).map((file) => join(root, file)),
      resolve(root, global),
      ...(system.stdout.trim() ? [system.stdout.trim()] : []),
    ].map(attributeText),
  )
  const texts = [info, ...others]
  if (texts.some((text) => LFS.test(text))) return 'plain'
  const converts =
    !['', 'false', 'no', 'off', '0'].includes(autocrlf.toLowerCase()) ||
    texts.some((text) => CONVERTING.test(text))
  if (!converts) return 'plain'
  // `info/attributes` manda sobre `--attr-source`: con él no hay modo crudo.
  if (CONVERTING.test(info)) return null
  const emptyTree = await emptyTreeOf(root)
  return (await checkpointProbes.attrSource(root, emptyTree)) ? 'raw' : null
}

const emptyTreeOf = async (root: string): Promise<string> =>
  (await git(root, ['hash-object', '-t', 'tree', '--stdin'])).stdout.trim()

/** git compara contra la fecha del índice para detectar cambios del mismo instante: se conserva. */
function copyIndex(from: string, to: string): void {
  const { atime, mtime } = statSync(from)
  copyFileSync(from, to)
  utimesSync(to, atime, mtime)
}

/** `force`: rutas que entran en la foto aunque `.gitignore` las cubra ahora. */
async function snapshot(root: string, raw: boolean, force: readonly string[] = []) {
  const temporary = mkdtempSync(join(tmpdir(), 'orchestos-checkpoint-'))
  try {
    const index = join(temporary, 'index')
    const env: Record<string, string> = { GIT_INDEX_FILE: index }
    if (raw) env.GIT_ATTR_NOSYSTEM = '1'
    const flags = raw ? [`--attr-source=${await emptyTreeOf(root)}`, ...RAW_CONFIG] : []
    // En crudo no sirve el índice real (guarda blobs convertidos): hay uno propio como caché.
    const source = await gitPath(root, raw ? 'orchestos-checkpoint-index' : 'index')
    if (existsSync(source)) copyIndex(source, index)
    const ignored =
      (await git(root, ['check-ignore', '-q', '.orchestos'], { ok: [0, 1] })).code === 0
    await git(
      root,
      [...flags, 'add', '-A', '--', '.', ...(ignored ? [] : [':(exclude).orchestos'])],
      { env },
    )
    const present: string[] = []
    const forced = [...force]
    if (raw) {
      // El índice propio debe tener lo mismo que tendría el real: lo versionado aunque esté ignorado, y nada más ignorado.
      const list = async (args: string[], listEnv?: Record<string, string>) =>
        nulList((await git(root, ['ls-files', '-z', ...args], { env: listEnv })).stdout)
      const tracked = new Set(await list(['-c']))
      const stale = (await list(['-c', '-i', '--exclude-standard'], env)).filter(
        (path) => !tracked.has(path),
      )
      if (stale.length)
        await git(root, ['update-index', '--force-remove', '-z', '--stdin'], {
          env,
          input: nulInput(stale),
        })
      forced.push(...(await list(['-c', '-i', '--exclude-standard'])))
    }
    for (const path of forced) {
      const stat = await lstatOrNull(join(root, path))
      if (stat && !stat.isDirectory() && !(await underSymlink(root, path))) present.push(path)
    }
    if (present.length)
      await git(
        root,
        [
          ...flags,
          '--literal-pathspecs',
          'add',
          '-f',
          '--pathspec-from-file=-',
          '--pathspec-file-nul',
        ],
        { env, input: nulInput(present) },
      )
    const tree = (await git(root, ['write-tree'], { env })).stdout.trim()
    if (raw) {
      const next = `${source}.${randomUUID()}`
      copyIndex(index, next)
      renameSync(next, source)
    }
    return tree
  } finally {
    rmSync(temporary, { recursive: true, force: true })
  }
}

async function keep(root: string, ref: string, tree: string, chain = false): Promise<void> {
  const previous = chain
    ? (await git(root, ['rev-parse', '-q', '--verify', ref], { ok: [0, 1] })).stdout.trim()
    : ''
  const commit = (
    await git(
      root,
      ['commit-tree', tree, ...(previous ? ['-p', previous] : []), '-m', 'orchestos: checkpoint'],
      {
        env: {
          GIT_AUTHOR_NAME: 'orchestos',
          GIT_AUTHOR_EMAIL: 'orchestos@localhost',
          GIT_COMMITTER_NAME: 'orchestos',
          GIT_COMMITTER_EMAIL: 'orchestos@localhost',
        },
      },
    )
  ).stdout.trim()
  await git(root, ['update-ref', ref, commit])
}

async function prune(root: string): Promise<void> {
  const refs = (
    await git(root, [
      'for-each-ref',
      '--format=%(refname) %(committerdate:unix)',
      `${REFS}/checkpoints/`,
      `${REFS}/undone/`,
    ])
  ).stdout
  const exists = db.query<{ id: string }, [string]>('SELECT id FROM chat_turns WHERE id = ?')
  for (const line of refs.split('\n').filter(Boolean)) {
    const [ref = '', at] = line.split(' ')
    const [, , kind, turnId = ''] = ref.split('/')
    const expired = Date.now() - Number(at) * 1000 > RETENTION_MS
    if (expired || (kind === 'checkpoints' && !exists.get(turnId)))
      await git(root, ['update-ref', '-d', ref])
  }
}

/** Rutas ignoradas antes del turno: si el turno las des-ignora, no son archivos que haya creado. */
async function ignoredPaths(root: string): Promise<Set<string>> {
  const list = async (args: string[]) =>
    nulList((await git(root, ['ls-files', '-o', '-i', '--exclude-standard', '-z', ...args])).stdout)
  const entries = await list(['--directory'])
  const directories = entries.filter((entry) => entry.endsWith('/'))
  if (!directories.length) return new Set(entries)
  const byRule = new Set(
    nulList(
      (
        await git(root, ['check-ignore', '-z', '--stdin'], {
          input: nulInput(directories),
          ok: [0, 1],
        })
      ).stdout,
    ),
  )
  // Un directorio sin regla propia solo colapsa porque todo lo de hoy está ignorado: se anota archivo por archivo.
  const loose = directories.filter((directory) => !byRule.has(directory))
  const files = loose.length
    ? await list(['--', ...loose.map((directory) => `:(literal)${directory}`)])
    : []
  return new Set([...entries.filter((entry) => !loose.includes(entry)), ...files])
}

async function taskCommitPaths(
  root: string,
  from: string | null,
  to: string | null,
): Promise<Set<string>> {
  const paths = new Set<string>()
  if (!to || from === to) return paths
  const shas = (await git(root, ['log', '--format=%H', from ? `${from}..${to}` : to])).stdout
    .split('\n')
    .filter(Boolean)
  const fromTask = db.query<{ found: number }, [string]>(
    'SELECT 1 AS found FROM runs WHERE commit_sha = ? LIMIT 1',
  )
  for (const sha of shas) {
    if (!fromTask.get(sha)) continue
    const parent = await git(root, ['rev-parse', '-q', '--verify', `${sha}^1`], { ok: [0, 1] })
    const range = parent.code === 0 ? [`${sha}^1`, sha] : ['--root', '--no-commit-id', sha]
    const out = await git(root, [
      'diff-tree',
      '-r',
      '-z',
      '--no-renames',
      '--name-only',
      '--relative',
      ...range,
    ])
    for (const path of nulList(out.stdout)) paths.add(path)
  }
  return paths
}

async function changedPaths(
  root: string,
  before: string,
  after: string,
): Promise<{ path: string; added: boolean }[]> {
  const records = nulList(
    (await git(root, ['diff-tree', '-r', '-z', '--no-renames', '--relative', before, after]))
      .stdout,
  )
  const changes: { path: string; added: boolean }[] = []
  for (let index = 0; index + 1 < records.length; index += 2) {
    const [oldMode = '', newMode] = (records[index] ?? '').slice(1).split(' ')
    const path = records[index + 1] ?? ''
    if (oldMode === GITLINK || newMode === GITLINK || internal(path)) continue
    changes.push({ path, added: oldMode === '000000' })
  }
  return changes
}

/** Una sola restauración por proyecto; un turno nuevo espera antes de tomar su foto. */
const restoring = new Map<string, Promise<unknown>>()

export interface TurnCheckpoint {
  /** Foto "después". Idempotente y nunca falla: sin ella esa respuesta no ofrece Undo. */
  finish(): Promise<void>
}

export async function beginTurnCheckpoint(input: {
  turnId: string
  projectId: string
  root: string
  /** El turno ofrece `check_result`: sin llamada, la respuesta queda sin comprobar. */
  check?: boolean
}): Promise<TurnCheckpoint | null> {
  const { turnId, projectId, root } = input
  try {
    await restoring.get(projectId)?.catch(() => {})
    if (!(await isRepo(root))) return null
    await prune(root).catch((error) => console.warn('[chat] could not prune checkpoints', error))
    const mode = await snapshotMode(root)
    if (!mode) return null
    const raw = mode === 'raw'
    const ignored = await ignoredPaths(root)
    const head = await headOf(root)
    const before = await snapshot(root, raw)
    await keep(root, `${REFS}/checkpoints/${turnId}/before`, before)
    db.run(
      'INSERT OR REPLACE INTO chat_turn_checkpoints (turn_id, tree_before, head_before, raw, check_json) VALUES (?, ?, ?, ?, ?)',
      [turnId, before, head, raw ? 1 : 0, input.check ? NO_CHECK : null],
    )
    let finished: Promise<void> | null = null
    const close = async () => {
      try {
        // Si la respuesta activó una conversión, las dos fotos ya no serían comparables: sin Undo.
        if (!raw && (await snapshotMode(root)) !== 'plain') return
        const after = await snapshot(root, raw)
        const headAfter = await headOf(root)
        await keep(root, `${REFS}/checkpoints/${turnId}/after`, after)
        const fromTasks = await taskCommitPaths(root, head, headAfter)
        const wasIgnored = (path: string) =>
          ignored.has(path) || parentsOf(path).some((parent) => ignored.has(`${parent}/`))
        const files = (await changedPaths(root, before, after))
          .filter(({ path, added }) => !fromTasks.has(path) && !(added && wasIgnored(path)))
          .map(({ path }) => path)
        db.run(
          'UPDATE chat_turn_checkpoints SET tree_after = ?, head_after = ?, files_json = ? WHERE turn_id = ?',
          [after, headAfter, JSON.stringify(files), turnId],
        )
      } catch (error) {
        console.warn('[chat] could not close the turn checkpoint', error)
      }
    }
    return {
      finish: () => {
        finished ??= close()
        return finished
      },
    }
  } catch (error) {
    console.warn('[chat] could not take the turn checkpoint', error)
    return null
  }
}

/** Guarda la última prueba del turno con la foto del proyecto tomada justo después. */
export async function recordTurnCheck(
  turnId: string,
  root: string,
  result: { command: string; code: number; output: string; reason?: string },
): Promise<void> {
  const row = db
    .query<{ raw: number }, [string]>(
      'SELECT raw FROM chat_turn_checkpoints WHERE turn_id = ? AND check_json IS NOT NULL',
    )
    .get(turnId)
  if (!row) return
  let stored = NO_CHECK
  try {
    stored = JSON.stringify({ ...result, tree: await snapshot(root, Boolean(row.raw)) })
  } catch (error) {
    console.warn('[chat] could not take the check snapshot', error)
  }
  db.run('UPDATE chat_turn_checkpoints SET check_json = ? WHERE turn_id = ?', [stored, turnId])
}

function checkOf(row: Row): TurnCheck | undefined {
  if (row.undone_at) return undefined
  const check = stored(STORED_CHECK, row.check_json)
  if (!check) return undefined
  if ('state' in check) return { state: 'unverified' }
  const shown = { command: check.command, ...(check.output ? { output: check.output } : {}) }
  const reason = check.reason ?? (check.tree !== row.tree_after ? 'changed afterwards' : undefined)
  if (reason) return { state: 'unverified', reason, ...shown }
  return { state: check.code === 0 ? 'passed' : 'failed', ...shown }
}

function sessionRows(sessionId: string): Row[] {
  return db
    .query<Row, [string]>(
      `SELECT c.* FROM chat_turn_checkpoints c JOIN chat_turns t ON t.id = c.turn_id
       WHERE t.session_id = ? ORDER BY t.rowid`,
    )
    .all(sessionId)
}

/** Columnas JSON propias: si una no cumple su forma, se trata como vacía. */
function stored<S extends z.ZodType>(schema: S, text: string | null): z.infer<S> | null {
  if (!text) return null
  const parsed = parseJson(schema, text)
  return parsed.ok ? parsed.data : null
}

const filesOf = (row: Row): string[] => stored(z.array(z.string()), row.files_json) ?? []
const batchOf = (row: Row): UndoneBatch | null => stored(UNDONE_BATCH, row.undone_json)

function lastTurnId(sessionId: string): string | null {
  return (
    db
      .query<{ id: string }, [string]>(
        'SELECT id FROM chat_turns WHERE session_id = ? ORDER BY rowid DESC LIMIT 1',
      )
      .get(sessionId)?.id ?? null
  )
}

/** El último Undo de la sesión, mientras no haya empezado otro turno. */
function redoable(sessionId: string, rows: Row[]): UndoneBatch | null {
  const latest = rows
    .filter((row) => row.undone_at)
    .sort((a, b) => (b.undone_at ?? '').localeCompare(a.undone_at ?? ''))[0]
  const batch = latest ? batchOf(latest) : null
  return batch && batch.lastTurnId === lastTurnId(sessionId) ? batch : null
}

export function sessionTurnChanges(sessionId: string): Map<string, TurnChanges> {
  const rows = sessionRows(sessionId)
  const redo = redoable(sessionId, rows)
  return new Map(
    rows
      .filter((row) => filesOf(row).length)
      .map((row) => {
        const check = checkOf(row)
        return [
          row.turn_id,
          {
            files: filesOf(row).length,
            state: row.undone_at ? 'undone' : 'applied',
            canRedo: redo?.anchor === row.turn_id,
            ...(check ? { check } : {}),
          },
        ]
      }),
  )
}

async function entries(root: string, tree: string): Promise<Map<string, string>> {
  const out = (await git(root, ['ls-tree', '-r', '-z', tree])).stdout
  return new Map(
    nulList(out).map((record) => {
      const tab = record.indexOf('\t')
      const [mode, , oid] = record.slice(0, tab).split(' ')
      return [record.slice(tab + 1), `${mode} ${oid}`]
    }),
  )
}

interface Target {
  path: string
  tree: string
  entry: string | null
  /** Lo que la ruta debería contener si nadie la tocó después. */
  expected: string | null
}

interface Plan {
  rows: Row[]
  targets: Target[]
  raw: boolean
}

/** Undo usa el modo con que se tomaron las fotos. */
async function planMode(root: string, rows: Row[]): Promise<boolean> {
  if (!rows.length) return false
  const raw = Boolean(rows[0]?.raw)
  const usable =
    rows.every((row) => Boolean(row.raw) === raw) &&
    (raw
      ? await checkpointProbes.attrSource(root, await emptyTreeOf(root))
      : (await snapshotMode(root)) === 'plain')
  if (!usable) throw new CheckpointError('Undo unavailable: git converts these files')
  return raw
}

async function planFor(
  root: string,
  sessionId: string,
  turnId: string,
  action: CheckpointAction,
): Promise<Plan> {
  const all = sessionRows(sessionId)
  const cache = new Map<string, Map<string, string>>()
  const lookup = async (tree: string, path: string) => {
    let found = cache.get(tree)
    if (!found) {
      try {
        found = await entries(root, tree)
      } catch {
        throw new CheckpointError('Checkpoint expired')
      }
      cache.set(tree, found)
    }
    return found.get(path) ?? null
  }
  if (action === 'redo') {
    const batch = redoable(sessionId, all)
    if (!batch || batch.anchor !== turnId) throw new CheckpointError('Nothing to redo')
    const rows = all.filter((row) => row.undone_at && batchOf(row)?.anchor === turnId)
    const tree = rows[0]?.undone_tree
    if (!tree) throw new CheckpointError('Nothing to redo')
    const targets: Target[] = []
    for (const [path, expected] of batch.left)
      targets.push({ path, tree, entry: await lookup(tree, path), expected })
    return { rows, targets, raw: await planMode(root, rows) }
  }
  const order = db
    .query<{ id: string }, [string]>(
      'SELECT id FROM chat_turns WHERE session_id = ? ORDER BY rowid',
    )
    .all(sessionId)
    .map((turn) => turn.id)
  const from = order.indexOf(turnId)
  const rows = all.filter(
    (row) => !row.undone_at && filesOf(row).length && order.indexOf(row.turn_id) >= from,
  )
  const range = new Map<string, { first: Row; last: Row }>()
  for (const row of rows)
    for (const path of filesOf(row))
      range.set(path, { first: range.get(path)?.first ?? row, last: row })
  const targets: Target[] = []
  for (const [path, { first, last }] of range)
    targets.push({
      path,
      tree: first.tree_before,
      entry: await lookup(first.tree_before, path),
      expected: await lookup(last.tree_after as string, path),
    })
  return { rows, targets, raw: await planMode(root, rows) }
}

function describe(plan: Plan, action: CheckpointAction, current: Map<string, string>) {
  const sorted = [...plan.targets].sort((a, b) => (a.path < b.path ? -1 : 1))
  const files: FileChange[] = sorted.map(({ path, entry, expected }) => {
    const now = current.get(path) ?? null
    let effect: FileChange['effect'] = 'restore'
    if (!entry) effect = 'delete'
    else if (!now) effect = 'recreate'
    return { path, effect, editedLater: now !== expected }
  })
  const fingerprint = createHash('sha256')
    .update(
      JSON.stringify([
        action,
        plan.rows.map((row) => row.turn_id),
        sorted.map(({ path, entry }) => [path, current.get(path) ?? null, entry]),
      ]),
    )
    .digest('hex')
  return { files, fingerprint }
}

export async function previewChanges(input: {
  root: string
  sessionId: string
  turnId: string
  action: CheckpointAction
}): Promise<{ files: FileChange[]; fingerprint: string }> {
  const { root, sessionId, turnId, action } = input
  if (!(await isRepo(root))) throw new CheckpointError('Not a git repository')
  const plan = await planFor(root, sessionId, turnId, action)
  const tree = await snapshot(
    root,
    plan.raw,
    plan.targets.map((target) => target.path),
  )
  return describe(plan, action, await entries(root, tree))
}

/** Rechaza antes de tocar nada lo que obligaría a borrar algo fuera del plan o a salir de la raíz. */
async function assertSafe(root: string, targets: Target[], current: Map<string, string>) {
  const removed = new Set(targets.filter((t) => !t.entry && current.has(t.path)).map((t) => t.path))
  const refuse = (path: string) => {
    throw new CheckpointError(`Cannot restore ${JSON.stringify(path)}: something else is there`)
  }
  const onlyRemoved = async (directory: string): Promise<void> => {
    for (const item of await readdir(join(root, directory), { withFileTypes: true })) {
      const path = `${directory}/${item.name}`
      if (item.isDirectory()) await onlyRemoved(path)
      else if (!removed.has(path)) refuse(directory)
    }
  }
  for (const { path, entry } of targets) {
    for (const parent of parentsOf(path)) {
      const stat = await lstatOrNull(join(root, parent))
      if (!stat) break
      if (!stat.isDirectory() && !removed.has(parent) && (entry || stat.isSymbolicLink()))
        refuse(parent)
    }
    if (entry && (await lstatOrNull(join(root, path)))?.isDirectory()) await onlyRemoved(path)
  }
}

/** Lo que hay (o debe haber) en una ruta; `null` = nada. */
/** `permissions`: los de un archivo que Undo borró, para devolverlo igual si hay que volver atrás. */
type Content = { mode: string; bytes: Buffer; permissions?: number } | null

class Conflict extends CheckpointError {
  constructor() {
    super('Files changed, review again')
  }
}

interface Disk {
  root: string
  raw: boolean
  fileMode: boolean
  symlinks: boolean
}

async function contentOf(disk: Disk, path: string, entry: string | null): Promise<Content> {
  if (!entry) return null
  const [mode = '', oid = ''] = entry.split(' ')
  // Fuera del modo crudo, los filtros (LFS) se aplican como al hacer checkout.
  const filtered = !disk.raw && mode !== '120000'
  const { bytes } = await git(
    disk.root,
    filtered ? ['cat-file', '--filters', `--path=${path}`, oid] : ['cat-file', 'blob', oid],
  )
  return { mode, bytes }
}

function lstatSyncOrNull(path: string) {
  try {
    return lstatSync(path)
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException
    if (code === 'ENOENT' || code === 'ENOTDIR') return null
    throw error
  }
}

const emptyDirectory = (path: string): boolean =>
  readdirSync(path, { withFileTypes: true }).every(
    (item) => item.isDirectory() && emptyDirectory(join(path, item.name)),
  )

function holds(disk: Disk, path: string, content: Content): boolean {
  if (parentsOf(path).some((parent) => lstatSyncOrNull(join(disk.root, parent))?.isSymbolicLink()))
    return false
  const file = join(disk.root, path)
  const stat = lstatSyncOrNull(file)
  if (!content) return !stat || (stat.isDirectory() && emptyDirectory(file))
  if (!stat) return false
  // Git en Windows trae `core.symlinks=false` aunque en el disco haya enlaces de verdad.
  if (content.mode === '120000' && (disk.symlinks || stat.isSymbolicLink()))
    return stat.isSymbolicLink() && readlinkSync(file, 'buffer').equals(content.bytes)
  if (!stat.isFile()) return false
  if (disk.fileMode && Boolean(stat.mode & 0o100) !== (content.mode === '100755')) return false
  return readFileSync(file).equals(content.bytes)
}

function removeEmptyParents(root: string, path: string): void {
  for (const parent of parentsOf(path).reverse()) {
    try {
      rmdirSync(join(root, parent))
    } catch {
      break
    }
  }
}

function removeEmptyTree(path: string): void {
  for (const item of readdirSync(path)) removeEmptyTree(join(path, item))
  rmdirSync(path)
}

/**
 * Cambia la ruta de `from` a `to`. Todo síncrono entre la comprobación y el reemplazo: la única
 * ventana para pisar una edición ajena es la del propio `rename`/`unlink`.
 */
function replace(disk: Disk, path: string, from: Content, to: Content): void {
  const file = join(disk.root, path)
  if (!to) {
    checkpointProbes.beforeReplace(path)
    if (!holds(disk, path, from)) throw new Conflict()
    const stat = lstatSyncOrNull(file)
    if (!stat || stat.isDirectory()) return
    if (from && stat.isFile()) from.permissions = stat.mode & 0o7777
    unlinkSync(file)
    removeEmptyParents(disk.root, path)
    return
  }
  const temporary = join(dirname(file), `.orchestos-restore-${randomUUID()}`)
  try {
    // Bun en Windows da EEXIST al recrear una carpeta con el atributo de solo lectura.
    if (!lstatSyncOrNull(dirname(file))?.isDirectory())
      mkdirSync(dirname(file), { recursive: true })
    const linked = disk.symlinks || lstatSyncOrNull(file)?.isSymbolicLink()
    if (to.mode === '120000' && linked) symlinkSync(to.bytes, temporary)
    else {
      const executable = to.mode === '100755'
      writeFileSync(temporary, to.bytes, { mode: executable ? 0o777 : 0o666 })
      const current = lstatSyncOrNull(file)
      if (current?.isFile()) {
        let permissions = current.mode & 0o7777
        if (executable) permissions |= (permissions & 0o444) >> 2
        else if (disk.fileMode) permissions &= ~0o111
        chmodSync(temporary, permissions)
      } else if (to.permissions !== undefined) chmodSync(temporary, to.permissions)
    }
    checkpointProbes.beforeReplace(path)
    if (!holds(disk, path, from)) throw new Conflict()
    if (lstatSyncOrNull(file)?.isDirectory()) removeEmptyTree(file)
    renameSync(temporary, file)
  } catch (error) {
    rmSync(temporary, { force: true })
    removeEmptyParents(disk.root, path)
    throw error
  }
}

/** Lleva las rutas de la foto `saved` a sus destinos; si algo falla, deshace solo lo que él escribió. */
async function apply(
  root: string,
  raw: boolean,
  targets: Target[],
  current: Map<string, string>,
  onRollbackFailure: () => CheckpointError,
): Promise<void> {
  const disk: Disk = {
    root,
    raw,
    fileMode: (await config(root, ['--type=bool', '--get', 'core.filemode'])) !== 'false',
    symlinks: (await config(root, ['--type=bool', '--get', 'core.symlinks'])) !== 'false',
  }
  const pending = targets
    .filter((target) => (current.get(target.path) ?? null) !== target.entry)
    // Primero los borrados, del más hondo al más corto.
    .sort((a, b) =>
      a.entry || b.entry
        ? Number(Boolean(a.entry)) - Number(Boolean(b.entry))
        : b.path.length - a.path.length,
    )
  const steps: { path: string; from: Content; to: Content }[] = []
  for (const { path, entry } of pending)
    steps.push({
      path,
      from: await contentOf(disk, path, current.get(path) ?? null),
      to: await contentOf(disk, path, entry),
    })
  const done: typeof steps = []
  try {
    for (const step of steps) {
      replace(disk, step.path, step.from, step.to)
      done.push(step)
    }
  } catch (error) {
    console.warn('[chat] restore failed, rolling back', error)
    let failed = false
    for (const { path, from, to } of done.reverse()) {
      try {
        replace(disk, path, to, from)
      } catch (rollbackError) {
        // Un conflicto aquí es una edición del usuario sobre lo que dejó Undo: se respeta.
        if (rollbackError instanceof Conflict) continue
        console.warn('[chat] rollback failed', rollbackError)
        failed = true
      }
    }
    if (failed) throw onRollbackFailure()
    if (error instanceof Conflict) throw error
    throw new CheckpointError('Restore failed, nothing changed', 500)
  }
}

function projectIsBusy(projectId: string): boolean {
  return Boolean(
    db
      .query<{ found: number }, [string, string]>(
        `SELECT 1 AS found FROM chat_turns
         WHERE project_id = ? AND status = 'pending' AND owner_expires_at >= ? LIMIT 1`,
      )
      .get(projectId, new Date().toISOString()),
  )
}

export function pendingFileNotice(sessionId: string): {
  raw: string | null
  notices: FileNotice[]
} {
  const raw =
    db
      .query<{ pending_file_notice: string | null }, [string]>(
        'SELECT pending_file_notice FROM chat_sessions WHERE id = ?',
      )
      .get(sessionId)?.pending_file_notice ?? null
  return { raw, notices: stored(NOTICES, raw) ?? [] }
}

export function consumeFileNotice(sessionId: string, raw: string): void {
  db.run(
    'UPDATE chat_sessions SET pending_file_notice = NULL WHERE id = ? AND pending_file_notice = ?',
    [sessionId, raw],
  )
}

function addFileNotice(sessionId: string, notice: FileNotice): void {
  const { notices } = pendingFileNotice(sessionId)
  const last = notices.at(-1)
  // Deshacer y rehacer lo mismo antes del siguiente mensaje no le cambió nada al agente.
  if (
    last &&
    last.action !== notice.action &&
    JSON.stringify(last.paths) === JSON.stringify(notice.paths)
  )
    notices.pop()
  else notices.push(notice)
  db.run('UPDATE chat_sessions SET pending_file_notice = ? WHERE id = ?', [
    notices.length ? JSON.stringify(notices) : null,
    sessionId,
  ])
}

export async function restoreChanges(input: {
  root: string
  projectId: string
  sessionId: string
  turnId: string
  action: CheckpointAction
  fingerprint: string
}): Promise<{ files: number }> {
  const { root, projectId, sessionId, turnId, action, fingerprint } = input
  if (restoring.has(projectId) || projectIsBusy(projectId))
    throw new CheckpointError('A reply is still running')
  const run = async () => {
    if (!(await isRepo(root))) throw new CheckpointError('Not a git repository')
    const plan = await planFor(root, sessionId, turnId, action)
    const paths = plan.targets.map((target) => target.path)
    const saved = await snapshot(root, plan.raw, paths)
    const current = await entries(root, saved)
    if (describe(plan, action, current).fingerprint !== fingerprint)
      throw new CheckpointError('Files changed, review again')
    const anchor = action === 'undo' ? plan.rows[0]?.turn_id : turnId
    if (!anchor || !plan.targets.length) throw new CheckpointError('Nothing to undo')
    await assertSafe(root, plan.targets, current)
    await keep(root, `${REFS}/undone/${anchor}`, saved, true)
    await apply(
      root,
      plan.raw,
      plan.targets,
      current,
      () => new CheckpointError(`Restore failed; copy kept at ${REFS}/undone/${anchor}`, 500),
    )
    const batch: UndoneBatch = {
      anchor,
      lastTurnId: lastTurnId(sessionId) ?? anchor,
      left: plan.targets.map((target) => [target.path, target.entry]),
    }
    const now = new Date().toISOString()
    db.transaction(() => {
      for (const row of plan.rows)
        db.run(
          'UPDATE chat_turn_checkpoints SET undone_at = ?, undone_tree = ?, undone_json = ? WHERE turn_id = ?',
          action === 'undo'
            ? [now, saved, JSON.stringify(batch), row.turn_id]
            : [null, null, null, row.turn_id],
        )
      addFileNotice(sessionId, { action, paths: [...paths].sort() })
    })()
    return { files: plan.targets.length }
  }
  const work = run()
  restoring.set(projectId, work)
  try {
    return await work
  } finally {
    restoring.delete(projectId)
  }
}
