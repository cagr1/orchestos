import { afterAll, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ANALYZE_SYSTEM, buildAnalyzePrompt } from '../analyze/patterns.ts'
import { contextDelta, gitDelta } from '../chat/context-delta.ts'
import { cutPrompt } from '../chat/cut-prompt.ts'
import { describeDevStart } from '../dashboard/dev-processes.ts'
import { buildDraftMessages, buildDraftSystemPrompt } from '../dashboard/handlers/project.ts'
import {
  CURATOR_SYSTEM,
  curatorRetryMessage,
  IMPORT_SYSTEM,
  importFixMessage,
} from '../dashboard/prompts/curator.ts'
import { generateAgentsMd } from '../generators/agents-md.ts'
import { RUN_IN_TERMINAL_RESPONSE } from '../mcp/run-in-terminal.ts'
import { scaffoldSkillYaml } from '../skills/scaffold.ts'
import { compileClaude } from '../skills/targets/claude.ts'
import { compileCursor } from '../skills/targets/cursor.ts'
import { compileOpenAI } from '../skills/targets/openai.ts'
import { buildSpecUserContent, buildSystemPrompt, specContextParts } from '../spec/draft.ts'

const tempDirs: string[] = []
afterAll(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true })
})
function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

const skill = {
  id: 'demo-skill',
  version: '1.0.0',
  name: 'Demo skill',
  description: 'Use when demoing.',
  instructions: 'Do the thing.',
  targets: ['claude', 'cursor', 'openai'],
  iron_law: 'Never skip the test.',
  when_to_use: ['demo a', 'demo b'],
  inputs_required: ['a file'],
  anti_patterns: ['cheat'],
  common_rationalizations: [{ excuse: 'no time', refutation: 'it costs more later' }],
  red_flags: ['feeling rushed'],
  verifiers: ['bun test'],
  examples: [{ title: 'Basic', input: 'in', output: 'out' }],
  language_targets: {
    TypeScript: { verifiers: ['bun run typecheck'], anti_patterns: ['use any'] },
  },
} as never

test('cut prompt matches the original', () => {
  expect(cutPrompt({ hasNextMd: true })).toMatchInlineSnapshot(`
    "Wrap up this session under the project's own rules (AGENTS.md, CLAUDE.md and plan).

    Do not create tasks in this turn. Perform the wrap-up yourself: edit the existing NEXT.md, commit and push as allowed below.

    1. Item in progress: close it if its checks pass under those rules. Otherwise leave it open and say exactly where it stopped and what is missing.

    2. Handoff: rewrite NEXT.md as one present, not a log, under these headings (the next session reads them): ## Status (what closed, with SHAs), ## Next (what comes next, in order), ## Pending decisions (from the user). Traps that repeat become checks, not lines here. Drop lines no longer true.

    3. Commit by explicit paths (never the whole index); push if the project's rules allow it, in the foreground.

    4. Do not release locks or close the session: OrchestOS checks the result."
  `)
  expect(cutPrompt({ hasNextMd: false })).toMatchInlineSnapshot(`
    "Wrap up this session under the project's own rules (AGENTS.md, CLAUDE.md and plan).

    Do not create tasks in this turn. Perform the wrap-up yourself: edit the existing NEXT.md, commit and push as allowed below.

    1. Item in progress: close it if its checks pass under those rules. Otherwise leave it open and say exactly where it stopped and what is missing.

    2. Handoff: do not create NEXT.md; write the handoff as your final reply under a ## Handoff heading: what closed (with SHAs), what comes next and in what order, new traps, decisions pending; drop lines no longer true.

    3. Commit by explicit paths (never the whole index); push if the project's rules allow it, in the foreground.

    4. Do not release locks or close the session: OrchestOS checks the result."
  `)
})

