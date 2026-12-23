import { afterAll, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Criterion } from '../tasks/schema.ts'
import { proofKinds, unprovableCriterion } from './proof-kinds.ts'

const roots: string[] = []
function project(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'orchestos-proof-'))
  roots.push(root)
  for (const [name, content] of Object.entries(files)) writeFileSync(join(root, name), content)
  return root
}
afterAll(() => roots.forEach((root) => rmSync(root, { recursive: true, force: true })))

const dom: Criterion = { kind: 'dom', text: 'hay botón', selector: 'button' }
const http: Criterion = { kind: 'http', text: 'responde', path: '/' }
const file: Criterion = { kind: 'file', text: 'existe', path: 'a.txt' }

describe('proofKinds', () => {
  test('un proyecto móvil solo prueba file, command, visual y judgment', () => {
    const kinds = proofKinds(project({ 'pubspec.yaml': 'name: app' }))
    expect([...kinds].sort()).toEqual(['command', 'file', 'judgment', 'visual'])
  })

  test('vacío o desconocido: se acepta todo, la web puede nacer de la tarea', () => {
    const unknown: Array<Record<string, string>> = [
      {},
      { 'package.json': '{}' },
      { 'README.md': 'x' },
    ]
    for (const files of unknown) {
      const kinds = proofKinds(project(files))
      expect(kinds.has('dom')).toBe(true)
      expect(kinds.has('http')).toBe(true)
    }
  })

  test('señales claras de no-web', () => {
    const cases: Array<Record<string, string>> = [
      { 'app.json': '{"expo":{"platforms":["ios","android"]}}' },
      { 'tool.xcodeproj': '' },
      { 'package.json': '{"bin":{"x":"cli.js"}}' },
    ]
    for (const files of cases) expect(proofKinds(project(files)).has('dom')).toBe(false)
  })

  test('un CLI con dependencias web o index.html sigue siendo web', () => {
    expect(
      proofKinds(
        project({ 'package.json': '{"bin":{"x":"cli.js"},"dependencies":{"react":"1"}}' }),
      ).has('dom'),
    ).toBe(true)
    expect(
      proofKinds(project({ 'package.json': '{"bin":{"x":"c.js"}}', 'index.html': 'x' })).has('dom'),
    ).toBe(true)
  })

  test('un proyecto web suma http y dom', () => {
    const kinds = proofKinds(project({ 'index.html': '<h1>hola</h1>' }))
    expect(kinds.has('http')).toBe(true)
    expect(kinds.has('dom')).toBe(true)
  })
})

describe('unprovableCriterion', () => {
  test('dom en un proyecto móvil: error claro con el criterio', () => {
    const root = project({ 'pubspec.yaml': 'name: app' })
    expect(unprovableCriterion(root, [file, dom])).toBe(
      'This project is not a web app: use `command`, `file` or `judgment` for dom "button"',
    )
    expect(unprovableCriterion(root, [http])).toContain('http "/"')
  })

  test('dom en un proyecto web, y strings legados, pasan', () => {
    const root = project({ 'index.html': '<h1>hola</h1>' })
    expect(unprovableCriterion(root, [dom, http, 'texto libre'])).toBeNull()
    expect(unprovableCriterion(project({}), ['texto libre', file, dom])).toBeNull()
  })
})

test('un comando que solo funciona con shell se rechaza al crear la tarea', () => {
  const root = project({})
  const error = (cmd: string) => unprovableCriterion(root, [{ kind: 'command', text: 'ok', cmd }])
  for (const cmd of [
    `test "$(tr -d '\\n' < hello.txt)" = "HOLA"`,
    'cat a.txt | grep HOLA',
    'bun test && bun run lint',
    'bun run build > out.txt',
    'test -d "$HOME"',
    "! grep -q 'Bolón de queso' index.html",
  ])
    expect(error(cmd)).toContain('without a shell')
  expect(error('! grep -q old a.txt')).toContain('expect_exit: 1')
  for (const cmd of [
    'bun test',
    'test ! -f old.html',
    'grep -q "a && b" a.txt',
    `node -e "if (1 > 2) process.exit(1); process.exit(0)"`,
    `sh -c 'test "$(cat a.txt)" = HOLA'`,
  ])
    expect(error(cmd)).toBeNull()
})
