import { afterAll, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Task } from '../tasks/schema.ts'
import { buildAgenticSystem } from './executors/agentic.ts'
import { buildCodexPrompt } from './executors/codex.ts'
import { buildSystemPrompt } from './executors/external.ts'
import { correctionPrompt } from './executors/retry-prompt.ts'
import { buildCliTaskPrompt } from './executors/task-prompt.ts'
import { buildPrompt } from './prompt.ts'

const tempDirs: string[] = []
afterAll(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true })
})
function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

const ctx = {
  effectiveContext: '# Context\nProject rules.',
  skillInstructions: '## SKILL GUIDELINES: demo\nBe careful.',
  instinctBlock: '## Instincts\nPrefer small diffs.',
  task: { output: ['src/a.ts', 'src/b.ts'], checks: [] },
  prompt: { userContent: 'Task: do the thing\n' },
} as never

test('Claude CLI task prompt matches the original', () => {
  expect(buildSystemPrompt(ctx)).toMatchInlineSnapshot(`
    "# Context
    Project rules.

    ## SKILL GUIDELINES: demo
    Be careful.

    ## Instincts
    Prefer small diffs.

    ## SCOPE — Work until the task is finished and verified.

    Files expected to change: src/a.ts, src/b.ts. These are a guide, not a limit: edit any file the task needs and leave already correct files alone.

    Run the project's build and tests and fix what fails.

    Your work is preserved and a human reviews the diff, so you do not need to be conservative.

    Read-only git commands (status, diff, log, show) are allowed. Never run commit, reset, checkout, rebase, push or other git writes: OrchestOS handles them.

    Never modify .git/, .orchestos/ or orchestos.config.yaml. At the end, report what you changed, which checks you ran and their results, and what you could not verify."
  `)
})

test('Codex CLI task prompt matches the original', () => {
  expect(buildCodexPrompt(ctx)).toMatchInlineSnapshot(`
    "# Context
    Project rules.

    ## SKILL GUIDELINES: demo
    Be careful.

    ## Instincts
    Prefer small diffs.

    ## SCOPE — Work until the task is finished and verified.

    Files expected to change: src/a.ts, src/b.ts. These are a guide, not a limit: edit any file the task needs and leave already correct files alone.

    Run the project's build and tests and fix what fails.

    Your work is preserved and a human reviews the diff, so you do not need to be conservative.

    Read-only git commands (status, diff, log, show) are allowed. Never run commit, reset, checkout, rebase, push or other git writes: OrchestOS handles them.

    Never modify .git/, .orchestos/ or orchestos.config.yaml. At the end, report what you changed, which checks you ran and their results, and what you could not verify.

    Task: do the thing
    "
  `)
})

test('OpenCode task prompt matches the original', () => {
  expect(buildCliTaskPrompt(ctx)).toMatchInlineSnapshot(`
    "# Context
    Project rules.

    ## SKILL GUIDELINES: demo
    Be careful.

    ## Instincts
    Prefer small diffs.

    ## SCOPE — Work until the task is finished and verified.

    Files expected to change: src/a.ts, src/b.ts. These are a guide, not a limit: edit any file the task needs and leave already correct files alone.

    Run the project's build and tests and fix what fails.

    Your work is preserved and a human reviews the diff, so you do not need to be conservative.

    Read-only git commands (status, diff, log, show) are allowed. Never run commit, reset, checkout, rebase, push or other git writes: OrchestOS handles them.

    Never modify .git/, .orchestos/ or orchestos.config.yaml. At the end, report what you changed, which checks you ran and their results, and what you could not verify.

    Task: do the thing
    "
  `)
})