test('context delta matches the original', () => {
  const prev = {
    system: 'Intro\n\n## Alpha\none\n\n## Beta\ntwo',
    head: 'a',
    at: '2026-01-01T00:00:00.000Z',
  }
  const next = {
    system: 'Intro\n\n## Alpha\nONE\n\n## Gamma\nthree',
    head: 'b',
    at: '2026-01-01T02:00:00.000Z',
    commits: ['abc1 first', 'abc2 second'],
    worktreeChanges: ['M src/a.ts'],
  }
  expect(contextDelta(prev, next)).toMatchInlineSnapshot(`
    "Last turn: 2 h ago
    Git since last turn:
      abc1 first
      abc2 second
    Uncommitted changes since last turn:
      M src/a.ts

    Changed sections (everything else is unchanged):

    ## Alpha
    ONE

    ## Gamma
    three

    removed: Beta"
  `)
  expect(contextDelta(prev, { ...next, commits: [], worktreeChanges: [] })).toMatchInlineSnapshot(`
    "Last turn: 2 h ago

    Changed sections (everything else is unchanged):

    ## Alpha
    ONE

    ## Gamma
    three

    removed: Beta"
  `)
  expect(
    gitDelta({ commits: Array.from({ length: 12 }, (_, i) => `c${i}`), worktreeChanges: [] }),
  ).toMatchInlineSnapshot(`
    "Git since last turn:
      c0
      c1
      c2
      c3
      c4
      c5
      c6
      c7
      c8
      c9
      +2 more"
  `)
})

test('dev start descriptions match the original', async () => {
  const base = { command: 'bun run dev', code: null, buffer: Buffer.alloc(0), generation: 1 }
  const text = RUN_IN_TERMINAL_RESPONSE
  expect(
    await describeDevStart({ entry: { ...base, generation: 2 } as never, text, generation: 1 }),
  ).toMatchInlineSnapshot(`"Replaced by \`bun run dev\` in the same Dev terminal."`)
  expect(
    await describeDevStart({ entry: { ...base, url: 'http://localhost:5173/' } as never, text }),
  ).toMatchInlineSnapshot(
    `"Started in a Dev terminal, serving http://localhost:5173/ — call preview_navigate with that URL."`,
  )
  expect(
    await describeDevStart({
      entry: { ...base, code: 3, buffer: Buffer.from('\x1b[31mboom\x1b[0m\nfailed') } as never,
      text,
    }),
  ).toMatchInlineSnapshot(`
    "The command exited with code 3. Last output:
    boom
    failed"
  `)
  // 'Already running in a Dev terminal.' queda fijado con toBe en dev-processes.test.ts.
})

