// checkProvenance() runs `git` against process.cwd() and doesn't touch the shared sqlite
// singleton, so this file runs each scenario in a real temp git repo in a subprocess — an
// in-process chdir() would leak across every other test file sharing this bun test process.
import { expect, it } from 'bun:test'
import { closedLinesInPlan, closedPlanItemIds, closedSegment } from './plan-gate.ts'

async function runScenario(script: string): Promise<{ code: number; out: string; err: string }> {
  const child = Bun.spawn([process.execPath, '-e', script], {
    stdout: 'pipe',
    stderr: 'pipe',
  })
  const [code, out, err] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ])
  return { code, out, err }
}

// Builds one temp git repo per scenario and stages the closing commit described by the
// caller, then calls checkProvenance() and reports whether it threw.
function scenarioScript(setup: string): string {
  return `
    const { execFileSync } = await import('node:child_process')
    const { mkdtempSync, mkdirSync, writeFileSync, unlinkSync, rmSync } = await import('node:fs')
    const { tmpdir } = await import('node:os')
    const { join } = await import('node:path')
    const { checkProvenance } = await import('./scripts/plan-gate.ts')

    const root = mkdtempSync(join(tmpdir(), 'orchestos-plan-gate-'))
    try {
    const gitEnv = { ...process.env, GIT_AUTHOR_NAME: 'fixture', GIT_AUTHOR_EMAIL: 'fixture@example.invalid', GIT_COMMITTER_NAME: 'fixture', GIT_COMMITTER_EMAIL: 'fixture@example.invalid' }
    const git = (args) => execFileSync('git', args, { cwd: root, stdio: 'pipe', env: gitEnv })
    const write = (path, content) => { mkdirSync(join(root, path, '..'), { recursive: true }); writeFileSync(join(root, path), content, 'utf8') }

    const close = (body) => {
      write('PLAN.md', '## Sprint fixture\\n### Block fixture\\n')
      write('docs/done/bloque-F.md', '- [x] **F.1 — Item fixture.**' + body)
      git(['add', 'PLAN.md', 'docs/done/bloque-F.md'])
    }

    git(['init'])
    git(['-c', 'init.defaultBranch=master', 'checkout', '-b', 'master'])

    // Base commit: item F.1 open, its own spec still present.
    write('PLAN.md', '## Sprint fixture\\n### Block fixture\\n- [ ] **F.1 — Item fixture.**\\n  F.1 body.\\n')
    write('docs/specs/F.1.md', '# F.1 spec\\n')
    git(['add', '-A'])
    git(['commit', '-m', 'base'])

    ${setup}

    process.chdir(root)
    let threw = null
    try {
      checkProvenance()
    } catch (error) {
      threw = error instanceof Error ? error.message : String(error)
    }
    console.log(JSON.stringify({ threw }))
    } finally {
      process.chdir(tmpdir())
      rmSync(root, { recursive: true, force: true })
    }
  `
}

it('rejects split titles from the staged PLAN.md even without a closing transition', async () => {
  for (const checked of [' ', 'x']) {
    const text = `- [${checked}] **H.5.3 — 🔍 Primera corrida medida ${'larga '.repeat(20)}`
    const other = '- [ ] **H.5.4 — Otro título sin cierre'
    const plan = `## H\n${text}\n  real.**\n${other}\n`
    const { code, out, err } = await runScenario(
      scenarioScript(`
        write('PLAN.md', ${JSON.stringify(plan)})
        git(['add', 'PLAN.md'])
        // A healthy working copy must not hide the malformed staged blob.
        write('PLAN.md', '- [ ] **H.5.3 — Título sano.**')
      `),
    )
    expect(code, err).toBe(0)
    expect(JSON.parse(out).threw).toBe(
      'PLAN.md: ítem sin título parseable (el título debe abrir y cerrar ** en la misma línea):\n' +
        `  línea 2: ${text.slice(0, 100)}\n  línea 4: ${other}`,
    )
  }
})

it('reports closed checkboxes, including indented and untitled lines', () => {
  expect(closedLinesInPlan('- [ ] **F.1 — Open.**')).toEqual([])
  expect(
    closedLinesInPlan('- [x] **F.1 — Closed.**\n  - [x] **F.2 — Child.**\n- [x] no ID'),
  ).toEqual(['F.1', 'F.2', 'línea 3'])
})