test('API agent system prompt matches the original', () => {
  expect(buildAgenticSystem(ctx, [])).toMatchInlineSnapshot(`
    "# Context
    Project rules.

    ## SKILL GUIDELINES: demo
    Be careful.

    ## Instincts
    Prefer small diffs.

    ## TOOLS
    You have tools to explore and edit this project: read_file, list_dir, run_check, write_file.
    Files expected to change: src/a.ts, src/b.ts. Edit any other file the task needs; never modify .git/, .orchestos/ or orchestos.config.yaml.
    No deterministic checks are declared for this task. Read back what you wrote with read_file before you stop — that is your only available evidence.
    Stop calling tools only when every declared output file is written AND you hold evidence it is correct: a check you ran, or file content you read back. Then reply with a short summary of what you did and what evidence you have."
  `)
  expect(
    buildAgenticSystem(ctx, [{ cmd: 'bun test' }, { cmd: 'bun run lint' }]),
  ).toMatchInlineSnapshot(`
    "# Context
    Project rules.

    ## SKILL GUIDELINES: demo
    Be careful.

    ## Instincts
    Prefer small diffs.

    ## TOOLS
    You have tools to explore and edit this project: read_file, list_dir, run_check, write_file.
    Files expected to change: src/a.ts, src/b.ts. Edit any other file the task needs; never modify .git/, .orchestos/ or orchestos.config.yaml.
    Declared checks for this task: bun test, bun run lint. Run them with run_check before you stop — do not judge your work correct by inspection alone.
    Stop calling tools only when every declared output file is written AND you hold evidence it is correct: a check you ran, or file content you read back. Then reply with a short summary of what you did and what evidence you have."
  `)
})

test('retry prompts match the original', () => {
  const root = tempDir('prompt-eq-')
  mkdirSync(join(root, 'src'))
  writeFileSync(join(root, 'src', 'in.ts'), 'export const x = 1\n')
  const task = {
    description: 'Fix   the bug',
    output: ['src/a.ts', 'src/b.ts'],
    input: ['src/in.ts', 'src/missing.ts', '../escape.ts'],
    acceptance_criteria: ['It  works', '  ', 'Tests pass'],
    retry_count: 1,
    retry_reason: 'Check failed:\nbun test exit 1',
  } as unknown as Task
  const built = buildPrompt(task, '# Ctx', root, '## SKILL', '## Instinct', task.retry_reason)
  expect(built.system).toMatchInlineSnapshot(`
    "# Ctx
    ## SKILL
    ## Instinct

    ## OUTPUT CONTRACT
    You may ONLY write to these files: src/a.ts, src/b.ts
    Output each file using EXACTLY this format — nothing else before the first delimiter or after the last:
    <<<FILE:src/a.ts>>>
    (full file content)
    <<<ENDFILE>>>
    <<<FILE:src/b.ts>>>
    (full file content)
    <<<ENDFILE>>>
    Replace the placeholder with the actual file content. No JSON, no markdown fences, no extra text."
  `)
  expect(built.userContent).toMatchInlineSnapshot(`
    "Task: Fix   the bug

    ## ACCEPTANCE CRITERIA
    The result is reviewed against each of these criteria; satisfy every one:
    1. It works
    2. Tests pass

    ### src/in.ts
    \`\`\`
    export const x = 1

    \`\`\`

    Warning: skipped unsafe input ../escape.ts

    ## PREVIOUS ATTEMPT FAILED
    The last attempt at this task failed for this reason:
    Check failed:
    bun test exit 1
    Fix the cause described above. Do not repeat the same mistake."
  `)
  const long = `${'head'.repeat(100)}\n${'x'.repeat(3000)}END`
  expect(buildPrompt(task, '', root, '', '', long).userContent).toMatchInlineSnapshot(`
    "Task: Fix   the bug

    ## ACCEPTANCE CRITERIA
    The result is reviewed against each of these criteria; satisfy every one:
    1. It works
    2. Tests pass

    ### src/in.ts
    \`\`\`
    export const x = 1

    \`\`\`

    Warning: skipped unsafe input ../escape.ts

    ## PREVIOUS ATTEMPT FAILED
    The last attempt at this task failed for this reason:
    headheadheadheadheadheadheadheadheadheadheadheadheadheadheadheadheadheadheadheadheadheadheadheadheadheadheadheadheadheadheadheadheadheadheadheadheadheadheadheadheadheadheadheadheadheadheadheadheadheadheadheadheadheadheadheadheadheadheadheadheadheadheadheadheadheadheadheadheadheadheadheadheadheadhead
    …
    xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxEND
    Fix the cause described above. Do not repeat the same mistake."
  `)
  expect(correctionPrompt(task)).toMatchInlineSnapshot(`
    "Check failed:
    bun test exit 1

    Corrige esto sobre tu trabajo actual; no rehagas lo que está bien. Al terminar, di qué cambiaste y qué checks corriste."
  `)
  expect(correctionPrompt({ ...task, retry_reason: undefined } as Task)).toMatchInlineSnapshot(`
    "El intento anterior falló.

    Corrige esto sobre tu trabajo actual; no rehagas lo que está bien. Al terminar, di qué cambiaste y qué checks corriste."
  `)
})
