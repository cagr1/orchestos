import { Database } from 'bun:sqlite'
import { afterEach, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { opencodeDbPath, readOpencodeTokens } from './opencode-tokens.ts'

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})
function db(rows: unknown[]): string {
  const dir = mkdtempSync(join(tmpdir(), 'opencode-tokens-'))
  dirs.push(dir)
  const path = join(dir, 'opencode.db')
  const database = new Database(path)
  database.run('CREATE TABLE session_message (id TEXT, data TEXT)')
  for (const [i, row] of rows.entries())
    database.run('INSERT INTO session_message VALUES (?, ?)', [
      String(i),
      typeof row === 'string' ? row : JSON.stringify(row),
    ])
  database.close()
  return path
}

test('suma entrada y salida desde el inicio de la ventana; ignora lo anterior y JSON inválido', () => {
  const path = db([
    { time: { created: 2_000 }, tokens: { input: 100, output: 20 } },
    { time: { created: 3_000 }, tokens: { input: 50, output: 5 } },
    { time: { created: 500 }, tokens: { input: 9_999, output: 9_999 } },
    { time: { created: 4_000 } },
    'not json',
  ])
  expect(readOpencodeTokens(1_000, path)).toBe(175)
})

test('sin base o con otro esquema devuelve null', () => {
  expect(readOpencodeTokens(0, '/no/existe/opencode.db')).toBeNull()
  const dir = mkdtempSync(join(tmpdir(), 'opencode-tokens-'))
  dirs.push(dir)
  const path = join(dir, 'opencode.db')
  new Database(path).close()
  expect(readOpencodeTokens(0, path)).toBeNull()
})

test('la ruta sigue XDG_DATA_HOME y, si falta, ~/.local/share', () => {
  expect(opencodeDbPath('/h', '/data')).toBe(join('/data', 'opencode', 'opencode.db'))
  expect(opencodeDbPath('/h', '')).toBe(join('/h', '.local', 'share', 'opencode', 'opencode.db'))
})