it('detects a closure only when both sides of the move are staged', () => {
  const plan =
    'diff --git a/PLAN.md b/PLAN.md\n--- a/PLAN.md\n+++ b/PLAN.md\n@@ -1 +0,0 @@\n-- [ ] **F.1 — Item.**'
  const done =
    'diff --git a/docs/done/bloque-F.md b/docs/done/bloque-F.md\n--- /dev/null\n+++ b/docs/done/bloque-F.md\n@@ -0,0 +1 @@\n+- [x] **F.1 — Item.**'
  expect(closedPlanItemIds(plan)).toEqual([])
  expect(closedPlanItemIds(done)).toEqual([])
  expect(closedPlanItemIds(`${plan}\n${done}`)).toEqual(['F.1'])
})

it('requires provenance in the newly archived entry', async () => {
  const missing = await runScenario(
    scenarioScript(`
    close('\\n  Hecho: fixture.\\n')
    git(['rm', 'docs/specs/F.1.md'])
  `),
  )
  expect(JSON.parse(missing.out).threw).toMatch(/Ejecutado por:/)
  const present = await runScenario(
    scenarioScript(`
    close('\\n  Ejecutado por: fixture · Spec: docs/specs/F.1.md\\n')
    git(['rm', 'docs/specs/F.1.md'])
  `),
  )
  expect(JSON.parse(present.out).threw).toBeNull()
})

it('rejects evidence that is not staged as a blob', async () => {
  const { out } = await runScenario(
    scenarioScript(`
      close(' → [evidencia](docs/done/evidence-F.md#bloque-f-f-1)\\n')
      // docs/done/evidence-F.md written to disk but never staged.
      write('docs/done/evidence-F.md', '<a id="bloque-f-f-1"></a>\\nEjecutado por: gpt-5.6-terra · Spec: docs/specs/F.1.md\\n')
      git(['add', 'PLAN.md'])
      git(['rm', '--cached', 'docs/specs/F.1.md'])
      unlinkSync(join(root, 'docs/specs/F.1.md'))
    `),
  )
  expect(JSON.parse(out).threw).toMatch(/is not a regular blob/)
})

it('rejects a missing anchor in the evidence file', async () => {
  const { out } = await runScenario(
    scenarioScript(`
      close(' → [evidencia](docs/done/evidence-F.md#bloque-f-f-1)\\n')
      write('docs/done/evidence-F.md', 'Ejecutado por: gpt-5.6-terra · Spec: docs/specs/F.1.md\\n')
      git(['add', '-A'])
      git(['rm', '--cached', 'docs/specs/F.1.md'])
      unlinkSync(join(root, 'docs/specs/F.1.md'))
    `),
  )
  expect(JSON.parse(out).threw).toMatch(/anchor is absent/)
})

it('rejects a duplicated anchor in the evidence file', async () => {
  const { out } = await runScenario(
    scenarioScript(`
      close(' → [evidencia](docs/done/evidence-F.md#bloque-f-f-1)\\n')
      write('docs/done/evidence-F.md', '<a id="bloque-f-f-1"></a>\\nEjecutado por: gpt-5.6-terra · Spec: docs/specs/F.1.md\\n<a id="bloque-f-f-1"></a>\\nOther section\\n')
      git(['add', '-A'])
      git(['rm', '--cached', 'docs/specs/F.1.md'])
      unlinkSync(join(root, 'docs/specs/F.1.md'))
    `),
  )
  expect(JSON.parse(out).threw).toMatch(/anchor is duplicated/)
})

