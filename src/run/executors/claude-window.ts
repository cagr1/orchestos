import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { z } from 'zod'
import { parseJson } from '../../boundary/index.ts'

const AUTO_WINDOW = 400_000
const NATIVE_1M = 1_000_000
const MIN_WINDOW = 100_000

const WindowSchema = z
  .union([z.literal('auto'), z.number().min(MIN_WINDOW)])
  .optional()
  .catch(undefined)
const SettingsSchema = z.object({
  autoCompactWindow: WindowSchema,
  modelSettings: z
    .record(z.string(), z.object({ autoCompactWindow: WindowSchema }).optional().catch(undefined))
    .optional()
    .catch(undefined),
})

export interface ClaudeWindowOptions {
  env?: Record<string, string | undefined>
  projectRoot?: string
}

/**
 * Claude Code publica la ventana del modelo (1 M), pero compacta en su auto-compact window: esa es la que se llena.
 * Precedencia y valor de `auto`: code.claude.com/docs/en/model-config § Set the auto-compact window.
 */
export function claudeEffectiveWindow(
  model: string,
  modelWindow: number,
  { env = process.env, projectRoot }: ClaudeWindowOptions = {},
): number {
  const slug = modelSlug(model)
  const configured =
    envWindow(env.CLAUDE_CODE_AUTO_COMPACT_WINDOW) ?? settingsWindow(slug, env, projectRoot)
  if (typeof configured === 'number') return Math.min(configured, modelWindow)
  return modelWindow >= NATIVE_1M && autoCompactsEarly(slug) ? AUTO_WINDOW : modelWindow
}

function modelSlug(model: string): string {
  return (model.toLowerCase().split('/').at(-1) ?? '')
    .replace(/\[1m\]$/, '')
    .replace(/-\d{8}$/, '')
    .replaceAll('.', '-')
}

function autoCompactsEarly(slug: string): boolean {
  const match = /^claude-(fable|opus|sonnet|haiku)-(\d+)(?:-(\d+))?$/.exec(slug)
  if (!match) return false
  const version = Number(match[2]) * 100 + Number(match[3] ?? 0)
  const since: Record<string, number> = { fable: 0, sonnet: 500, haiku: 505, opus: 407 }
  return version >= (since[match[1] ?? ''] ?? Number.POSITIVE_INFINITY)
}

function envWindow(raw: string | undefined): number | null {
  const match = /^(\d+(?:\.\d+)?)([km]?)$/i.exec(raw?.trim() ?? '')
  if (!match) return null
  const unit = { k: 1_000, m: 1_000_000 }[match[2]?.toLowerCase() ?? ''] ?? 1
  const tokens = Number(match[1]) * unit
  return tokens > 0 ? Math.max(tokens, MIN_WINDOW) : null
}

/** El archivo de mayor precedencia que lo fije gana; dentro de él, la entrada del modelo antes que la general. */
function settingsWindow(
  slug: string,
  env: Record<string, string | undefined>,
  projectRoot: string | undefined,
): number | 'auto' | null {
  const userDir = env.CLAUDE_CONFIG_DIR || join(env.HOME || homedir(), '.claude')
  const files = [
    ...(projectRoot
      ? ['settings.local.json', 'settings.json'].map((name) => join(projectRoot, '.claude', name))
      : []),
    join(userDir, 'settings.json'),
  ]
  for (const file of files) {
    const settings = readSettings(file)
    const perModel = Object.entries(settings?.modelSettings ?? {}).find(
      ([key]) => modelSlug(key) === slug,
    )?.[1]
    const window = perModel?.autoCompactWindow ?? settings?.autoCompactWindow
    if (window !== undefined) return window
  }
  return null
}

function readSettings(file: string): z.infer<typeof SettingsSchema> | null {
  try {
    const parsed = parseJson(SettingsSchema, readFileSync(file, 'utf8'))
    return parsed.ok ? parsed.data : null
  } catch {
    return null
  }
}
