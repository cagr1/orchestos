import { describe, expect, it } from 'bun:test'
import {
  appendFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { git } from '../run/sandbox.ts'
import { listDirtyFiles, resolveSandboxMode } from '../run/sandbox-policy.ts'

// Mes 22/E.9 — sandbox-policy.ts nunca tuvo test file (gap pre-existente,
// notado en PLAN.md E.6). Segundo bug real encontrado ahí en el mismo día
// (E.1: excluir runs-summary.json del REPORTE de "sucio"; E.9: eso no
// bastaba, dejaba el archivo genuinamente sucio en disco, lo que rompía un
// `git merge` más tarde). Test con un repo git REAL, no mocks — la garantía
// que importa es sobre el estado real del working dir después de la llamada.
function initRepo(derivedFiles: string[] | null = ['runs-summary.json']): string {
  const dir = mkdtempSync(join(tmpdir(), 'orchestos-sandboxpolicy-'))
  git(['init', '-b', 'master'], dir)
  git(['config', 'user.email', 'test@test.com'], dir)
  git(['config', 'user.name', 'test'], dir)
  writeFileSync(
    join(dir, 'orchestos.config.yaml'),
    JSON.stringify(derivedFiles ? { sandbox: { derivedFiles } } : {}),
  )
  writeFileSync(
    join(dir, 'runs-summary.json'),
    JSON.stringify({ exported_at: '2026-01-01T00:00:00Z', total_runs: 0 }),
  )
  writeFileSync(join(dir, 'tasks.yaml'), 'version: 1\n')
  git(['add', '-A'], dir)
  git(['commit', '-m', 'initial'], dir)
  return dir
}

describe('resolveSandboxMode — runs-summary.json (E.1/E.9)', () => {
  it('falls back to cwd with a warning when the project is not a git repository', () => {
    const dir = mkdtempSync(join(tmpdir(), 'orchestos-no-git-'))
    try {
      const result = resolveSandboxMode(dir)
      expect(result.mode).toBe('cwd')
      expect(result.branch).toBeNull()
      expect(result.warnings[0]).toContain('Not a git repository')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('honors preferred cwd without inspecting or rejecting dirty files', () => {
    const dir = initRepo()
    try {
      appendFileSync(join(dir, 'tasks.yaml'), 'dirty: true\n')
      const result = resolveSandboxMode(dir, 'cwd')
      expect(result.mode).toBe('cwd')
      expect(result.branch).toBeNull()
      expect(result.warnings[0]).toContain('--sandbox=cwd')
      expect(git(['status', '--porcelain'], dir).stdout).toContain('tasks.yaml')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('falls back to cwd with a warning from a detached HEAD', () => {
    const dir = initRepo()
    try {
      expect(git(['checkout', '--detach', 'HEAD'], dir).exitCode).toBe(0)
      const result = resolveSandboxMode(dir)
      expect(result.mode).toBe('cwd')
      expect(result.branch).toBeNull()
      expect(result.warnings[0]).toContain('Detached HEAD')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('no lanza con solo runs-summary.json sucio, y lo deja genuinamente limpio (no solo ignorado en el reporte)', () => {
    const dir = initRepo()
    try {
      // Simula el drift real: el hook pre-commit regenera este archivo con
      // un timestamp nuevo en CADA commit, incluso los que no lo tocan.
      writeFileSync(
        join(dir, 'runs-summary.json'),
        JSON.stringify({ exported_at: '2026-07-16T20:00:00Z', total_runs: 3 }),
      )
      expect(git(['status', '--porcelain'], dir).stdout).toContain('runs-summary.json')

      const result = resolveSandboxMode(dir)
      expect(result.mode).toBe('worktree')

      // La garantía real de E.9: no solo "no lanzó" — el archivo debe haber
      // quedado sin diff, porque un `git merge` posterior (que no sabe nada
      // de nuestra regla de "ignóralo") lo rechazaría si sigue sucio.
      const statusAfter = git(['status', '--porcelain'], dir)
      expect(statusAfter.stdout).toBe('')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('descarta cada archivo derivado aunque otra entrada declarada no exista', () => {
    const dir = initRepo(['runs-summary.json', 'no-existe.json'])
    try {
      writeFileSync(join(dir, 'runs-summary.json'), '{"changed":true}\n')

      expect(() => resolveSandboxMode(dir)).not.toThrow()
      expect(git(['status', '--porcelain'], dir).stdout).toBe('')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('no descarta archivos bajo una entrada derivada que sea un directorio', () => {
    for (const derivedFiles of [['src'], ['.']]) {
      const dir = initRepo(derivedFiles)
      try {
        mkdirSync(join(dir, 'src'))
        writeFileSync(join(dir, 'src', 'user.txt'), 'original\n')
        git(['add', 'src/user.txt'], dir)
        git(['commit', '-m', 'add user file'], dir)
        writeFileSync(join(dir, 'src', 'user.txt'), 'modified\n')

        expect(resolveSandboxMode(dir).warnings.join('\n')).toMatch(/src\/user\.txt/)
        expect(readFileSync(join(dir, 'src', 'user.txt'), 'utf8')).toBe('modified\n')
      } finally {
        rmSync(dir, { recursive: true, force: true })
      }
    }
  })

  it('preserves and reports runs-summary.json when the project does not declare it as derived', () => {
    const dir = initRepo(null)
    try {
      writeFileSync(join(dir, 'runs-summary.json'), '{"changed":true}\n')

      expect(resolveSandboxMode(dir).warnings.join('\n')).toMatch(/runs-summary\.json/)
      expect(git(['status', '--porcelain'], dir).stdout).toContain('runs-summary.json')
      expect(listDirtyFiles(dir)).toContain('runs-summary.json')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('ignores invalid traversal and absolute derived-file entries', () => {
    const dir = initRepo(['../runs-summary.json', join(tmpdir(), 'runs-summary.json')])
    try {
      writeFileSync(join(dir, 'runs-summary.json'), '{"changed":true}\n')

      expect(resolveSandboxMode(dir).warnings.join('\n')).toMatch(/runs-summary\.json/)
      expect(git(['status', '--porcelain'], dir).stdout).toContain('runs-summary.json')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('does not decode percent-encoded derived paths a second time', () => {
    const dir = initRepo(['%25252541.txt'])
    try {
      writeFileSync(join(dir, 'A.txt'), 'original\n')
      git(['add', 'A.txt'], dir)
      git(['commit', '-m', 'add A'], dir)
      writeFileSync(join(dir, 'A.txt'), 'modified\n')

      expect(resolveSandboxMode(dir).warnings.join('\n')).toMatch(/A\.txt/)
      expect(readFileSync(join(dir, 'A.txt'), 'utf8')).toBe('modified\n')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('matches untracked non-ASCII derived paths with core.quotePath enabled', () => {
    const dir = initRepo(['generado-ñ.json'])
    try {
      git(['config', 'core.quotePath', 'true'], dir)
      writeFileSync(join(dir, 'generado-ñ.json'), '{"generated":true}\n')

      expect(() => resolveSandboxMode(dir)).not.toThrow()
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('con OTRO archivo sucio además de runs-summary.json arranca y avisa cuántos quedan fuera', () => {
    const dir = initRepo()
    try {
      appendFileSync(join(dir, 'tasks.yaml'), '  - id: rogue\n')
      writeFileSync(
        join(dir, 'runs-summary.json'),
        JSON.stringify({ exported_at: '2026-07-16T20:00:00Z' }),
      )

      const result = resolveSandboxMode(dir)
      expect(result.mode).toBe('worktree')
      const warning = result.warnings.join('\n')
      expect(warning).toContain('1 uncommitted file included in the working tree snapshot')
      expect(warning).toContain('tasks.yaml')
      expect(warning).not.toContain('runs-summary.json')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('does not ignore similarly named files such as runs-summary.json.bak', () => {
    const dir = initRepo()
    try {
      writeFileSync(join(dir, 'runs-summary.json.bak'), 'stale backup')
      git(['add', 'runs-summary.json.bak'], dir)
      git(['commit', '-m', 'backup'], dir)
      appendFileSync(join(dir, 'runs-summary.json.bak'), '\nchanged')

      expect(resolveSandboxMode(dir).warnings.join('\n')).toContain('runs-summary.json.bak')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('limits the dirty-file diagnostic and reports that more files exist', () => {
    const dir = initRepo()
    try {
      for (let i = 0; i < 11; i++) {
        const path = join(dir, `dirty-${i}.txt`)
        writeFileSync(path, `before ${i}`)
        git(['add', path], dir)
      }
      git(['commit', '-m', 'many files'], dir)
      appendFileSync(join(dir, 'tasks.yaml'), 'dirty: true\n')
      for (let i = 0; i < 11; i++) appendFileSync(join(dir, `dirty-${i}.txt`), '\nchanged')

      expect(resolveSandboxMode(dir).warnings.join('\n')).toContain('12 uncommitted files')
      expect(resolveSandboxMode(dir).warnings.join('\n')).toContain('…')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('orchestos.config.yaml sin commitear cuenta como limpio', () => {
    const dir = initRepo()
    try {
      writeFileSync(join(dir, 'orchestos.config.yaml'), 'config_version: 1\n')
      expect(listDirtyFiles(dir)).toEqual([])
      expect(resolveSandboxMode(dir).warnings).toEqual([])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('working tree genuinamente limpio: no lanza y no toca nada', () => {
    const dir = initRepo()
    try {
      const result = resolveSandboxMode(dir)
      expect(result.mode).toBe('worktree')
      expect(git(['status', '--porcelain'], dir).stdout).toBe('')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

// ERP.4.13 — spawn con env explícito e identidad propia: no depende del git global del host.
function gitEnv(dir: string, args: string[]): void {
  const proc = Bun.spawnSync(
    ['git', '-c', 'user.name=OrchestOS test', '-c', 'user.email=test@invalid', ...args],
    { cwd: dir, env: { PATH: process.env.PATH ?? '', HOME: dir }, stdout: 'pipe', stderr: 'pipe' },
  )
  expect(proc.exitCode, proc.stderr.toString()).toBe(0)
}

describe('listDirtyFiles / DirtyTreeError (ERP.4.13)', () => {
  it('ignores OrchestOS state but keeps unrelated user changes visible', () => {
    const dir = initRepo()
    try {
      mkdirSync(join(dir, '.orchestos', 'worktrees', 'x'), { recursive: true })
      writeFileSync(join(dir, '.orchestos', 'worktrees', 'x', 'state.json'), '{}')
      expect(listDirtyFiles(dir)).toEqual([])

      mkdirSync(join(dir, 'src'), { recursive: true })
      writeFileSync(join(dir, 'src', 'a.ts'), 'original\n')
      git(['add', 'src/a.ts'], dir)
      git(['commit', '-m', 'add source file'], dir)
      writeFileSync(join(dir, 'src', 'a.ts'), 'changed\n')
      expect(listDirtyFiles(dir)).toEqual(['src/a.ts'])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('lista modificados, no seguidos y ambas rutas de un rename; exceptúa runs-summary.json', () => {
    const dir = initRepo()
    try {
      writeFileSync(join(dir, 'viejo.txt'), 'contenido estable para que git detecte el rename\n')
      writeFileSync(join(dir, 'mod.txt'), 'a\n')
      gitEnv(dir, ['add', '-A'])
      gitEnv(dir, ['commit', '-m', 'base'])
      appendFileSync(join(dir, 'mod.txt'), 'b\n')
      gitEnv(dir, ['mv', 'viejo.txt', 'nuevo.txt'])
      writeFileSync(join(dir, 'sin-seguir.txt'), 'x')
      appendFileSync(join(dir, 'runs-summary.json'), '\n')

      const files = listDirtyFiles(dir)
      expect(files.sort()).toEqual(['mod.txt', 'nuevo.txt', 'sin-seguir.txt', 'viejo.txt'])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('árbol limpio: lista vacía', () => {
    const dir = initRepo()
    try {
      expect(listDirtyFiles(dir)).toEqual([])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('resolveSandboxMode no lanza con el árbol sucio: avisa y devuelve worktree', () => {
    const dir = initRepo()
    try {
      for (let i = 0; i < 12; i++) writeFileSync(join(dir, `sucio-${i}.txt`), 'x')
      const result = resolveSandboxMode(dir)
      expect(result.mode).toBe('worktree')
      expect(result.warnings.join('\n')).toContain(
        '12 uncommitted files included in the working tree snapshot',
      )
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