it('rejects an evidence link outside docs/done/', async () => {
  for (const href of [
    'docs/other/bloque-F.md#bloque-f-f-1',
    '/etc/passwd#bloque-f-f-1',
    'docs/done/../../etc/passwd#bloque-f-f-1',
    'https://evil.example/x#bloque-f-f-1',
  ]) {
    const { out } = await runScenario(
      scenarioScript(`
        close(' → [evidencia](${href})\\n')
        git(['add', '-A'])
        git(['rm', '--cached', 'docs/specs/F.1.md'])
        unlinkSync(join(root, 'docs/specs/F.1.md'))
      `),
    )
    expect(JSON.parse(out).threw, href).toMatch(/must stay under docs\/done\//)
  }
})

it('rejects evidence whose section belongs to a different item', async () => {
  const { out } = await runScenario(
    scenarioScript(`
      close(' → [evidencia](docs/done/evidence-F.md#bloque-f-f-1)\\n')
      write('docs/done/evidence-F.md', '<a id="bloque-f-f-1"></a>\\nEjecutado por: gpt-5.6-terra · Spec: docs/specs/OTHER.md\\n')
      git(['add', '-A'])
      git(['rm', '--cached', 'docs/specs/F.1.md'])
      unlinkSync(join(root, 'docs/specs/F.1.md'))
    `),
  )
  expect(JSON.parse(out).threw).toMatch(/must declare its executor and exact spec/)
})

it("rejects an evidence spec where a wildcard char stands in for the id's literal dot", async () => {
  const { out } = await runScenario(
    scenarioScript(`
      close(' → [evidencia](docs/done/evidence-F.md#bloque-f-f-1)\\n')
      write('docs/done/evidence-F.md', '<a id="bloque-f-f-1"></a>\\nEjecutado por: gpt-5.6-terra · Spec: docs/specs/Fx1.md\\n')
      git(['add', '-A'])
      git(['rm', '--cached', 'docs/specs/F.1.md'])
      unlinkSync(join(root, 'docs/specs/F.1.md'))
    `),
  )
  expect(JSON.parse(out).threw).toMatch(/must declare its executor and exact spec/)
})

it('rejects a symlinked evidence path', async () => {
  const { out } = await runScenario(
    scenarioScript(`
      close(' → [evidencia](docs/done/evidence-F.md#bloque-f-f-1)\\n')
      git(['add', 'PLAN.md'])
      git(['rm', '--cached', 'docs/specs/F.1.md'])
      unlinkSync(join(root, 'docs/specs/F.1.md'))
      const blobSha = execFileSync('git', ['hash-object', '-w', '--stdin'], { cwd: root, input: 'docs/elsewhere.md', encoding: 'utf8' }).trim()
      git(['update-index', '--add', '--cacheinfo', '120000,' + blobSha + ',docs/done/evidence-F.md'])
    `),
  )
  expect(JSON.parse(out).threw).toMatch(/is not a regular blob/)
})

it('rejects an Ejecutado por line that already existed at HEAD instead of being added by this commit', async () => {
  const { out } = await runScenario(
    scenarioScript(`
      // The evidence file already carried the full section before this close — nothing new
      // was added by the staged commit, so the declaration cannot be trusted as this cierre's.
      write('docs/done/evidence-F.md', '<a id="bloque-f-f-1"></a>\\nEjecutado por: gpt-5.6-terra · Spec: docs/specs/F.1.md\\n')
      git(['add', '-A'])
      git(['commit', '-m', 'pre-existing evidence'])
      close(' → [evidencia](docs/done/evidence-F.md#bloque-f-f-1)\\n')
      git(['add', 'PLAN.md'])
      git(['rm', '--cached', 'docs/specs/F.1.md'])
      unlinkSync(join(root, 'docs/specs/F.1.md'))
    `),
  )
  expect(JSON.parse(out).threw).toMatch(/must be added in this evidence section/)
})

it('accepts a shared spec that was closed and deleted by another item', async () => {
  const { out } = await runScenario(
    scenarioScript(`
      write('docs/specs/SHARED.md', '# shared spec\\n')
      git(['add', 'docs/specs/SHARED.md'])
      git(['commit', '-m', 'close shared spec'])
      git(['rm', 'docs/specs/SHARED.md'])
      git(['commit', '-m', 'delete shared spec'])
      close('\\n  Ejecutado por: luna · Spec: docs/specs/SHARED.md\\n')
      git(['add', 'PLAN.md'])
    `),
  )
  expect(JSON.parse(out).threw).toBeNull()
})

it('rejects a shared spec that never existed in git history', async () => {
  const { out } = await runScenario(
    scenarioScript(`
      close('\\n  Ejecutado por: luna · Spec: docs/specs/NEVER.md\\n')
      git(['add', 'PLAN.md'])
    `),
  )
  expect(JSON.parse(out).threw).toMatch(/must delete docs\/specs\/F\.1\.md/)
})

it('rejects a shared spec that still exists at HEAD', async () => {
  const { out } = await runScenario(
    scenarioScript(`
      write('docs/specs/SHARED.md', '# shared spec\\n')
      git(['add', 'docs/specs/SHARED.md'])
      git(['commit', '-m', 'keep shared spec'])
      close('\\n  Ejecutado por: luna · Spec: docs/specs/SHARED.md\\n')
      git(['add', 'PLAN.md'])
    `),
  )
  expect(JSON.parse(out).threw).toMatch(/must delete docs\/specs\/F\.1\.md/)
})

it('accepts its own spec when it was never committed and is absent from disk', async () => {
  const { out } = await runScenario(
    scenarioScript(`
      git(['rm', 'docs/specs/F.1.md'])
      git(['commit', '-m', 'remove fixture spec before close'])
      close('\\n  Ejecutado por: luna · Spec: docs/specs/F.1.md\\n')
      git(['add', 'PLAN.md'])
    `),
  )
  expect(JSON.parse(out).threw).toBeNull()
})

it('rejects its own spec when it was never committed but is still present on disk', async () => {
  const { out } = await runScenario(
    scenarioScript(`
      git(['rm', 'docs/specs/F.1.md'])
      git(['commit', '-m', 'remove fixture spec before close'])
      write('docs/specs/F.1.md', '# uncommitted spec\\n')
      close('\\n  Ejecutado por: luna · Spec: docs/specs/F.1.md\\n')
      git(['add', 'PLAN.md'])
    `),
  )
  expect(JSON.parse(out).threw).toMatch(/must be deleted from disk if it was never committed/)
})

it('finds open parents whose last children were pruned', async () => {
  const { parentsWithAllChildrenDone } = await import('./plan-gate.ts')
  const plan = '- [ ] **P.1 — Parent.**\n- [ ] **Q.1 — Parent.**\n- [ ] **Q.1a — Remaining.**\n'
  const head = `${plan}- [ ] **P.1a — Letter.**\n- [ ] **P.1.1 — Numeric.**\n- [ ] **Q.1.1 — Pruned.**\n`
  expect(parentsWithAllChildrenDone(plan, head)).toEqual([
    { parent: 'P.1', children: ['P.1a', 'P.1.1'] },
  ])
})

it('accepts text after Spec in an inline executor declaration', async () => {
  const { code, out, err } = await runScenario(
    scenarioScript(`
      git(['rm', 'docs/specs/F.1.md'])
      git(['commit', '-m', 'remove fixture spec before close'])
      close('\\n  Ejecutado por: luna · Spec: docs/specs/F.1.md (borrado) · revisión pendiente\\n')
      git(['add', 'PLAN.md'])
    `),
  )
  expect(code, err).toBe(0)
  expect(JSON.parse(out).threw).toBeNull()
})

it('recognizes an indented child closure', () => {
  const diff = [
    'diff --git a/PLAN.md b/PLAN.md',
    '--- a/PLAN.md',
    '+++ b/PLAN.md',
    '@@ -2 +1,0 @@',
    '-  - [ ] **F.1.1 — Child.**',
    'diff --git a/docs/done/bloque-F.md b/docs/done/bloque-F.md',
    '--- a/docs/done/bloque-F.md',
    '+++ b/docs/done/bloque-F.md',
    '@@ -0,0 +1 @@',
    '+  - [x] **F.1.1 — Child.**',
  ].join('\n')
  expect(closedPlanItemIds(diff)).toEqual(['F.1.1'])
})

it('a parent does not inherit the evidence of its nested child', () => {
  const archive =
    '- [x] **F.1 — Parent.**\n  Body.\n  - [x] **F.1.1 — Child.**\n    No visto en vivo: solo el hijo\n'
  expect(closedSegment(archive, 1, 'F.1', 'x.md').text).toBe('- [x] **F.1 — Parent.**\n  Body.\n')
  expect(closedSegment(archive, 3, 'F.1.1', 'x.md').text).toContain('solo el hijo')
})