test('natural task draft prompts match the original', () => {
  const full = {
    projectCtx: '# Rules\nBe nice.',
    tasksSummary: '- a: do a',
    skillsSummary: '- s: skill',
    hasContext: true,
  }
  expect(buildDraftSystemPrompt(full)).toMatchInlineSnapshot(`
    "Eres un asistente que convierte instrucciones en lenguaje natural en definiciones de tareas para el orquestador OrchestOS.

    Dado lo que el usuario quiere hacer, devuelve ÚNICAMENTE un objeto JSON con exactamente estas claves:
    - "id": slug kebab-case de 3-5 palabras que describe la tarea (sin números al final, sin caracteres especiales)
    - "description": descripción clara de la tarea en 1-2 frases
    - "output": array de rutas de archivos que probablemente se crearán o modificarán (puede estar vacío si no es claro)
    - "skill_candidates": array de ids de skill de la lista de abajo que apliquen a esta tarea (puede estar vacío si ninguna aplica). Nunca inventes un id que no esté en la lista.
    - "task_class": uno de "plan", "implement", "fix", "review", "doc", según la INTENCIÓN del pedido, no por las palabras de la descripción: crear, añadir o cambiar código/archivos = "implement"; corregir un defecto existente = "fix"; solo revisar sin escribir = "review"; solo documentación = "doc"; solo planificar = "plan".

    Contexto del proyecto:
    # Rules
    Be nice.

    Tareas existentes (para evitar duplicados):
    - a: do a

    Skills instaladas disponibles:
    - s: skill


    Si hay turnos previos, la tarea a definir es la que el orquestador acaba de anunciar en su última respuesta: completa con los turnos previos lo que el mensaje actual no repite (archivos, alcance). No inventes archivos que nadie nombró.

    Responde SOLO con el JSON, sin texto adicional ni bloques de código."
  `)
  expect(
    buildDraftSystemPrompt({
      projectCtx: '',
      tasksSummary: '',
      skillsSummary: '',
      hasContext: false,
    }),
  ).toMatchInlineSnapshot(`
    "Eres un asistente que convierte instrucciones en lenguaje natural en definiciones de tareas para el orquestador OrchestOS.

    Dado lo que el usuario quiere hacer, devuelve ÚNICAMENTE un objeto JSON con exactamente estas claves:
    - "id": slug kebab-case de 3-5 palabras que describe la tarea (sin números al final, sin caracteres especiales)
    - "description": descripción clara de la tarea en 1-2 frases
    - "output": array de rutas de archivos que probablemente se crearán o modificarán (puede estar vacío si no es claro)
    - "skill_candidates": array de ids de skill de la lista de abajo que apliquen a esta tarea (puede estar vacío si ninguna aplica). Nunca inventes un id que no esté en la lista.
    - "task_class": uno de "plan", "implement", "fix", "review", "doc", según la INTENCIÓN del pedido, no por las palabras de la descripción: crear, añadir o cambiar código/archivos = "implement"; corregir un defecto existente = "fix"; solo revisar sin escribir = "review"; solo documentación = "doc"; solo planificar = "plan".






    Responde SOLO con el JSON, sin texto adicional ni bloques de código."
  `)
  expect(
    buildDraftMessages('add login', {
      assistantReply: 'Creating the login task.',
      history: [{ role: 'user', content: 'hi' }],
    } as never),
  ).toMatchInlineSnapshot(`
    [
      {
        "content": 
    "hi

    add login

    ---
    Respuesta del orquestador a este mensaje (la tarea que acaba de anunciar):
    Creating the login task."
    ,
        "role": "user",
      },
    ]
  `)
})

