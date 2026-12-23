import { afterEach, expect, it, spyOn } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { closureGate, isProductPath, main } from './closure-gate.ts'

const roots: string[] = []
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

function git(root: string, args: string[]): void {
  execFileSync(
    'git',
    ['-c', 'user.name=fixture', '-c', 'user.email=fixture@example.invalid', ...args],
    { cwd: root, stdio: 'pipe' },
  )
}

function write(root: string, path: string, content: string): void {
  mkdirSync(dirname(join(root, path)), { recursive: true })
  writeFileSync(join(root, path), content)
}

/** Deja staged el cierre de F.1.1 (hijo sangrado) junto a `files`. */
function closing(body: string, files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'orchestos-closure-gate-'))
  roots.push(root)
  git(root, ['init'])
  write(root, 'PLAN.md', '- [ ] **F.1 — Parent.**\n  - [ ] **F.1.1 — Child.**\n')
  git(root, ['add', '-A'])
  git(root, ['commit', '-m', 'base'])
  write(root, 'PLAN.md', '- [ ] **F.1 — Parent.**\n')
  write(root, 'docs/done/bloque-F.md', `  - [x] **F.1.1 — Child.**\n${body}`)
  for (const [path, content] of Object.entries(files)) write(root, path, content)
  git(root, ['add', '-A'])
  return root
}

const code = { 'src/a.ts': 'export const a = 1\n' }
const receipt = (exitCode: number) => ({
  ...code,
  'docs/done/evidence/F-live.json': JSON.stringify({ producedBy: 'gate:evidence', exitCode }),
})
const cites = '    Visto: `docs/done/evidence/F-live.json`\n'

function quietly(run: () => number): { exit: number; stderr: string } {
  const spy = spyOn(console, 'error').mockImplementation(() => {})
  try {
    const exit = run()
    return { exit, stderr: spy.mock.calls.flat().join('\n') }
  } finally {
    spy.mockRestore()
  }
}

it('warns or blocks a product closure without evidence', () => {
  const root = closing('', code)
  const warned = quietly(() => main(root, 'warn'))
  expect(warned.exit).toBe(0)
  expect(warned.stderr).toContain('⚠ closure gate: F.1.1')
  expect(warned.stderr).toContain('--out docs/done/evidence/F.1.1-live.json')
  expect(warned.stderr).toContain('No visto en vivo:')
  expect(quietly(() => main(root, 'block')).exit).toBe(1)
})

it('accepts a staged receipt, also behind an evidence link', () => {
  expect(closureGate(closing(cites, receipt(0))).closures[0]?.status).toBe('visto')
  const root = closing('', receipt(0))
  write(
    root,
    'docs/done/bloque-F.md',
    `  - [x] **F.1.1 — Child.** → [evidencia](docs/done/bloque-F.md#f)\n\n<a id="f"></a>\n${cites}`,
  )
  git(root, ['add', '-A'])
  expect(main(root, 'block')).toBe(0)
})

it('blocks a failed or invalid receipt and says why', () => {
  const failed = closing(cites, receipt(1))
  expect(quietly(() => main(failed, 'block')).exit).toBe(1)
  expect(closureGate(failed).closures[0]?.detail).toContain('exitCode 1')
  const broken = closing(cites, { ...code, 'docs/done/evidence/F-live.json': '{' })
  expect(closureGate(broken).closures[0]?.detail).toContain('JSON inválido')
})

it('requires a reason to declare it was not seen live', () => {
  const empty = closing('    No visto en vivo:\n', code)
  expect(quietly(() => main(empty, 'block')).exit).toBe(1)
  const declared = closing('    - No visto en vivo: sin pantalla\n', code)
  expect(closureGate(declared).closures[0]?.status).toBe('declarado')
})

it('ends the item text at the next sibling', () => {
  const root = closing('  - [x] **F.9 — Sibling.**\n    No visto en vivo: otro\n', code)
  expect(closureGate(root).closures[0]?.status).toBe('sin evidencia')
})

it('does not apply to a docs-only closure or a commit without closures', () => {
  expect(closureGate(closing('', { 'src/README.md': 'x\n' })).closures).toEqual([])
  const root = closing('', code)
  git(root, ['commit', '-m', 'close'])
  write(root, 'src/a.ts', 'export const a = 2\n')
  git(root, ['add', '-A'])
  expect(quietly(() => main(root, 'block'))).toEqual({ exit: 0, stderr: '' })
})

it('counts only product paths', () => {
  expect(isProductPath('skills/a/run.ts')).toBe(true)
  for (const path of [
    'src/a.test.tsx',
    'src/__tests__/a.ts',
    'src/fixtures/a.json',
    'scripts/a.ts',
  ])
    expect(isProductPath(path)).toBe(false)
})

it('runs from plan-gate --closed-only and exits with its code', () => {
  const root = closing('', code)
  const result = Bun.spawnSync(['bun', join(import.meta.dir, 'plan-gate.ts'), '--closed-only'], {
    cwd: root,
    env: { ...process.env, ORCHESTOS_CLOSURE_GATE: 'block' },
    stdout: 'pipe',
    stderr: 'pipe',
    timeout: 20_000,
  })
  expect(result.stderr.toString()).toContain('✗ closure gate: F.1.1')
  expect(result.exitCode).toBe(1)
})
