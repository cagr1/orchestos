import { afterEach, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Criterion } from '../tasks/schema.ts'
import { webVerifyChecksFor } from './checks.ts'
import {
  commandChecks,
  criterionLine,
  criterionProof,
  fileFailureResult,
  judgedCriteria,
  persistedCriteria,
  resolveCriteria,
  resolveFileCriteria,
  webCriteria,
} from './criteria.ts'

const roots: string[] = []
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})
function project() {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'criteria-')))
  roots.push(dir)
  return dir
}

const criteria: Criterion[] = [
  'legado',
  { kind: 'file', text: 'hay hero', path: 'src/hero.txt', contains: 'Hola' },
  { kind: 'command', text: 'tests', cmd: 'bun test', expect_exit: 0 },
  { kind: 'http', text: 'about responde', path: '/about', status: 200 },
  { kind: 'dom', text: 'formulario', selector: '#contacto form', width: 390 },
  { kind: 'visual', text: 'se ve bien' },
]

describe('VER.3.1 — resolución de criterios', () => {
  it('VER.5.1 — un selector dom multilínea conserva su resultado', () => {
    const criteria: Criterion[] = [{ kind: 'dom', text: 'Hay contenido', selector: 'div,\nspan' }]
    const web = criterionLine(1, true, 'dom', 'div,\nspan')
    const resolved = resolveCriteria(
      criteria,
      [],
      [
        {
          cmd: 'bun run verify-web',
          exitCode: 0,
          stdout: web,
          stderr: '',
          elapsedMs: 5,
          timedOut: false,
        },
      ],
    )
    expect(resolved).toHaveLength(1)
    expect(resolved[0]?.pass).toBe(true)
  })

  it('file: existe, contiene el texto literal o falla con motivo', () => {
    const dir = project()
    mkdirSync(join(dir, 'src'))
    writeFileSync(join(dir, 'src/hero.txt'), 'Hola mundo')
    const list: Criterion[] = [
      { kind: 'file', text: 'a', path: 'src/hero.txt' },
      { kind: 'file', text: 'b', path: 'src/hero.txt', contains: 'Hola' },
      { kind: 'file', text: 'c', path: 'src/hero.txt', contains: 'Adiós' },
      { kind: 'file', text: 'd', path: 'src/falta.txt' },
      { kind: 'file', text: 'e', path: 'src', contains: 'x' },
    ]
    expect(resolveFileCriteria(list, dir).map((r) => [r.index, r.pass, r.detail])).toEqual([
      [1, true, 'file exists'],
      [2, true, 'contains "Hola"'],
      [3, false, 'text not found: "Adiós"'],
      [4, false, 'file not found'],
      [5, false, 'not a file'],
    ])
  })

  it('file: una ruta que sale del proyecto por un enlace falla sin leerla', () => {
    const dir = project()
    const outside = project()
    writeFileSync(join(outside, 'secreto.txt'), 'x')
    symlinkSync(outside, join(dir, 'enlace'))
    const [result] = resolveFileCriteria(
      [{ kind: 'file', text: 'a', path: 'enlace/secreto.txt' }],
      dir,
    )
    expect(result?.pass).toBe(false)
  })

  it('los file fallidos dan un resultado sintético con una línea por criterio', () => {
    const dir = project()
    const resolved = resolveFileCriteria(criteria, dir)
    const failure = fileFailureResult(resolved)
    expect(failure?.exitCode).toBe(1)
    expect(failure?.stdout).toBe('CRITERION 2 FAIL file "src/hero.txt": file not found')
    expect(fileFailureResult([])).toBeNull()
  })

  it('command se suma a los checks (sin confianza) y http/dom van a verify-web', () => {
    expect(commandChecks(criteria)).toEqual([{ cmd: 'bun test', expect_exit: 0 }])
    expect(webCriteria(criteria).map((c) => c.index)).toEqual([4, 5])
  })

  it('el juez solo recibe visual, judgment y strings legados', () => {
    expect(judgedCriteria(criteria)).toEqual(['legado', { kind: 'visual', text: 'se ve bien' }])
    expect(judgedCriteria(undefined)).toEqual([])
  })

  it('resolveCriteria mapea command por su check y http/dom por las líneas CRITERION', () => {
    const result = (cmd: string, exitCode: number, stdout = '') => ({
      cmd,
      exitCode,
      stdout,
      stderr: '',
      elapsedMs: 5,
      timedOut: false,
    })
    const web = [
      'verify-web: PASS',
      criterionLine(4, true, 'http', '/about'),
      criterionLine(5, false, 'dom', '#contacto form', 'not visible at 390px'),
      criterionLine(7, false, 'http', '/faq.html', 'status 404, expected 200'),
    ].join('\n')
    const resolved = resolveCriteria(
      [...criteria, { kind: 'http', text: 'FAQ responde' }],
      [],
      [result('bun test', 1), result('bun run verify-web', 1, web)],
    )
    expect(resolved[3]?.target).toBe('/faq.html')
    expect(persistedCriteria(resolved)).toEqual([
      {
        text: 'tests',
        kind: 'command',
        pass: false,
        evidence: { source: 'check', detail: 'exit 1, expected 0' },
      },
      {
        text: 'about responde',
        kind: 'http',
        pass: true,
        evidence: { source: 'browser', detail: 'ok' },
      },
      {
        text: 'formulario',
        kind: 'dom',
        pass: false,
        evidence: { source: 'browser', detail: 'not visible at 390px' },
      },
      {
        text: 'FAQ responde',
        kind: 'http',
        pass: false,
        evidence: { source: 'browser', detail: 'status 404, expected 200' },
      },
    ])
  })

  it('un command fallido muestra la última línea de stderr: "exit 1" solo no dice por qué', () => {
    const [cutout] = resolveCriteria(
      [{ kind: 'command', text: 'recorte', cmd: 'cmp a.png /fuera/b.png' }],
      [],
      [
        {
          cmd: 'cmp a.png /fuera/b.png',
          exitCode: 1,
          stdout: '',
          stderr: '\npath outside project: /fuera/b.png\n',
          elapsedMs: 1,
          timedOut: false,
        },
      ],
    )
    expect(cutout?.detail).toBe('exit 1, expected 0 — path outside project: /fuera/b.png')
  })

  it('criterionProof resume la prueba de los ejecutables y calla en los juzgados', () => {
    expect(criterionProof(criteria[1]!)).toBe('checked: src/hero.txt exists and contains "Hola"')
    expect(criterionProof(criteria[2]!)).toBe('checked: bun test exits 0')
    expect(criterionProof(criteria[3]!)).toBe('checked on the served page: /about answers 200')
    expect(criterionProof(criteria[4]!)).toBe(
      'checked on the served page: #contacto form visible at 390px',
    )
    expect(criterionProof(criteria[0]!)).toBeNull()
    expect(criterionProof(criteria[5]!)).toBeNull()
  })

  it('webVerifyChecksFor pasa los criterios a la sonda, también sin sitio web', () => {
    const dir = project()
    expect(webVerifyChecksFor(dir, '/tmp/out', false)).toEqual([])
    const [check] = webVerifyChecksFor(dir, '/tmp/out', false, webCriteria(criteria))
    const match = /--criteria "?'?b64:([A-Za-z0-9+/=]+)/.exec(check!.cmd)
    expect(JSON.parse(Buffer.from(match![1]!, 'base64').toString())).toEqual(webCriteria(criteria))
    expect(check?.trusted).toBe(true)
  })
})
