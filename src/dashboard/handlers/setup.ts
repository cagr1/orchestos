import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { badRequest, parseJson, readBody, z } from '../../boundary/index.ts'
import { browserInstallState, startBrowserInstall } from '../../browser/install.ts'
import { type BrowserStatus, browserStatus } from '../../browser/launch.ts'
import { getProject } from '../../db/projects.ts'
import { DB_PATH, db } from '../../db/sqlite.ts'
import { lessonState } from '../../instincts/schema.ts'
import { listInstincts } from '../../instincts/store.ts'
import { renderProviderPing } from '../../prompts/gen-text.ts'
import { listSpecs } from '../../spec/store.ts'
import { loadTasks, tasksPath } from '../../tasks/loader.ts'
import { errorResponse, jsonResponse } from '../http.ts'
import { ollamaUrl } from '../llm/ollama-url.ts'
import { envFilePath, maskKey, readEnv, SETTINGS_KEYS, writeEnv } from '../settings-store.ts'
import type {
  ApiKeyValidationResponse,
  HealthBlockedTask,
  HealthRecentLearning,
  HealthResponse,
  LocalProviderResponse,
  SetupItem,
  SetupResponse,
} from '../types.ts'

async function handleApiSettingsGet(root: string): Promise<Response> {
  const parsed = readEnv()
  const result: Record<string, { set: boolean; masked: string; env?: boolean }> = {}
  for (const k of SETTINGS_KEYS) {
    // API clients read the process environment before the saved file.
    const fromEnv = k !== 'OLLAMA_HOST' && !!process.env[k]
    const v = (fromEnv ? process.env[k] : (parsed[k] ?? process.env[k])) ?? ''
    result[k] = { set: !!v, masked: v ? maskKey(v) : '', ...(fromEnv ? { env: true } : {}) }
  }
  result._envFile = { set: existsSync(envFilePath()), masked: envFilePath() }
  result._cwd = { set: true, masked: root }
  const url = ollamaUrl()
  result._ollamaUrl = { set: true, masked: url }

  try {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 1000)
    const res = await fetch(`${ollamaUrl()}/api/tags`, { signal: controller.signal })
    clearTimeout(timer)
    if (res.ok) {
      const data = (await res.json()) as { models?: { name: string }[] }
      const count = (data.models || []).length
      result._ollama = {
        set: true,
        masked: `${url} — ${count} model${count !== 1 ? 's' : ''} detected`,
      }
    } else {
      result._ollama = { set: false, masked: '' }
    }
  } catch {
    result._ollama = { set: false, masked: '' }
  }

  return jsonResponse(result)
}

/** `null` cuando el proyecto no declara dependencias de JavaScript: no hay nada que instalar. */
export function dependencyStatus(root: string): { ok: boolean; command: string } | null {
  const manifestPath = join(root, 'package.json')
  if (!existsSync(manifestPath)) return null
  const names = z.record(z.string(), z.unknown()).optional()
  const manifest = parseJson(
    z.object({
      dependencies: names,
      devDependencies: names,
      optionalDependencies: names,
      packageManager: z.string().optional(),
    }),
    readFileSync(manifestPath, 'utf-8'),
  )
  if (!manifest.ok) return null
  const { dependencies, devDependencies, optionalDependencies, packageManager } = manifest.data
  if (Object.keys({ ...dependencies, ...devDependencies, ...optionalDependencies }).length === 0)
    return null
  const has = (file: string) => existsSync(join(root, file))
  const manager =
    has('bun.lock') || has('bun.lockb')
      ? 'bun'
      : has('pnpm-lock.yaml')
        ? 'pnpm'
        : has('yarn.lock')
          ? 'yarn'
          : (packageManager?.match(/^(bun|pnpm|yarn)@/)?.[1] ?? 'npm')
  return { ok: has('node_modules') || has('.pnp.cjs'), command: `${manager} install` }
}

