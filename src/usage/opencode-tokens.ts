import { Database } from 'bun:sqlite'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

export const OPENCODE_USAGE_WINDOW_MS = 5 * 60 * 60_000

export function opencodeDbPath(home = homedir(), dataHome = process.env.XDG_DATA_HOME): string {
  return join(dataHome || join(home, '.local', 'share'), 'opencode', 'opencode.db')
}

/**
 * Tokens (entrada + salida) de OpenCode desde `sinceMs`, leídos de su SQLite en solo lectura.
 * Sus modelos gratis no tienen ventana de cuota: el uso es lo único que se puede mostrar.
 * `null` = sin base o con un esquema que no se reconoce.
 */
export function readOpencodeTokens(sinceMs: number, path = opencodeDbPath()): number | null {
  if (!existsSync(path)) return null
  try {
    const db = new Database(path, { readonly: true })
    try {
      const row = db
        .query(
          `SELECT COALESCE(SUM(json_extract(data, '$.tokens.input')), 0)
                + COALESCE(SUM(json_extract(data, '$.tokens.output')), 0) AS tokens
             FROM session_message
            WHERE json_valid(data) AND json_extract(data, '$.time.created') >= ?`,
        )
        .get(sinceMs) as { tokens: number } | null
      return row?.tokens ?? 0
    } finally {
      db.close()
    }
  } catch {
    return null
  }
}
