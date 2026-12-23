import { afterAll, beforeAll, expect, it, spyOn } from 'bun:test'
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DEFAULT_CONFIG } from '../config/schema.ts'
import { runMigrations } from '../db/migrate.ts'
import { getProject, purgeProject, upsertProject } from '../db/projects.ts'
import { getRun } from '../db/runs.ts'
import { db } from '../db/sqlite.ts'
import * as checkRunner from '../run/checks.ts'
import { singleShotEngine } from '../run/executors/single-shot.ts'
import { runTask } from '../run/harness.ts'
import { RunLogger } from '../run/logger.ts'
import * as qaRunner from '../run/qa.ts'
import { taskScenariosPath } from '../run/scenario-writer.ts'

const TASK_ID = 'ver-6-1-scenarios'
const TITLE = 'Zebra history opens'
const ROLE_TITLE = 'Okapi site shows its title'
const ROLE_SCENARIO = {
  title: ROLE_TITLE,
  quote: 'Build the site',
  steps: [{ action: 'expect', text: 'site' }],
}
const originalFetch = globalThis.fetch
const originalKey = process.env.OPENROUTER_API_KEY

beforeAll(() => runMigrations())
afterAll(() => {
  db.run('DELETE FROM runs WHERE task_id = ?', [TASK_ID])
  globalThis.fetch = originalFetch
  if (originalKey === undefined) delete process.env.OPENROUTER_API_KEY
  else process.env.OPENROUTER_API_KEY = originalKey
})