function handleApiSetup(root: string): Response {
  const dbPath = DB_PATH
  const env = readEnv()
  const items: SetupItem[] = []

  const bunVersion = (globalThis as any).Bun?.version ?? ''
  items.push({
    id: 'bun',
    label: bunVersion ? `Bun ${bunVersion}` : 'Bun not found',
    ok: !!bunVersion,
    critical: true,
    kind: 'runtime',
    hint: bunVersion ? 'Runtime is available.' : 'Install Bun, then reopen this dashboard.',
    action: bunVersion ? undefined : 'copy-command',
    actionLabel: bunVersion ? undefined : 'Copy install command',
    command: bunVersion ? undefined : 'powershell -c "irm bun.sh/install.ps1 | iex"',
  })

  const dependencies = dependencyStatus(root)
  if (dependencies)
    items.push({
      id: 'dependencies',
      label: dependencies.ok ? 'Dependencies installed' : 'Dependencies missing',
      ok: dependencies.ok,
      critical: false,
      kind: 'dependency',
      hint: dependencies.ok
        ? 'Project dependencies are installed.'
        : `Run ${dependencies.command} in the project directory.`,
      action: dependencies.ok ? undefined : 'copy-command',
      actionLabel: dependencies.ok ? undefined : 'Copy command',
      command: dependencies.ok ? undefined : dependencies.command,
    })

  const openRouter = env.OPENROUTER_API_KEY || process.env.OPENROUTER_API_KEY || ''
  items.push({
    id: 'openrouter-key',
    label: openRouter ? 'OPENROUTER_API_KEY configured' : 'OPENROUTER_API_KEY optional',
    ok: true,
    critical: false,
    kind: 'credential',
    hint: openRouter
      ? 'The primary LLM gateway is ready.'
      : 'Optional. Only the API executor needs it; CLI providers work without it.',
    action: openRouter ? undefined : 'save-settings',
    actionLabel: openRouter ? undefined : 'Add optional key',
  })

  const anthropic = env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_API_KEY || ''
  items.push({
    id: 'anthropic-key',
    label: anthropic ? 'ANTHROPIC_API_KEY configured' : 'ANTHROPIC_API_KEY optional',
    ok: !!anthropic,
    critical: false,
    kind: 'credential',
    hint: anthropic
      ? 'Direct Claude executor is available.'
      : 'Optional. Add it if you want direct Anthropic executor support.',
    action: anthropic ? undefined : 'save-settings',
    actionLabel: anthropic ? undefined : 'Add optional key',
  })

  const openai = env.OPENAI_API_KEY || process.env.OPENAI_API_KEY || ''
  items.push({
    id: 'openai-key',
    label: openai ? 'OPENAI_API_KEY configured' : 'OPENAI_API_KEY optional',
    ok: !!openai,
    critical: false,
    kind: 'credential',
    hint: openai ? 'OpenAI key is available.' : 'Optional. Add it if you want to use OpenAI.',
    action: openai ? undefined : 'save-settings',
    actionLabel: openai ? undefined : 'Add optional key',
  })

  const hasTasks = existsSync(tasksPath(root))
  items.push({
    id: 'tasks-yaml',
    label: hasTasks ? 'tasks.yaml found' : 'tasks.yaml missing',
    ok: hasTasks,
    critical: true,
    kind: 'project',
    hint: hasTasks
      ? 'The project task file is ready.'
      : 'Create the task file in this project directory.',
    action: hasTasks ? undefined : 'copy-command',
    actionLabel: hasTasks ? undefined : 'Copy command',
    command: hasTasks ? undefined : 'orchestos task init',
  })

  const hasDb = existsSync(dbPath)
  items.push({
    id: 'db',
    label: hasDb ? 'SQLite database initialized' : 'SQLite database not initialized',
    ok: hasDb,
    critical: false,
    kind: 'database',
    hint: hasDb
      ? 'Local persistence is available.'
      : 'It is created automatically when OrchestOS runs.',
  })

  const criticalMissing = items.some((i) => i.critical && !i.ok)
  const result: SetupResponse = {
    ready: !criticalMissing,
    criticalMissing,
    envFile: envFilePath(),
    cwd: root,
    items,
  }
  return jsonResponse(result)
}

