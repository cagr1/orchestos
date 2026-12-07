import { describe, expect, it } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const HOOK_PATH = resolve(import.meta.dir, '../../.claude/hooks/brain-no-code.js')

function runHook(
  input: unknown,
  root = mkdtempSync(join(tmpdir(), 'brain-guard-root-')),
  role?: string,
) {
  const result = spawnSync('node', [HOOK_PATH], {
    encoding: 'utf8',
    input: JSON.stringify(input),
    env: {
      ...Object.fromEntries(
        Object.entries(process.env).filter(([key]) => key !== 'ORCHESTOS_ROLE'),
      ),
      BRAIN_GUARD_ROOT: root,
      BRAIN_FIXES_ROOT: join(root, 'fixes'),
      ...(role ? { ORCHESTOS_ROLE: role } : {}),
    },
  })
  rmSync(root, { recursive: true, force: true })
  return result
}

function tool(tool_name: string, tool_input: Record<string, unknown>) {
  return { tool_name, tool_input }
}

function expectWarning(input: unknown, root?: string) {
  const result = runHook(input, root)
  expect(result.status).toBe(0)
  expect(result.stdout).toContain('"systemMessage":"Aviso:')
  expect(result.stdout).toContain('"additionalContext":"Aviso:')
  expect(result.stdout).not.toContain('permissionDecision')
}

