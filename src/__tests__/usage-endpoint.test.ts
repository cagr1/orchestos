/**
 * H.1 — GET /api/usage. Handler delegado a Codex (backend, mecánico,
 * cuidando cupo de Claude), tests escritos aparte tras revisar el diff.
 * Corre contra la DB real del proceso de test (misma que usa el resto de la
 * suite vía src/db/sqlite.ts) — no se sembraron filas nuevas, solo se
 * verifica el shape/tipo de la respuesta y la aritmética de los totales
 * contra las filas que la propia respuesta reporta (no un número fijo,
 * porque la DB de test comparte estado con otros archivos de la suite).
 */
import { afterAll, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { UsageResponse } from '../dashboard/app/src/api/settings.ts'
import { agentOf, handleApiUsage } from '../dashboard/handlers/usage.ts'
import { deleteProject, getProject, upsertProject } from '../db/projects.ts'
import { insertRun } from '../db/runs.ts'
import { db } from '../db/sqlite.ts'

const agentHome = mkdtempSync(join(tmpdir(), 'orchestos-usage-endpoint-'))
const registeredRoot = mkdtempSync(join(tmpdir(), 'orchestos-registered-'))
const insertedRunIds: string[] = []
upsertProject(
  registeredRoot,
  {
    manifest: { name: 'fixture', runtime: 'unknown', framework: 'none', deps: [] },
    languages: [],
    conventions: { editorconfig: null, prettier: null, eslint: null, tsconfig: null },
    commands: [],
  },
  '',
)
afterAll(() => rmSync(agentHome, { recursive: true, force: true }))
afterAll(() => {
  for (const id of insertedRunIds) db.run('DELETE FROM runs WHERE id = ?', [id])
  const project = getProject(registeredRoot)
  if (project) deleteProject(project.id)
  rmSync(registeredRoot, { recursive: true, force: true })
})

describe('GET /api/usage', () => {
  it('agrupa runs por el día local del dashboard en Guayaquil y UTC', async () => {
    // El CRT de Windows interpreta TZ del fixture como una regla POSIX.
    for (const [tz, expected] of [
      [process.platform === 'win32' ? 'ECT5' : 'America/Guayaquil', '2026-10-21'],
      ['UTC', '2026-10-22'],
    ] as const) {
      const child = Bun.spawn(
        [
          process.execPath,
          '--eval',
          `import { runMigrations } from './src/db/migrate.ts';
           import { db } from './src/db/sqlite.ts';
           import { handleApiUsage } from './src/dashboard/handlers/usage.ts';
           runMigrations();
           db.run("INSERT INTO runs (id, prompt, task_class, model, provider, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
             ['local-day', 'fixture', 'chat', 'local-day-model', 'claude-plain', 'done', '2026-10-22T00:30:00Z']);
           db.run("UPDATE runs SET elapsed_ms = 1234 WHERE id = 'local-day'");
           db.run("INSERT INTO runs (id, prompt, task_class, model, provider, status, created_at) VALUES ('excluded-fixture', 'fixture', 'chat', 'fixture-model', 'fixture', 'done', '2026-10-22T00:30:00Z')");
           const response = await handleApiUsage(${JSON.stringify(agentHome)});
           console.log(JSON.stringify(await response.json()));`,
        ],
        {
          cwd: join(import.meta.dir, '../..'),
          env: { ...process.env, TZ: tz, ORCHESTOS_HOME: join(agentHome, tz) },
          stdout: 'pipe',
          stderr: 'pipe',
        },
      )
      const output = await new Response(child.stdout).text()
      const error = await new Response(child.stderr).text()
      expect(await child.exited, error).toBe(0)
      const data = JSON.parse(output)
      expect(data.byHour).toHaveLength(1)
      expect(data.byHour[0]).toMatchObject({
        date: expected,
        hour: tz === 'UTC' ? 0 : 19,
        agent: 'Claude Code',
        turns: 1,
        activeMs: 1234,
        source: 'orchestos',
      })
      expect(data.byDayModel).toHaveLength(1)
      expect(data.byDayModel[0]).toMatchObject({
        date: expected,
        model: 'local-day-model',
        runs: 1,
      })
    }
  })

  it('devuelve el shape esperado, nunca lanza', async () => {
    const res = await handleApiUsage(agentHome)
    expect(res.status).toBe(200)
    const data = (await res.json()) as {
      byDayModel: unknown[]
      totalUsd: number
      totalRuns: number
    }
    expect(Array.isArray(data.byDayModel)).toBe(true)
    expect(typeof data.totalUsd).toBe('number')
    expect(typeof data.totalRuns).toBe('number')
  })

  it('cada fila de byDayModel declara si el importe tiene precio', async () => {
    const res = await handleApiUsage(agentHome)
    const data = (await res.json()) as { byDayModel: Array<Record<string, unknown>> }
    for (const row of data.byDayModel) {
      expect(typeof row.date).toBe('string')
      expect(typeof row.model).toBe('string')
      expect(typeof row.priced).toBe('boolean')
      expect(typeof row.runs).toBe('number')
      expect(typeof row.inputTokens).toBe('number')
      expect(typeof row.outputTokens).toBe('number')
      if (row.usd === null) expect(row.priced).toBe(false)
      else expect(typeof row.usd).toBe('number')
    }
  })

  it('totalUsd y totalRuns son la suma exacta de las filas de byDayModel', async () => {
    const res = await handleApiUsage(agentHome)
    const data = (await res.json()) as {
      byDayModel: Array<{ usd: number | null; runs: number; priced: boolean }>
      totalUsd: number
      totalUsdPartial: boolean
      totalRuns: number
    }
    const sumUsd = data.byDayModel.reduce((t, r) => t + (r.usd ?? 0), 0)
    const sumRuns = data.byDayModel.reduce((t, r) => t + r.runs, 0)
    expect(data.totalUsd).toBeCloseTo(sumUsd, 9)
    expect(data.totalUsdPartial).toBe(data.byDayModel.some((row) => !row.priced))
    expect(data.totalRuns).toBe(sumRuns)
  })

  it('runs de cada fila no es negativo (modelos CLI posteriores pueden contar cero sesiones)', async () => {
    const res = await handleApiUsage(agentHome)
    const data = (await res.json()) as { byDayModel: Array<{ runs: number }> }
    for (const row of data.byDayModel) {
      expect(row.runs).toBeGreaterThanOrEqual(0)
    }
  })

  it('no vuelve a contar una sesión de run y deja sin precio modelos desconocidos', async () => {
    const project = getProject(registeredRoot)
    if (!project) throw new Error('Fixture project was not registered')
    const id = insertRun({
      project_id: project.id,
      prompt: 'fixture',
      task_class: 'chat',
      model: 'unknown-cli-model',
      provider: 'claude',
      skill_id: null,
      task_id: null,
      allowed_outputs: null,
      files_attempted: null,
      files_authorized: null,
      files_blocked: null,
      snapshot_before: null,
      snapshot_after: null,
      qa_verdict: null,
      qa_reason: null,
      status: 'done',
      input_tokens: 1,
      output_tokens: 1,
      usd_cost: 0.01,
      elapsed_ms: 1,
      result: null,
      cli_session_id: 'session-covered',
    })
    insertedRunIds.push(id)
    const key = realpathSync(registeredRoot).replace(/[^a-zA-Z0-9]/g, '-')
    const transcriptDir = join(agentHome, '.claude', 'projects', key)
    mkdirSync(transcriptDir, { recursive: true })
    const entry = (sessionId: string) =>
      JSON.stringify({
        type: 'assistant',
        sessionId,
        timestamp: '2026-10-04T10:00:00Z',
        message: {
          id: sessionId,
          model: 'unlisted-model-cx5',
          usage: { input_tokens: 3, output_tokens: 2 },
        },
      })
    writeFileSync(join(transcriptDir, 'covered.jsonl'), `${entry('session-covered')}\n`)
    writeFileSync(join(transcriptDir, 'unpriced.jsonl'), `${entry('session-unpriced')}\n`)

    const response = await handleApiUsage(agentHome)
    const data = await response.json()
    const cli = data.byDayModel.filter((row: { source: string }) => row.source === 'cli')
    expect(cli).toHaveLength(1)
    expect(cli[0]).toMatchObject({ model: 'unlisted-model-cx5', usd: null, priced: false })
    expect(data.totals.cli.unpricedSessions).toBe(1)
  })
})

describe('USO.27 hourly usage', () => {
  it('normaliza todos los proveedores sin depender del origen', () => {
    for (const source of ['cli', 'orchestos'] as const) {
      for (const [provider, agent] of Object.entries({
        claude: 'Claude Code',
        'claude-plain': 'Claude Code',
        codex: 'Codex',
        'role:codex': 'Codex',
        opencode: 'OpenCode',
        openrouter: 'OpenRouter',
        fixture: 'fixture',
        custom: 'custom',
      }))
        expect(agentOf(provider, source)).toBe(agent)
    }
  })

  it('cuenta sesiones por día, turnos y tiempo activo sin sumar pausas largas', async () => {
    const key = realpathSync(registeredRoot).replace(/[^a-zA-Z0-9]/g, '-')
    const dir = join(agentHome, '.claude', 'projects', key)
    mkdirSync(dir, { recursive: true })
    const before = (await (await handleApiUsage(agentHome)).json()) as UsageResponse
    const path = join(dir, 'hourly.jsonl')
    const t0 = new Date(2026, 9, 5, 10, 0).getTime()
    const midnight = new Date(2026, 9, 6, 0, 0).getTime()
    const entry = (sessionId: string, timestamp: number, model: string) => ({
      type: 'assistant',
      sessionId,
      timestamp: new Date(timestamp).toISOString(),
      message: {
        id: `${sessionId}-${timestamp}`,
        model,
        usage: { input_tokens: 3, output_tokens: 2 },
      },
    })
    writeFileSync(
      path,
      [
        entry('hourly-session', t0, 'hourly-first'),
        entry('hourly-session', t0 + 60_000, 'hourly-second'),
        entry('hourly-session', t0 + 120_000, 'hourly-first'),
        entry('hourly-session', t0 + 1_800_000, 'hourly-second'),
      ]
        .map((entry) => JSON.stringify(entry))
        .join('\n'),
    )
    const crossPath = join(dir, 'cross-midnight.jsonl')
    writeFileSync(
      crossPath,
      [
        entry('midnight-session', midnight - 60_000, 'midnight-model'),
        entry('midnight-session', midnight + 60_000, 'midnight-model'),
      ]
        .map((entry) => JSON.stringify(entry))
        .join('\n'),
    )
    try {
      const data = (await (await handleApiUsage(agentHome)).json()) as UsageResponse
      const hourly = data.byHour.filter((row) => row.model.startsWith('hourly-'))
      expect(hourly).toHaveLength(2)
      expect(hourly.reduce((sum, row) => sum + row.runs, 0)).toBe(1)
      expect(hourly.reduce((sum, row) => sum + row.turns, 0)).toBe(4)
      expect(hourly.reduce((sum, row) => sum + row.activeMs, 0)).toBe(120_000)
      expect(hourly.find((row) => row.model === 'hourly-first')).toMatchObject({
        runs: 1,
        hour: 10,
        turns: 2,
        activeMs: 60_000,
      })
      expect(hourly.find((row) => row.model === 'hourly-second')).toMatchObject({
        runs: 0,
        turns: 2,
        activeMs: 60_000,
      })
      const crossing = data.byHour.filter((row) => row.model === 'midnight-model')
      expect(crossing).toHaveLength(2)
      expect(crossing.map((row) => [row.date, row.hour, row.runs, row.activeMs])).toEqual([
        ['2026-10-06', 0, 1, 120_000],
        ['2026-10-05', 23, 1, 0],
      ])
      expect(data.byDayModel.reduce((sum, row) => sum + row.runs, 0)).toBe(
        data.byHour.reduce((sum, row) => sum + row.runs, 0),
      )
      expect(data.totals?.cli.sessions).toBe((before.totals?.cli.sessions ?? 0) + 2)
      for (const daily of data.byDayModel) {
        const hours = data.byHour.filter(
          (row) =>
            row.date === daily.date &&
            row.provider === daily.provider &&
            row.model === daily.model &&
            row.source === daily.source,
        )
        expect(daily.runs).toBe(hours.reduce((sum, row) => sum + row.runs, 0))
        expect(daily.inputTokens).toBe(hours.reduce((sum, row) => sum + row.inputTokens, 0))
      }
    } finally {
      rmSync(path)
      rmSync(crossPath)
    }
  })
})