async function handleApiSettingsPost(req: Request): Promise<Response> {
  const parsed = await readBody(
    z.object(Object.fromEntries(SETTINGS_KEYS.map((key) => [key, z.string().optional()]))),
    req,
  )
  if (!parsed.ok)
    return badRequest(parsed.error === 'invalid JSON body' ? 'Invalid JSON' : parsed.error)
  const body = parsed.data
  const current = readEnv()
  for (const k of SETTINGS_KEYS) {
    const v = body[k]
    if (v !== undefined && /[\r\n]/.test(v)) return badRequest(`${k} must be a single line`)
    if (v !== undefined && v !== '' && !v.includes('••')) {
      current[k] = v
    } else if (v === '' && current[k]) {
      delete current[k]
    }
  }
  try {
    writeEnv(current)
    return jsonResponse({ ok: true })
  } catch (e: any) {
    return errorResponse(`Failed to write settings: ${e.message}`, 500)
  }
}

async function handleApiHealth(
  root: string,
  probeBrowser: () => Promise<BrowserStatus> = browserStatus,
  projectId: string | null = getProject(root)?.id ?? null,
): Promise<Response> {
  const system = (() => {
    const dbPath = DB_PATH
    const env = readEnv()
    const items: SetupItem[] = []
    const bunVersion = (globalThis as any).Bun?.version ?? ''
    items.push({
      id: 'bun',
      label: bunVersion ? `Bun ${bunVersion}` : 'Bun not found',
      ok: !!bunVersion,
      critical: true,
      kind: 'runtime',
      hint: bunVersion ? 'Runtime is available.' : 'Install Bun.',
    })
    const dependencies = dependencyStatus(root)
    if (dependencies)
      items.push({
        id: 'dependencies',
        label: dependencies.ok ? 'Dependencies installed' : 'Dependencies missing',
        ok: dependencies.ok,
        critical: false,
        kind: 'dependency',
        hint: dependencies.ok ? 'OK' : `Run ${dependencies.command}.`,
      })
    const openRouter = env.OPENROUTER_API_KEY || process.env.OPENROUTER_API_KEY || ''
    items.push({
      id: 'openrouter-key',
      label: openRouter ? 'OPENROUTER_API_KEY configured' : 'OPENROUTER_API_KEY optional',
      ok: true,
      critical: false,
      kind: 'credential',
      hint: openRouter ? 'OK' : 'Optional.',
    })
    const hasTasks = existsSync(tasksPath(root))
    items.push({
      id: 'tasks-yaml',
      label: hasTasks ? 'tasks.yaml found' : 'tasks.yaml missing',
      ok: hasTasks,
      critical: true,
      kind: 'project',
      hint: hasTasks ? 'OK' : 'Run: orchestos task init',
    })
    const hasDb = existsSync(dbPath)
    items.push({
      id: 'db',
      label: hasDb ? 'SQLite initialized' : 'SQLite not initialized',
      ok: hasDb,
      critical: false,
      kind: 'database',
      hint: hasDb ? 'OK' : 'Created automatically on first run.',
    })
    const criticalMissing = items.some((i) => i.critical && !i.ok)
    return { ready: !criticalMissing, criticalMissing, envFile: envFilePath(), cwd: root, items }
  })()

  const blockedTasks: HealthBlockedTask[] = []
  try {
    if (existsSync(tasksPath(root))) {
      const file = loadTasks(root)
      for (const t of file.tasks as any[]) {
        if (['failed', 'failed_permanent', 'paused'].includes(t.status)) {
          blockedTasks.push({
            id: t.id,
            description: t.description,
            retryCount: t.retry_count ?? 0,
            status: t.status,
          })
        }
      }
    }
  } catch {}

  const unverifiedInstincts = listInstincts({ projectId }).filter(
    (lesson) => lessonState(lesson) === 'proposed',
  ).length
  let draftSpecs: number | null = null
  try {
    draftSpecs = listSpecs(root, false).filter((s) => s.frontmatter.status === 'draft').length
  } catch {}

  let costLast7d: number | null = null
  let costLast7dPartial = false
  try {
    const cutoff = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString()
    const row = db
      .query<{ total: number; partial: number }, [string, string | null, string | null]>(
        `SELECT COALESCE(SUM(runs.usd_cost), 0) AS total,
                COALESCE(MAX(runs.usd_unknown), 0) AS partial
         FROM runs
         WHERE runs.created_at >= ? AND (? IS NULL OR runs.project_id = ?)`,
      )
      .get(cutoff, projectId, projectId)
    costLast7d = row?.total ?? 0
    costLast7dPartial = !!row?.partial
  } catch {}

  const recentLearnings: HealthRecentLearning[] = listInstincts({
    source: 'auto',
    verified: true,
    projectId,
  })
    .slice(0, 3)
    .map((i) => ({ id: i.id, trigger: i.trigger, action: i.action, createdAt: i.created_at }))

  const attentionCount = blockedTasks.length + unverifiedInstincts + (draftSpecs ?? 0)

  const body: HealthResponse = {
    system,
    browser: { ...(await probeBrowser()), install: browserInstallState() },
    blockedTasks,
    pendingApproval: { unverifiedInstincts, draftSpecs },
    costLast7d,
    costLast7dPartial,
    recentLearnings,
    attentionCount,
  }
  return jsonResponse(body)
}