describe('brain-no-code hook', () => {
  it('warns on Edit a src/', () => {
    const root = mkdtempSync(join(tmpdir(), 'brain-guard-root-'))
    expectWarning(tool('Edit', { file_path: join(root, 'src/a.ts') }), root)
  })

  it('allows a 20-line Edit fix', () => {
    const root = mkdtempSync(join(tmpdir(), 'brain-guard-root-'))
    const result = runHook(
      tool('Edit', {
        file_path: join(root, 'src/a.ts'),
        old_string: 'old',
        new_string: Array(20).fill('line').join('\n'),
      }),
      root,
    )
    expect(result.stdout.trim()).toBe('')
  })

  it('denies an Edit over 20 lines and explains the size limit', () => {
    const root = mkdtempSync(join(tmpdir(), 'brain-guard-root-'))
    const result = runHook(
      tool('Edit', {
        file_path: join(root, 'src/a.ts'),
        old_string: 'old',
        new_string: Array(21).fill('line').join('\n'),
      }),
      root,
    )
    expect(result.stdout).toContain('Aviso: el cerebro escribe código en')
    expect(result.stdout).toContain('(21 líneas)')
    expect(result.stdout).not.toContain('permissionDecision')
  })

  it('allows a one-line Edit to the guard itself', () => {
    const root = mkdtempSync(join(tmpdir(), 'brain-guard-root-'))
    const result = runHook(
      tool('Edit', {
        file_path: join(root, '.claude/hooks/h.js'),
        old_string: 'a',
        new_string: 'b',
      }),
      root,
    )
    expect(result.stdout.trim()).toBe('')
  })

  it('warns on Write to code', () => {
    const root = mkdtempSync(join(tmpdir(), 'brain-guard-root-'))
    expectWarning(tool('Write', { file_path: join(root, 'src/a.ts'), content: 'x' }), root)
  })

  it('allows a MultiEdit totaling 20 lines', () => {
    const root = mkdtempSync(join(tmpdir(), 'brain-guard-root-'))
    const result = runHook(
      tool('MultiEdit', {
        file_path: join(root, 'scripts/x.ts'),
        edits: [
          { old_string: 'x', new_string: Array(10).fill('x').join('\n') },
          { old_string: 'x', new_string: Array(10).fill('x').join('\n') },
        ],
      }),
      root,
    )
    expect(result.stdout.trim()).toBe('')
  })

  it('denies a MultiEdit totaling more than 20 lines', () => {
    const root = mkdtempSync(join(tmpdir(), 'brain-guard-root-'))
    const result = runHook(
      tool('MultiEdit', {
        file_path: join(root, 'scripts/x.ts'),
        edits: [
          { old_string: 'x', new_string: Array(11).fill('x').join('\n') },
          { old_string: 'x', new_string: Array(11).fill('x').join('\n') },
        ],
      }),
      root,
    )
    expect(result.stdout).toContain('Aviso: el cerebro escribe código en')
    expect(result.stdout).not.toContain('permissionDecision')
  })

  it('warns on a MultiEdit without edits', () => {
    const root = mkdtempSync(join(tmpdir(), 'brain-guard-root-'))
    expectWarning(tool('MultiEdit', { file_path: join(root, 'scripts/x.ts') }), root)
  })

  it('warns on Edit with replace_all when its size cannot be measured', () => {
    const root = mkdtempSync(join(tmpdir(), 'brain-guard-root-'))
    const result = runHook(
      tool('Edit', {
        file_path: join(root, 'src/a.ts'),
        old_string: 'a',
        new_string: 'b',
        replace_all: true,
      }),
      root,
    )
    expect(result.stdout).toContain('Aviso: el cerebro escribe código en')
    expect(result.stdout).not.toContain('permissionDecision')
  })

  it('warns on large Edit paths normalized into the guard directory', () => {
    const root = mkdtempSync(join(tmpdir(), 'brain-guard-root-'))
    expectWarning(
      tool('Edit', {
        file_path: `${root}/src/../.claude/hooks/x.js`,
        old_string: 'a',
        new_string: Array(21).fill('b').join('\n'),
      }),
      root,
    )
    expectWarning(
      tool('Edit', {
        file_path: `${root}/.orchestos/worktrees/t/src/../.claude/hooks/h.js`,
        old_string: 'a',
        new_string: Array(21).fill('b').join('\n'),
      }),
      root,
    )
  })

  it('allows Edit paths normalized into a code directory', () => {
    const root = mkdtempSync(join(tmpdir(), 'brain-guard-root-'))
    const result = runHook(
      tool('Edit', {
        file_path: `${root}/src/../src/a.ts`,
        old_string: 'a',
        new_string: 'b',
      }),
      root,
    )
    expect(result.stdout.trim()).toBe('')
  })

  it('names the delegate role without naming models', () => {
    const root = mkdtempSync(join(tmpdir(), 'brain-guard-root-'))
    const result = runHook(tool('Edit', { file_path: join(root, 'src/a.ts') }), root)
    expect(result.status).toBe(0)
    expect(result.stdout).toContain('Aviso:')
    expect(result.stdout).not.toContain('Luna')
    expect(result.stdout).not.toContain('Sonnet')
    expect(result.stdout).not.toContain('ORCHESTOS_ROLE=executor')
  })

  it('warns on Write a tests/', () => {
    const root = mkdtempSync(join(tmpdir(), 'brain-guard-root-'))
    expectWarning(tool('Write', { file_path: join(root, 'tests/x.test.ts') }), root)
  })

  it('warns on a large Edit a .claude/hooks/', () => {
    const root = mkdtempSync(join(tmpdir(), 'brain-guard-root-'))
    expectWarning(
      tool('Edit', {
        file_path: join(root, '.claude/hooks/h.js'),
        old_string: 'a',
        new_string: Array(21).fill('x').join('\n'),
      }),
      root,
    )
  })

  it('warns on a large Edit in a worktree code path', () => {
    const root = mkdtempSync(join(tmpdir(), 'brain-guard-root-'))
    expectWarning(
      tool('Edit', {
        file_path: join(root, '.orchestos/worktrees/t1/src/a.ts'),
        old_string: Array(21).fill('x').join('\n'),
        new_string: 'b',
      }),
      root,
    )
  })

  it('allow non-code and outside-root paths', () => {
    const root = mkdtempSync(join(tmpdir(), 'brain-guard-root-'))
    for (const input of [
      tool('Edit', { file_path: join(root, 'PLAN.md') }),
      tool('Write', { file_path: join(root, 'docs/specs/AT.9.md') }),
      tool('Edit', { file_path: '/tmp/outside.ts' }),
    ]) {
      expect(runHook(input, root).stdout.trim()).toBe('')
    }
  })

  it('warns on Bash redirects, tee, sed and perl', () => {
    for (const command of [
      'cat > src/a.ts <<EOF',
      'echo x >> scripts/b.ts',
      "sed -i '' 's/a/b/' src/a.ts",
      "perl -pi -e 's/a/b/' tests/c.ts",
      'echo x | tee src/a.ts',
    ]) {
      const result = runHook(tool('Bash', { command }))
      expect(result.stdout).toContain('Aviso:')
    }
  })

  it('warns on Bash code writes', () => {
    const result = runHook(
      tool('Bash', {
        command: "python3 - <<'EOF'\nopen('src/a.ts','w').write('x')\nEOF",
      }),
    )
    expect(result.stdout).toContain('Aviso:')
    expect(result.stdout).not.toContain('permissionDecision')
  })

  it('allow Bash commands that only read or redirect elsewhere', () => {
    for (const command of [
      'bun test src/db/plan-items.test.ts 2>&1 | tee /tmp/log',
      'git diff -- src/',
      'grep -rn foo src/',
      'sed -n 1,20p src/a.ts',
      'git checkout HEAD -- src/a.ts',
    ]) {
      expect(runHook(tool('Bash', { command })).stdout.trim()).toBe('')
    }
  })

  it('warns on inline interpreter scripts that write code paths', () => {
    const root = mkdtempSync(join(tmpdir(), 'brain-guard-root-'))
    for (const command of [
      "python3 - <<'EOF'\nopen('src/a.ts','w').write('x')\nEOF",
      `python3 -c "from pathlib import Path; Path('tests/a.ts').write_text('x')"`,
      `node -e "require('fs').writeFileSync('scripts/a.ts','x')"`,
      `bun -e "await Bun.write('.claude/hooks/x.js','x')"`,
      `python3 - <<'EOF'\nopen('${join(root, 'src/a.ts')}','w').write('x')\nEOF`,
    ]) {
      expectWarning(tool('Bash', { command }), root)
    }
  })

  it('allow inline scripts that only read or write outside code paths', () => {
    const root = mkdtempSync(join(tmpdir(), 'brain-guard-root-'))
    for (const command of [
      'bun run scripts/x.ts',
      'node scripts/x.mjs',
      `python3 -c "print(open('src/a.ts').read())"`,
      `python3 -c "open('/tmp/x','w').write('x')"`,
      `python3 -c "open('PLAN.md','w').write('x')"`,
      "python3 - <<'EOF'\nopen('PLAN.md','w').write('editó src/ con python')\nEOF",
      `python3 -c "open('/tmp/x','w').write('x') # mentions src/a.ts"`,
    ]) {
      expect(runHook(tool('Bash', { command }), root).stdout.trim()).toBe('')
    }
  })

  it('allows inline interpreter writes for the executor role', () => {
    const root = mkdtempSync(join(tmpdir(), 'brain-guard-root-'))
    const command = "python3 - <<'EOF'\nopen('src/a.ts','w').write('x')\nEOF"
    expect(runHook(tool('Bash', { command }), root, 'executor').stdout.trim()).toBe('')
  })

  it('allow executor edits to code', () => {
    const root = mkdtempSync(join(tmpdir(), 'brain-guard-root-'))
    expect(
      runHook(tool('Edit', { file_path: join(root, 'src/a.ts') }), root, 'executor').stdout.trim(),
    ).toBe('')
  })

  it('allow invalid stdin', () => {
    const result = spawnSync('node', [HOOK_PATH], { encoding: 'utf8', input: '{ invalid' })
    expect(result.status).toBe(0)
    expect(result.stdout.trim()).toBe('')
  })
})