test('skill curator prompts match the original', () => {
  expect(CURATOR_SYSTEM).toMatchInlineSnapshot(`
    "You are a skill curator for OrchestOS, an AI agent orchestration system.

    Given a natural language description, extract a SkillDef JSON object with exactly these fields:

    REQUIRED:
    - id: kebab-case identifier (e.g. "code-review", "write-tests") — only lowercase letters, numbers, hyphens
    - version: always "1.0.0"
    - name: short human-readable name (max 60 chars)
    - description: the TRIGGER CONDITION for this skill — when should the harness activate it?
      Start with "Use when..." whenever possible. This is NOT a summary of what the skill does
      or how it works — that belongs in 'instructions'. Max 1024 chars.
    - instructions: detailed step-by-step instructions for the agent (max 32000 chars)
    - targets: array — use ["claude", "cursor", "openai"] unless the description restricts targets

    OPTIONAL (include only when relevant):
    - when_to_use: array of trigger phrases describing when this skill should activate
    - anti_patterns: array of things the agent must avoid
    - verifiers: array of shell commands or steps to verify the work is correct
    - inputs_required: array of inputs the agent needs before starting
    - examples: array of {title: string, input: string, output: string} objects
    - iron_law: the ONE non-negotiable rule for this skill (max 300 chars) — only include when the
      skill covers work with a real temptation to cut a corner (e.g. testing, security)
    - common_rationalizations: array of {excuse: string, refutation: string} — the excuse an agent
      would tell itself to skip the iron_law, paired with why that excuse is wrong. Never include an
      excuse without its refutation.
    - red_flags: array of warning signs that the agent is about to violate the iron_law

    Rules:
    - Respond ONLY with a valid JSON object — no markdown fences, no extra text, no explanations
    - If the description is in Spanish, write instructions and other text fields in Spanish
    - id must be kebab-case: lowercase letters, numbers, and hyphens only — no leading/trailing hyphens
    - description must not exceed 1024 chars
    - instructions must not exceed 32000 chars"
  `)
  expect(IMPORT_SYSTEM).toMatchInlineSnapshot(`
    "You are a skill importer for OrchestOS. You normalize YAML or JSON skill definitions into valid SkillDef JSON.

    Given raw YAML/JSON content and optionally a validation error, produce a valid SkillDef JSON object.

    REQUIRED fields:
    - id: kebab-case identifier — lowercase letters, numbers, hyphens, no leading/trailing hyphens
    - version: always "1.0.0"
    - name: short human-readable name (max 60 chars)
    - description: the TRIGGER CONDITION for this skill — when should the harness activate it?
      Start with "Use when..." whenever possible. This is NOT a summary of what the skill does
      or how it works — that belongs in 'instructions'. Max 1024 chars.
    - instructions: detailed step-by-step instructions for the agent (max 32000 chars)
    - targets: non-empty array of "claude", "cursor", "openai"

    OPTIONAL (include only if present in the original content):
    - when_to_use: array of trigger phrases
    - anti_patterns: array of things to avoid
    - verifiers: array of verification steps
    - inputs_required: array of required inputs
    - examples: array of {title, input, output}
    - allowed_tools: array of tool names
    - language_targets: object with per-language overrides
    - iron_law: the ONE non-negotiable rule for this skill (max 300 chars) — carry it over if present
      in the original content, never invent one that wasn't there
    - common_rationalizations: array of {excuse: string, refutation: string} — carry over if present,
      never include an excuse without its refutation
    - red_flags: array of warning signs that the iron_law is about to be violated — carry over if present

    Rules:
    - Respond ONLY with a valid JSON object — no markdown fences, no extra text, no explanations
    - Never discard content to fit a length limit — relocate it instead. If the original
      description is longer than 1024 chars, it usually mixes a trigger condition with an
      explanation of what the skill does or how. Keep only the trigger condition in
      'description' (<=1024 chars, "Use when..." style); move the "what it does"/"how" part into
      'instructions', and split any list-like trigger conditions into separate 'when_to_use'
      entries. Same principle for 'instructions' if it exceeds 32000 chars — compress prose,
      don't cut content off mid-thought.
    - Use English for text fields unless original content is in another language"
  `)
  expect(importFixMessage(0, 'id: x', 'bad id')).toMatchInlineSnapshot(`
    "Fix this invalid skill definition:

    id: x

    Validation error: bad id"
  `)
  expect(importFixMessage(1, 'id: x', 'bad id')).toMatchInlineSnapshot(`
    "Previous fix failed. Error: bad id

    Original content:
    id: x

    Please return a corrected JSON."
  `)
  expect(curatorRetryMessage(0, 'make a skill', 'bad')).toMatchInlineSnapshot(`"make a skill"`)
  expect(curatorRetryMessage(2, 'make a skill', 'bad')).toMatchInlineSnapshot(`
    "make a skill

    Previous attempt failed validation with this error: bad
    Please fix the issue and return a corrected JSON."
  `)
})