function handleApiBrowserInstall(): Response {
  void startBrowserInstall()
  return jsonResponse(browserInstallState())
}

const PROVIDER_CONFIGS: Record<
  string,
  {
    envKey: string
    testUrl: string
    headers: (key: string) => Record<string, string>
    body: string
  }
> = {
  openrouter: {
    envKey: 'OPENROUTER_API_KEY',
    testUrl: 'https://openrouter.ai/api/v1/chat/completions',
    headers: (key) => ({
      'Content-Type': 'application/json',
      Authorization: `Bearer ${key}`,
      'HTTP-Referer': 'https://github.com/cagr1/orchestos',
      'X-Title': 'orchestos',
    }),
    body: JSON.stringify({
      model: 'deepseek/deepseek-v4-flash',
      messages: [{ role: 'user', content: renderProviderPing() }],
      max_tokens: 1,
    }),
  },
  anthropic: {
    envKey: 'ANTHROPIC_API_KEY',
    testUrl: 'https://api.anthropic.com/v1/messages',
    headers: (key) => ({
      'Content-Type': 'application/json',
      'x-api-key': key,
      'anthropic-version': '2023-06-01',
    }),
    body: JSON.stringify({
      model: 'claude-haiku-4-5',
      max_tokens: 1,
      messages: [{ role: 'user', content: renderProviderPing() }],
    }),
  },
  openai: {
    envKey: 'OPENAI_API_KEY',
    testUrl: 'https://api.openai.com/v1/chat/completions',
    headers: (key) => ({
      'Content-Type': 'application/json',
      Authorization: `Bearer ${key}`,
    }),
    body: JSON.stringify({
      model: 'gpt-4o-mini',
      messages: [{ role: 'user', content: renderProviderPing() }],
      max_tokens: 1,
    }),
  },
}

function humanizeKeyError(status: number, body: string): string {
  if (status === 401) return 'La clave no es válida. Cópiala de nuevo desde el sitio.'
  if (status === 402 || body.includes('insufficient') || body.includes('credit'))
    return 'La clave es válida pero no tiene crédito. Recarga tu cuenta.'
  if (status >= 500) return 'El servicio no responde en este momento. Espera unos minutos.'
  return `Error del proveedor (${status}). Verifica que la clave sea correcta.`
}

