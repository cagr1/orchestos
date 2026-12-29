import { realpathSync } from 'node:fs'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import type { CliNotice } from '../run/executors/cli-failure.ts'
import type { ExecutorStepEvent } from '../run/executors/step-event.ts'
import { db } from './sqlite.ts'

interface ChatTurnStepRecord {
  id: number
  session_id: string
  turn_id: string
  seq: number
  type: ExecutorStepEvent['type']
  tool: string | null
  target: string | null
  added: number | null
  removed: number | null
  exit_code: number | null
  ok: number | null
  output: string | null
  detail: string | null
  duration_ms: number | null
  created_at: string
}

interface InsertChatTurnStepInput {
  sessionId: string
  turnId: string
  seq: number
  type: ChatTurnStepRecord['type']
  notice?: CliNotice
  tool?: string
  target?: string
  added?: number
  removed?: number
  exitCode?: number
  ok?: boolean
  output?: string
  detail?: string
  durationMs?: number
}

const OUTPUT_MAX = 4096

export function insertChatTurnStep(input: InsertChatTurnStepInput): ChatTurnStepRecord {
  const createdAt = new Date().toISOString()
  const result = db.run(
    `INSERT INTO chat_turn_steps
      (session_id, turn_id, seq, type, tool, target, added, removed, exit_code, ok, output, detail, duration_ms, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      input.sessionId,
      input.turnId,
      input.seq,
      input.type,
      input.tool ?? null,
      input.target ?? null,
      input.added ?? null,
      input.removed ?? null,
      input.exitCode ?? null,
      input.ok === undefined ? null : input.ok ? 1 : 0,
      input.output?.slice(0, OUTPUT_MAX) ?? null,
      input.notice ? JSON.stringify(input.notice) : (input.detail?.slice(0, OUTPUT_MAX) ?? null),
      input.durationMs ?? null,
      createdAt,
    ],
  )
  const row = db
    .query<ChatTurnStepRecord, number>('SELECT * FROM chat_turn_steps WHERE id = ?')
    .get(result.lastInsertRowid as number)
  if (!row) throw new Error('Inserted chat turn step was not found')
  return row
}

export function listChatTurnSteps(sessionId: string): ChatTurnStepRecord[] {
  return db
    .query<ChatTurnStepRecord, string>(
      'SELECT * FROM chat_turn_steps WHERE session_id = ? ORDER BY created_at, id, seq',
    )
    .all(sessionId)
}

const EDIT_TOOLS = ['edit', 'write', 'multiedit', 'notebookedit', 'apply_patch', 'file_change']

function insideProject(target: string | null, roots: readonly string[]): boolean {
  // Codex junta varias rutas en un solo destino.
  return (target?.split(', ') ?? []).some((path) =>
    roots.some((root) => {
      const inner = relative(root, resolve(root, path))
      return inner !== '..' && !inner.startsWith(`..${sep}`) && !isAbsolute(inner)
    }),
  )
}

function rootsOf(root: string): string[] {
  try {
    return [root, realpathSync(root)]
  } catch {
    return [root]
  }
}

/**
 * Título de otro chat del proyecto cuya respuesta en curso ya editó archivos, si esta también lo hizo.
 * Solo cuentan las herramientas de edición: lo que cambia un comando de terminal no se ve aquí.
 */
export function otherChatEditing(turnId: string, root: string): string | null {
  const edits = db
    .query<{ turn_id: string; title: string; target: string | null }, string[]>(
      `SELECT s.turn_id, c.title, s.target FROM chat_turn_steps s
       JOIN chat_turns t ON t.id = s.turn_id AND t.session_id = s.session_id
       JOIN chat_sessions c ON c.id = t.session_id
       WHERE t.project_id = (SELECT project_id FROM chat_turns WHERE id = ?)
         AND t.status = 'pending' AND t.owner_expires_at >= ?
         AND s.type = 'tool_use' AND s.ok IS NOT 0
         AND lower(s.tool) IN (${EDIT_TOOLS.map(() => '?').join(', ')})
       ORDER BY s.id DESC`,
    )
    .all(turnId, new Date().toISOString(), ...EDIT_TOOLS)
  const roots = rootsOf(root)
  const inside = edits.filter((edit) => insideProject(edit.target, roots))
  if (!inside.some((edit) => edit.turn_id === turnId)) return null
  return inside.find((edit) => edit.turn_id !== turnId)?.title ?? null
}