test('generated AGENTS.md matches the original', () => {
  const conventions = {
    prettier: true,
    eslint: true,
    editorconfig: true,
    tsconfig: { strict: true, target: 'ES2022' },
  }
  const manifest = { name: 'demo', runtime: 'Bun', framework: 'None', deps: ['Prisma'] }
  const languages = [
    { lang: 'TypeScript', pct: 90 },
    { lang: 'CSS', pct: 10 },
  ]
  expect(
    generateAgentsMd({ manifest, languages, conventions, commands: ['bun test'] } as never),
  ).toMatchInlineSnapshot(`
    "# AGENTS.md — demo

    ## Stack
    - Runtime: Bun
    - Framework: None
    - Languages: TypeScript (90%), CSS (10%)

    ## Conventions
    - Prettier configured — match existing formatting
    - ESLint configured — no new lint errors
    - EditorConfig present — respect indent and charset
    - TypeScript strict mode enabled
    - TS target: ES2022

    ## Useful commands
    - \`bun test\`

    ## Notes for AI agents
    - Edit only files explicitly requested.
    - Match existing code style — do not reformat unrelated code.
    - Do not introduce new dependencies without asking.
    - Do not run destructive commands (drop tables, delete files, git reset --hard) without explicit confirmation.
    - Schema changes require \`npx prisma migrate dev\` — do not edit the DB directly.
    "
  `)
  expect(
    generateAgentsMd({
      manifest: { ...manifest, deps: ['Drizzle'] },
      languages: [],
      conventions: {},
      commands: [],
    } as never),
  ).toMatchInlineSnapshot(`
    "# AGENTS.md — demo

    ## Stack
    - Runtime: Bun
    - Framework: None
    - Languages: unknown

    ## Conventions
    - No convention files detected

    ## Useful commands
    - No scripts detected

    ## Notes for AI agents
    - Edit only files explicitly requested.
    - Match existing code style — do not reformat unrelated code.
    - Do not introduce new dependencies without asking.
    - Do not run destructive commands (drop tables, delete files, git reset --hard) without explicit confirmation.
    - Schema changes go through Drizzle migrations.
    "
  `)
  expect(
    generateAgentsMd({
      manifest: { ...manifest, deps: [] },
      languages,
      conventions: {},
      commands: [],
    } as never),
  ).toMatchInlineSnapshot(`
    "# AGENTS.md — demo

    ## Stack
    - Runtime: Bun
    - Framework: None
    - Languages: TypeScript (90%), CSS (10%)

    ## Conventions
    - No convention files detected

    ## Useful commands
    - No scripts detected

    ## Notes for AI agents
    - Edit only files explicitly requested.
    - Match existing code style — do not reformat unrelated code.
    - Do not introduce new dependencies without asking.
    - Do not run destructive commands (drop tables, delete files, git reset --hard) without explicit confirmation.
    "
  `)
})

test('run pattern analysis prompts match the original', () => {
  expect(ANALYZE_SYSTEM).toMatchInlineSnapshot(`
    "You are a continuous-learning assistant for an AI task runner.
    Analyze the run history provided and identify recurring patterns that lead to failures or inefficiencies.
    Separate the observed symptom from its cause. For each pattern, suggest a concrete fix.
    Set layer to "product" when the cause is OrchestOS checks, configuration, contract or prompt,
    and "agent" when it is the agent's work. State cause in one sentence citing the supplied run ids;
    never invent run ids.
    Output ONLY a JSON array of PatternSuggestion objects — no prose, no markdown fences:
    [{ "pattern": "short name", "frequency": <int>, "fix_hint": "one concrete action", "confidence": "high|medium|low", "layer": "agent|product", "cause": "cause with run ids" }]
    Return an empty array [] if fewer than 3 runs or no clear patterns exist."
  `)
  const groups = {
    total: 5,
    qaPass: 2,
    qaFail: 2,
    blocked: 1,
    parseError: 0,
    failReasons: ['missing test', 'type error'],
    runIds: ['r1', 'r2'],
    topModels: { 'm-a': 3, 'm-b': 2 },
    avgCostUsd: 0.1234567,
    avgElapsedMs: 12_500,
  }
  expect(buildAnalyzePrompt(groups as never)).toMatchInlineSnapshot(`
    "Run history summary (last 5 runs):
      run_ids: r1, r2
      pass: 2  fail: 2  blocked: 1  parse_error: 0
      avg_cost: $0.1235  avg_elapsed: 13s

    QA failure reasons (sample):
      - missing test
      - type error

    Top models used:
      m-a: 3 runs
      m-b: 2 runs

    Identify patterns and suggest fixes. Separate symptoms from causes in OrchestOS or agent work. Cite run ids in cause."
  `)
  expect(buildAnalyzePrompt({ ...groups, failReasons: [] } as never)).toMatchInlineSnapshot(`
    "Run history summary (last 5 runs):
      run_ids: r1, r2
      pass: 2  fail: 2  blocked: 1  parse_error: 0
      avg_cost: $0.1235  avg_elapsed: 13s

    QA failure reasons: (none)

    Top models used:
      m-a: 3 runs
      m-b: 2 runs

    Identify patterns and suggest fixes. Separate symptoms from causes in OrchestOS or agent work. Cite run ids in cause."
  `)
})