describe('GOV.4 small fix budget', () => {
  function fixture(role = '') {
    const root = mkdtempSync(join(tmpdir(), 'brain-fixes-'))
    return {
      root,
      run(tool_name: string, tool_input: Record<string, unknown>, session_id = 'brain') {
        const result = spawnSync('node', [HOOK_PATH], {
          encoding: 'utf8',
          input: JSON.stringify({ tool_name, tool_input, session_id }),
          env: {
            ...process.env,
            ORCHESTOS_ROLE: role,
            BRAIN_GUARD_ROOT: root,
            BRAIN_FIXES_ROOT: join(root, 'fixes'),
          },
        })
        expect(result.status, result.stderr).toBe(0)
        return result.stdout
      },
    }
  }
  const edit = { file_path: 'src/a.ts', old_string: 'a', new_string: 'b' }

  const sizedEdit = (lines: number) => ({ ...edit, new_string: Array(lines).fill('x').join('\n') })

  it('counts small edits, warns after 40 accumulated lines and isolates sessions', () => {
    const { root, run } = fixture()
    try {
      for (let i = 0; i < 3; i += 1) expect(run('Edit', sizedEdit(5))).toBe('')
      expect(
        run('MultiEdit', { file_path: 'tests/a.ts', edits: [sizedEdit(10), sizedEdit(10)] }),
      ).toBe('')
      expect(run('Edit', sizedEdit(5))).toBe('')
      expect(run('Edit', edit)).toContain('Aviso: 41 líneas de código del cerebro en esta sesión.')
      expect(JSON.parse(readFileSync(join(root, 'fixes/brain.json'), 'utf8'))).toEqual({
        lines: 41,
      })
      expect(run('Edit', edit, 'another')).toBe('')
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('resets only on writing delegations; oversized and docs edits do not count', () => {
    const { root, run } = fixture()
    try {
      expect(run('Edit', sizedEdit(21))).toContain('Aviso:')
      expect(run('Edit', { ...edit, file_path: 'docs/a.md' })).toBe('')
      expect(run('Edit', sizedEdit(20))).toBe('')
      expect(run('Edit', sizedEdit(20))).toBe('')
      for (const role of ['qa', 'leer', 'analizar']) {
        expect(run('Bash', { command: `~/.agent-method/bin/delegate ${role} x.md` })).toBe('')
        expect(run('Edit', edit)).toContain('Aviso:')
      }
      for (const role of ['criterio', 'mecanico', 'criterio-alt']) {
        expect(run('Bash', { command: `~/.agent-method/bin/delegate ${role} x.md` })).toBe('')
        expect(run('Edit', sizedEdit(20))).toBe('')
        expect(run('Edit', sizedEdit(20))).toBe('')
        expect(run('Edit', edit)).toContain('Aviso:')
      }
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('starts legacy count-only states at zero lines', () => {
    const { root, run } = fixture()
    try {
      mkdirSync(join(root, 'fixes'))
      writeFileSync(join(root, 'fixes/brain.json'), JSON.stringify({ count: 2 }))
      expect(run('Edit', sizedEdit(5))).toBe('')
      expect(JSON.parse(readFileSync(join(root, 'fixes/brain.json'), 'utf8'))).toEqual({ lines: 5 })
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('never restricts executor edits', () => {
    const { root, run } = fixture('executor')
    try {
      for (let i = 0; i < 4; i += 1) expect(run('Edit', edit)).toBe('')
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})
