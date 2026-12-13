import { Database } from 'bun:sqlite'
import { afterEach, expect, test } from 'bun:test'
import { resolve } from 'node:path'
import { batchFromNext } from '../src/chat/next-batch.ts'
import { readyItems, setDeps, upsertPlanItem } from '../src/db/plan-items.ts'
import { MAX_NEXT_ITEMS, nextOutput, renderNext } from './next.ts'

const databases: Database[] = []

function createDatabase(): Database {
  const database = new Database(':memory:')
  databases.push(database)
  database.run(`
    CREATE TABLE plan_items (
      id TEXT PRIMARY KEY, sprint TEXT NOT NULL, block TEXT,
      title TEXT NOT NULL, body TEXT NOT NULL DEFAULT '', status TEXT NOT NULL,
      commit_sha TEXT, closed_at TEXT, position INTEGER NOT NULL
    );
    CREATE TABLE plan_item_deps (
      item_id TEXT NOT NULL, depends_on TEXT NOT NULL,
      PRIMARY KEY (item_id, depends_on)
    );
  `)
  return database
}

function addItem(database: Database, id: string, status: 'open' | 'done', position: number): void {
  upsertPlanItem(
    {
      id,
      sprint: 'Bloque S',
      title: `Título ${id}`,
      status,
      commitSha: status === 'done' ? 'commit-fixture' : null,
      position,
    },
    database,
  )
}

afterEach(() => {
  for (const database of databases.splice(0)) database.close()
})

test('muestra solo ítems abiertos cuyas dependencias ya están cerradas', () => {
  const database = createDatabase()
  addItem(database, 'done', 'done', 0)
  addItem(database, 'ready', 'open', 1)
  addItem(database, 'blocked', 'open', 2)
  setDeps('ready', ['done'], database)
  setDeps('blocked', ['ready'], database)

  expect(renderNext(readyItems(database))).toBe(
    'Ítems listos para tomar (PLAN.md): 1\nready — Título ready',
  )
})

test('acota el contexto a doce ítems y declara los restantes', () => {
  const database = createDatabase()
  for (let index = 0; index < MAX_NEXT_ITEMS + 2; index += 1) {
    addItem(database, `S.${index + 1}`, 'open', index)
  }

  const lines = renderNext(readyItems(database)).split('\n')
  expect(lines).toHaveLength(MAX_NEXT_ITEMS + 2)
  expect(lines[0]).toBe(`Ítems listos para tomar (PLAN.md): ${MAX_NEXT_ITEMS + 2}`)
  expect(lines.at(-1)).toBe('… 2 más.')
  expect(lines.join('\n')).not.toContain('S.13 —')
})

test('explica cuando no hay trabajo listo', () => {
  expect(renderNext([])).toBe('No hay ítems abiertos con todas sus dependencias cerradas.')
})

const NEXT_FIXTURE = `# NEXT — Lote

Intro que no se inyecta.

## Rumbo
Rumbo del lote.

## Orden — todo en medium
1. **X.1** — primero.

Trampas: no se inyectan.

## Decisiones pendientes de Carlos
- X.2: GO pendiente.

## Entorno
- Dashboard 4242.
`

test('el arranque trae el lote de NEXT.md antes que la lista de PLAN.md', () => {
  const output = renderNext([], batchFromNext(NEXT_FIXTURE))
  expect(output).toContain('## Rumbo\nRumbo del lote.')
  expect(output).toContain('1. **X.1** — primero.')
  expect(output).toContain('- X.2: GO pendiente.')
  expect(output).not.toContain('Dashboard 4242')
  expect(output).not.toContain('Intro que no se inyecta')
  expect(output.indexOf('X.1')).toBeLessThan(output.indexOf('No hay ítems abiertos'))
})

test('un ## dentro de un bloque de código no corta la sección', () => {
  const batch = batchFromNext('## Orden — medio\n~~~sh\n## Ejemplo\necho demo\n~~~\n1. X')
  expect(batch).toContain('1. X')
})

test('bun run next del repo trae el lote del NEXT.md real', () => {
  const output = nextOutput([], resolve(import.meta.dir, '..'))
  expect(output).toMatch(/^## Rumbo/m)
  expect(output).toMatch(/^## Orden/m)
})