test('skill scaffold matches the original', () => {
  expect(scaffoldSkillYaml('TypeScript')).toMatchInlineSnapshot(`
    "id: typescript-development
    version: 1.0.0
    name: TypeScript Development
    description: General-purpose development skill for TypeScript projects. Customize verifiers, anti_patterns, and examples for your specific project.
    targets:
      - claude
      - cursor
      - openai
    when_to_use:
      - When implementing new features in TypeScript
      - When reviewing or refactoring TypeScript code
      - When debugging issues in a TypeScript project
    inputs_required:
      - Task description or feature specification
      - Relevant file paths to modify or create
    instructions: |
      Follow these practices for TypeScript development:

      1. Understand the task fully before writing any code.
      2. Write clean, idiomatic TypeScript — follow the conventions already present in the codebase.
      3. Verify your changes compile/parse before marking done.
      4. Run the test suite. If tests fail, fix them — do not delete or skip.
      5. Only modify files declared in output[]. Nothing else.
    verifiers:
      - bun test
      - npx tsc --noEmit
      - npx eslint .
    anti_patterns:
      - use any to bypass type checking
      - skip describe blocks
    examples:
      - title: Basic feature implementation
        input: "Add a TypeScript function that validates email format"
        output: "Implement the function, write a test, run the test suite (bun test), confirm green."
    language_targets:
      typescript:
        verifiers:
          - bun test
          - npx tsc --noEmit
          - npx eslint .
        anti_patterns:
          - use any to bypass type checking
          - skip describe blocks
      default:
        verifiers:
          - run your test suite
        anti_patterns:
          - skip tests to save time
          - ignore error handling
    "
  `)
  expect(scaffoldSkillYaml('Rust', 'my-skill')).toMatchInlineSnapshot(`
    "id: my-skill
    version: 1.0.0
    name: Rust Development
    description: General-purpose development skill for Rust projects. Customize verifiers, anti_patterns, and examples for your specific project.
    targets:
      - claude
      - cursor
      - openai
    when_to_use:
      - When implementing new features in Rust
      - When reviewing or refactoring Rust code
      - When debugging issues in a Rust project
    inputs_required:
      - Task description or feature specification
      - Relevant file paths to modify or create
    instructions: |
      Follow these practices for Rust development:

      1. Understand the task fully before writing any code.
      2. Write clean, idiomatic Rust — follow the conventions already present in the codebase.
      3. Verify your changes compile/parse before marking done.
      4. Run the test suite. If tests fail, fix them — do not delete or skip.
      5. Only modify files declared in output[]. Nothing else.
    verifiers:
      - cargo test
      - cargo build
      - cargo clippy
    anti_patterns:
      - unwrap() without justification
      - clone() to avoid lifetime issues
    examples:
      - title: Basic feature implementation
        input: "Add a Rust function that validates email format"
        output: "Implement the function, write a test, run the test suite (cargo test), confirm green."
    language_targets:
      rust:
        verifiers:
          - cargo test
          - cargo build
          - cargo clippy
        anti_patterns:
          - unwrap() without justification
          - clone() to avoid lifetime issues
      default:
        verifiers:
          - run your test suite
        anti_patterns:
          - skip tests to save time
          - ignore error handling
    "
  `)
})

