import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { claudeAdapter } from '../../scripts/context-adapters.ts'
import { readTranscriptUsage } from '../../scripts/context-budget.ts'
import { claudeEffectiveWindow } from '../run/executors/claude-window.ts'
import { claudeContextMeasure } from '../run/executors/external.ts'

const M = 1_000_000
let root: string
let env: Record<string, string>

function settings(dir: string, value: unknown, name = 'settings.json') {
  mkdirSync(join(root, dir, '.claude'), { recursive: true })
  writeFileSync(join(root, dir, '.claude', name), JSON.stringify(value))
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'claude-window-'))
  env = { HOME: join(root, 'home') }
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

describe('claudeEffectiveWindow', () => {
  test('cada modelo tiene la suya: 5.5 fijado en 1 M, 5.6 en auto (400 K)', () => {
    settings('home', { modelSettings: { 'claude-opus-5-5': { autoCompactWindow: M } } })
    expect(claudeEffectiveWindow('claude-opus-5-5', M, { env })).toBe(M)
    expect(claudeEffectiveWindow('claude-opus-5-6', M, { env })).toBe(400_000)
  })

  test('auto solo adelanta a los modelos actuales de 1 M', () => {
    for (const model of [
      'claude-haiku-5-5-20261001',
      'claude-opus-4-7',
      'anthropic/claude-sonnet-5',
    ])
      expect(claudeEffectiveWindow(model, M, { env })).toBe(400_000)
    for (const model of ['claude-opus-4-6', 'claude-sonnet-4-6[1m]', 'otro-modelo'])
      expect(claudeEffectiveWindow(model, M, { env })).toBe(M)
    expect(claudeEffectiveWindow('claude-haiku-4-5', 200_000, { env })).toBe(200_000)
  })

  test('precedencia: variable, proyecto, usuario; nunca más que el modelo', () => {
    settings('home', { autoCompactWindow: 700_000 })
    const at = (extra = {}, projectRoot?: string) =>
      claudeEffectiveWindow('claude-opus-5-6', M, { env: { ...env, ...extra }, projectRoot })
    expect(at()).toBe(700_000)
    settings('repo', { modelSettings: { 'claude-opus-5-6': { autoCompactWindow: 'auto' } } })
    expect(at({}, join(root, 'repo'))).toBe(400_000)
    expect(at({ CLAUDE_CODE_AUTO_COMPACT_WINDOW: '500k' }, join(root, 'repo'))).toBe(500_000)
    expect(at({ CLAUDE_CODE_AUTO_COMPACT_WINDOW: '2M' })).toBe(M)
    expect(at({ CLAUDE_CODE_AUTO_COMPACT_WINDOW: 'nada' })).toBe(700_000)
  })

  test('un archivo roto o un valor inválido no tapa al siguiente', () => {
    settings('home', { autoCompactWindow: 700_000 })
    settings('repo', { autoCompactWindow: 'mucho', modelSettings: { x: 3 } })
    writeFileSync(join(root, 'repo/.claude/settings.local.json'), '{roto')
    expect(
      claudeEffectiveWindow('claude-opus-5-6', M, { env, projectRoot: join(root, 'repo') }),
    ).toBe(700_000)
  })

  test('el estado de sesión usa el proyecto del transcript, no el directorio del proceso', async () => {
    const saved = process.env.HOME
    process.env.HOME = env.HOME
    settings('repo', { autoCompactWindow: 150_000 })
    const transcript = join(root, 'sesion.jsonl')
    writeFileSync(
      transcript,
      JSON.stringify({
        cwd: join(root, 'repo'),
        message: { model: 'claude-haiku-4-5', usage: { input_tokens: 10 } },
      }),
    )
    expect(readTranscriptUsage(transcript)?.cwd).toBe(join(root, 'repo'))
    const reading = await claudeAdapter.read(transcript)
    process.env.HOME = saved
    if (reading) expect(reading.window).toBe(150_000)
  })

  test('la corrida guarda la ventana real, no el millón que publica el CLI', () => {
    const model = 'claude-opus-5-6'
    expect(
      claudeContextMeasure({ model, used: 200_000 }, { [model]: { contextWindow: M } }, { env }),
    ).toEqual({ contextUsed: 200_000, contextWindow: 400_000 })
  })
})