for (const webExit of [0, 1]) {
  it(`a failing scenario changes neither the result nor any model text (web exit ${webExit})`, async () => {
    process.env.OPENROUTER_API_KEY = ['test', 'ver61', 'key'].join('-')
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'ver61-')))
    upsertProject(dir, {} as Parameters<typeof upsertProject>[1], '')
    const projectId = String(getProject(dir)?.id)
    const scenario = {
      title: TITLE,
      quote: 'history is broken',
      steps: [{ action: 'expect', text: 'Zebra' }],
    }
    db.run(
      "INSERT INTO escapes (id, project_id, task_id, created_at, source, note, scenario_json) VALUES (?, ?, 'old', '2026-01-01', 'chat', 'n', ?)",
      [`escape-${webExit}`, projectId, JSON.stringify(scenario)],
    )
    const prompts: string[] = []
    const roleCalls: string[] = []
    globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
      const body = String(init?.body)
      if (body.includes('acceptance scenarios')) {
        roleCalls.push(body)
        return new Response(
          JSON.stringify({
            choices: [{ message: { content: JSON.stringify([ROLE_SCENARIO]) } }],
            usage: { prompt_tokens: 100, completion_tokens: 20 },
            model: 'mock/reviewer',
          }),
          { headers: { 'Content-Type': 'application/json' } },
        )
      }
      prompts.push(body)
      const content = JSON.stringify({
        verdict: 'pass',
        reason: 'ok',
        criteria: [
          { text: 'has a title', pass: true, evidence: { file: 'index.html', excerpt: 'Site' } },
        ],
      })
      return new Response(
        JSON.stringify({ choices: [{ message: { content } }], usage: {}, model: 'mock/reviewer' }),
        { headers: { 'Content-Type': 'application/json' } },
      )
    }) as unknown as typeof fetch
    const engine = spyOn(singleShotEngine, 'run').mockResolvedValue({
      files: [{ path: 'index.html', content: '<h1>Site</h1>' }],
      inputTokens: 1,
      outputTokens: 1,
      usd: 0,
      iterations: 1,
      costByIteration: [],
      log: [],
    })
    const checks = spyOn(checkRunner, 'runChecks').mockImplementation(async (items) =>
      items.map(({ cmd }) => {
        const web = cmd.includes('verify-web.ts')
        if (web) {
          expect(cmd).not.toContain('--scenarios')
          const out = /--out\s+'?([^'\s]+)/.exec(cmd)?.[1] ?? ''
          expect(JSON.parse(readFileSync(join(out, 'scenarios.input.json'), 'utf8'))).toEqual([
            scenario,
            ROLE_SCENARIO,
          ])
          writeFileSync(join(out, '1280-01.png'), 'page')
          writeFileSync(join(out, 'click-1.png'), 'dead click')
          writeFileSync(
            join(out, 'clicks.json'),
            JSON.stringify({
              dead: [{ page: '/', width: 390, label: 'Quokka', shot: 'click-1.png' }],
            }),
          )
          writeFileSync(join(out, 'scenario-1-1.png'), 'scenario')
          writeFileSync(
            join(out, 'scenarios.json'),
            JSON.stringify([
              {
                title: TITLE,
                status: 'fail',
                step: 1,
                detail: 'not found',
                shot: join(out, 'scenario-1-1.png'),
              },
              { title: ROLE_TITLE, status: 'pass', detail: 'ok' },
            ]),
          )
        }
        return {
          cmd,
          exitCode: web ? webExit : 0,
          stdout: web ? 'verify-web output' : '',
          stderr: '',
          elapsedMs: 1,
          timedOut: false,
        }
      }),
    )
    const qa = spyOn(qaRunner, 'runQA')
    try {
      const result = await runTask({
        readProfile: () => ({ codes: null }),
        projectRoot: dir,
        contextText: '',
        task: {
          id: TASK_ID,
          description: 'Build the site',
          executor: 'openrouter',
          input: [],
          output: ['index.html'],
          acceptance_criteria: ['has a title'],
          depends_on: [],
          status: 'pending',
          retry_count: 0,
        },
        logger: new RunLogger(dir, TASK_ID),
        sandboxMode: 'cwd',
        orcheConfig: {
          ...DEFAULT_CONFIG,
          requireSpec: false,
          roles: {
            executor: { agent: 'api', provider: 'openrouter', model: 'mock/model' },
            reviewer: { agent: 'api', provider: 'openrouter', model: 'mock/reviewer' },
          },
        },
      })
      expect(result.status).toBe(webExit ? 'retry' : 'done')
      expect(`${result.retryReason ?? ''}${result.qaReason ?? ''}`).not.toContain(TITLE)
      const stored = JSON.parse(getRun(result.runId)!.checks_json!) as Array<{
        scenarios?: unknown
        deadClicks?: unknown
      }>
      expect(stored.at(-1)?.scenarios).toEqual([
        {
          escapeId: `escape-${webExit}`,
          title: TITLE,
          status: 'fail',
          step: 1,
          detail: 'not found',
          shot: 'scenario-1-1.png',
        },
        { title: ROLE_TITLE, status: 'pass', detail: 'ok' },
      ])
      expect(stored.at(-1)?.deadClicks).toEqual([
        { page: '/', width: 390, label: 'Quokka', shot: 'click-1.png' },
      ])
      expect(prompts.join('')).not.toContain(TITLE)
      expect([...prompts, ...roleCalls].join('')).not.toContain('Quokka')
      expect(roleCalls).toHaveLength(1)
      const executorCtx = engine.mock.calls[0]![0]
      expect(JSON.stringify([prompts, executorCtx.prompt, result.retryReason])).not.toContain(
        ROLE_TITLE,
      )
      expect(getRun(result.runId)!.cost_breakdown_json).toContain('"scenarios"')
      expect(getRun(result.runId)!.input_tokens).toBeGreaterThanOrEqual(101)
      if (!webExit) {
        const shots = qa.mock.calls[0]![0].screenshots ?? []
        expect(shots.map((path) => existsSync(path) && path.split('/').at(-1))).toEqual([
          '1280-01.png',
        ])
      }
    } finally {
      qa.mockRestore()
      checks.mockRestore()
      engine.mockRestore()
      purgeProject(projectId)
      rmSync(taskScenariosPath(projectId, TASK_ID), { force: true })
      rmSync(dir, { recursive: true, force: true })
    }
  })
}