test('skill targets match the original', () => {
  expect(compileClaude(skill, 'TypeScript')).toMatchInlineSnapshot(`
    "---
    name: Demo skill
    description: Use when demoing.
    version: 1.0.0
    ---

    ## Iron law

    Never skip the test.

    Do the thing.

    ## When to use

    - demo a

    - demo b

    ## Inputs required

    - a file

    ## Anti-patterns

    - cheat

    ## Common rationalizations

    - Excuse: no time → Refutation: it costs more later

    ## Red flags

    - feeling rushed

    ## Verifiers

    Run after applying: \`bun test\`

    ## Examples

    ### Basic

    **Input:** in

    **Output:** out

    ## Language-specific guidance

    ### Verifiers

    Run after applying: \`bun run typecheck\`

    ### Anti-patterns

    - use any
    "
  `)
  expect(compileCursor(skill, 'TypeScript')).toMatchInlineSnapshot(`
    "---
    description: Use when demoing.
    globs: ["**/*"]
    alwaysApply: false
    ---

    ## Iron law

    Never skip the test.

    Do the thing.

    ## When to use

    - demo a

    - demo b

    ## Inputs required

    - a file

    ## Anti-patterns

    - cheat

    ## Common rationalizations

    - Excuse: no time → Refutation: it costs more later

    ## Red flags

    - feeling rushed

    ## Verifiers

    Run after applying: \`bun test\`

    ## Examples

    ### Basic

    **Input:** in

    **Output:** out

    ## Language-specific guidance

    ### Verifiers

    Run after applying: \`bun run typecheck\`

    ### Anti-patterns

    - use any
    "
  `)
  expect(compileOpenAI(skill, 'TypeScript')).toMatchInlineSnapshot(`
    "{
      "type": "function",
      "function": {
        "name": "demo_skill",
        "description": "Use when demoing.\\n\\n## Iron law\\n\\nNever skip the test.\\n\\nDo the thing.\\n\\n## When to use\\n\\n- demo a\\n\\n- demo b\\n\\n## Inputs required\\n\\n- a file\\n\\n## Anti-patterns\\n\\n- cheat\\n\\n## Common rationalizations\\n\\n- Excuse: no time → Refutation: it costs more later\\n\\n## Red flags\\n\\n- feeling rushed\\n\\n## Verifiers\\n\\nRun after applying: \`bun test\`\\n\\n## Examples\\n\\n### Basic\\n\\n**Input:** in\\n\\n**Output:** out\\n\\n## Language-specific guidance\\n\\n### Verifiers\\n\\nRun after applying: \`bun run typecheck\`\\n\\n### Anti-patterns\\n\\n- use any",
        "parameters": {
          "type": "object",
          "properties": {},
          "required": []
        }
      }
    }"
  `)
  expect(
    compileClaude({ ...(skill as object), language_targets: undefined } as never),
  ).toMatchInlineSnapshot(`
    "---
    name: Demo skill
    description: Use when demoing.
    version: 1.0.0
    ---

    ## Iron law

    Never skip the test.

    Do the thing.

    ## When to use

    - demo a

    - demo b

    ## Inputs required

    - a file

    ## Anti-patterns

    - cheat

    ## Common rationalizations

    - Excuse: no time → Refutation: it costs more later

    ## Red flags

    - feeling rushed

    ## Verifiers

    Run after applying: \`bun test\`

    ## Examples

    ### Basic

    **Input:** in

    **Output:** out
    "
  `)
})