async function handleApiSetupApiKey(req: Request): Promise<Response> {
  let body: { provider?: string; key?: string }
  try {
    body = (await req.json()) as { provider?: string; key?: string }
  } catch {
    return errorResponse('Invalid JSON', 400)
  }

  const provider = (body.provider || '').trim().toLowerCase()
  const key = (body.key || '').trim()

  if (!key) return errorResponse('key is required', 400)
  const cfg = PROVIDER_CONFIGS[provider]
  if (!cfg) {
    return errorResponse(`Unknown provider "${provider}". Use: openrouter, anthropic, openai`, 400)
  }

  // L62-002 (gate de seguridad L.6.2, corregido 2026-08-02) — ANTES esta función
  // escribía la key en `~/.orchestos/.env` acá arriba, *antes* del fetch de
  // validación, y solo revertía si la respuesta era 401. Un timeout, un error de
  // red o cualquier otro status dejaba una key sin validar persistida en texto
  // plano, aunque el usuario nunca hubiera confirmado una configuración válida.
  // Ahora se valida primero y se persiste SOLO en el camino válido: la key no
  // toca el disco a menos que el proveedor la haya aceptado. La validación no
  // depende del env — `cfg.headers(key)` usa el parámetro directo.
  try {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 15_000)
    const testUrl =
      provider === 'openrouter'
        ? process.env.ORCHESTOS_OPENROUTER_TEST_URL || cfg.testUrl
        : cfg.testUrl
    const res = await fetch(testUrl, {
      method: 'POST',
      headers: cfg.headers(key),
      body: cfg.body,
      signal: controller.signal,
    })
    clearTimeout(timer)

    if (res.ok || res.status === 400) {
      const current = readEnv()
      current[cfg.envKey] = key
      writeEnv(current)
      return jsonResponse({ valid: true } satisfies ApiKeyValidationResponse)
    }

    const errBody = await res.text().catch(() => '')
    const errMsg = humanizeKeyError(res.status, errBody)

    return jsonResponse({ valid: false, error: errMsg } satisfies ApiKeyValidationResponse)
  } catch (e: any) {
    const isTimeout = e?.name === 'AbortError' || e?.message?.includes('abort')
    const errMsg = isTimeout
      ? 'No hubo respuesta. Verifica tu conexión e inténtalo de nuevo.'
      : 'No se pudo conectar con el proveedor. Verifica tu conexión.'
    return jsonResponse({ valid: false, error: errMsg } satisfies ApiKeyValidationResponse)
  }
}

async function handleApiProvidersLocal(): Promise<Response> {
  try {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 1000)
    const res = await fetch(`${ollamaUrl()}/api/tags`, {
      signal: controller.signal,
    })
    clearTimeout(timer)
    if (!res.ok) {
      return jsonResponse({ available: false, models: [] } satisfies LocalProviderResponse)
    }
    const data = (await res.json()) as { models?: { name: string; size?: number }[] }
    const models = (data.models || []).map((m) => ({
      id: `ollama/${m.name}`,
      size: m.size != null ? formatSize(m.size) : 'unknown',
    }))
    return jsonResponse({ available: models.length > 0, models } satisfies LocalProviderResponse)
  } catch {
    return jsonResponse({ available: false, models: [] } satisfies LocalProviderResponse)
  }
}

function formatSize(bytes: number): string {
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(0)} MB`
  return `${(bytes / 1024 ** 3).toFixed(1)} GB`
}

export {
  handleApiBrowserInstall,
  handleApiHealth,
  handleApiProvidersLocal,
  handleApiSettingsGet,
  handleApiSettingsPost,
  handleApiSetup,
  handleApiSetupApiKey,
}