test('spec draft prompts match the original', () => {
  expect(buildSystemPrompt(false)).toMatchInlineSnapshot(`
    "Eres un arquitecto de software. Genera una spec técnica para la tarea dada.
    Los criterios de aceptación DEBEN estar en formato WHEN/THEN:
      - WHEN <condición observable> THEN <resultado esperado>
    Nunca uses criterios vagos como "funciona correctamente" o "la función retorna algo".
    Responde SOLO con el body markdown (sin frontmatter): secciones Contexto, Descripción, Criterios de aceptación, Notas.

    Además, al final incluye un bloque ---capabilities con el contrato de capacidades en YAML:

    ---capabilities
    added:
      - <funcionalidad nueva 1>
    modified:
      - <spec-id-de-funcionalidad-existente-que-cambia>
    removed: []

    Si no hay modificaciones o eliminaciones, deja los arrays vacíos."
  `)
  expect(buildSystemPrompt(true)).toMatchInlineSnapshot(`
    "Eres un arquitecto de software. Genera una spec técnica para la tarea dada.
    Los criterios de aceptación DEBEN estar en formato WHEN/THEN:
      - WHEN <condición observable> THEN <resultado esperado>
    Nunca uses criterios vagos como "funciona correctamente" o "la función retorna algo".
    Responde SOLO con el body markdown (sin frontmatter): secciones Contexto, Descripción, Design, Criterios de aceptación, Notas.

    Esta tarea fue marcada como COMPLEJA — antes de "Criterios de aceptación", incluí una sección
    ## Design con:
      - Decisiones técnicas clave y su justificación (por qué esta forma, no otra).
      - Alternativas consideradas y por qué se descartaron.
      - Riesgos o trade-offs conocidos.
    No repitas el contenido de "Descripción" acá — Design explica el CÓMO y el PORQUÉ, no el QUÉ.

    Además, al final incluye un bloque ---capabilities con el contrato de capacidades en YAML:

    ---capabilities
    added:
      - <funcionalidad nueva 1>
    modified:
      - <spec-id-de-funcionalidad-existente-que-cambia>
    removed: []

    Si no hay modificaciones o eliminaciones, deja los arrays vacíos."
  `)
  expect(
    buildSpecUserContent({
      contextParts: ['## CONTEXT.md\nctx'],
      taskId: 't-1',
      taskDescription: 'Do it',
      design: false,
    }),
  ).toMatchInlineSnapshot(`
    "## Project context
    ## CONTEXT.md
    ctx
    ## Task to spec
    ID: t-1
    Description: Do it

    Generate the spec body markdown for this task. Use the template structure:

    ## Contexto
    <explain the background>

    ## Descripción
    <explain what must be done>

    ## Criterios de aceptación
    - [ ] WHEN <trigger/condition> THEN <observable result>

    ## Notas
    <any relevant notes>

    After the body, add a ---capabilities block. Investigate the existing specs above
    to determine which existing specs (by their ID) are modified or removed.
    Use the *spec IDs* from "Existing specs" for modified/removed entries."
  `)
  expect(
    buildSpecUserContent({ contextParts: [], taskId: 't-2', taskDescription: 'Do', design: true }),
  ).toMatchInlineSnapshot(`
    "
    ## Task to spec
    ID: t-2
    Description: Do

    Generate the spec body markdown for this task. Use the template structure:

    ## Contexto
    <explain the background>

    ## Descripción
    <explain what must be done>

    ## Design
    <key decisions, alternatives considered, trade-offs — NOT a repeat of Descripción>

    ## Criterios de aceptación
    - [ ] WHEN <trigger/condition> THEN <observable result>

    ## Notas
    <any relevant notes>

    After the body, add a ---capabilities block. Investigate the existing specs above
    to determine which existing specs (by their ID) are modified or removed.
    Use the *spec IDs* from "Existing specs" for modified/removed entries."
  `)
  const root = tempDir('gen-prompt-')
  writeFileSync(join(root, 'AGENTS.md'), 'agents rules')
  mkdirSync(join(root, 'specs'), { recursive: true })
  expect(specContextParts(root)).toMatchInlineSnapshot(`
    [
      
    "## AGENTS.md
    agents rules"
    ,
    ]
  `)
  writeFileSync(join(root, 'CONTEXT.md'), 'context rules')
  expect(specContextParts(root)).toMatchInlineSnapshot(`
    [
      
    "## CONTEXT.md
    context rules"
    ,
    ]
  `)
})
