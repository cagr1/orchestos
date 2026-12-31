import { t } from '../i18n'
import { serverError } from '../i18n/server-messages'
export interface SettingsKeyInfo {
  /** The key comes from the process environment, which wins over the saved file. */
  env?: boolean
  set: boolean
  masked: string
}

export type SettingsResponse = Record<string, SettingsKeyInfo>

export interface SetupItem {
  id: string
  label: string
  ok: boolean
  critical: boolean
  kind: string
  hint: string
  actionLabel?: string
  action?: string
}

export interface SetupResponse {
  ready: boolean
  criticalMissing: boolean
  envFile: string
  cwd: string
  items: SetupItem[]
}

export interface BrowserHealth {
  available: boolean
  channel: 'chrome' | 'msedge' | 'chromium' | null
  install: { state: 'idle' | 'running' | 'done' } | { state: 'failed'; message: string }
}

export interface HealthResponse {
  system: SetupResponse
  browser: BrowserHealth
  blockedTasks: Array<{
    id: string
    description: string
    retryCount: number
    status: 'failed' | 'failed_permanent' | 'paused'
  }>
  pendingApproval: { unverifiedInstincts: number; draftSpecs: number | null }
  costLast7d: number | null
  costLast7dPartial: boolean
  recentLearnings: Array<{ id: string; trigger: string; action: string; createdAt: string }>
  attentionCount: number
}

export interface LocalProviderResponse {
  available: boolean
  models: Array<{ id: string; size: string }>
}

export interface ExecutorMode {
  id: string
  label?: string
  detected: boolean
  path: string | null
  supportsWebTools?: boolean
  /** `false` = el CLI no tiene ejecutor de tareas: no se ofrece al rol Ejecutor. */
  taskEngine?: boolean
  /** Modo de sesión: `chat`, `terminal` (tab Dev) o `null` (sin adaptador). */
  session?: 'chat' | 'terminal' | null
}

export interface ExecutorModesResponse {
  modes: ExecutorMode[]
  selected: string | null
}

export interface UsageRow {
  date: string
  model: string
  provider?: string
  usd: number | null
  runs: number
  inputTokens: number
  cacheReadTokens?: number
  cacheWriteTokens?: number
  outputTokens: number
  source?: 'orchestos' | 'cli'
  priced?: boolean
}

export interface UsageHourRow {
  date: string
  hour: number
  agent: string
  provider: string
  model: string
  source: 'orchestos' | 'cli'
  runs: number
  turns: number
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
  cacheWriteTokens: number
  usd: number | null
  priced: boolean
  activeMs: number
}

export interface UsageResponse {
  escapes?: Array<{ projectId: string; name: string; escaped: number; done: number }>
  byHour: UsageHourRow[]
  byDayModel: UsageRow[]
  totalUsd: number
  totalUsdPartial?: boolean
  totalRuns: number
  totals?: {
    orchestos: { usd: number; usdPartial?: boolean; runs: number; tokens: number }
    cli: { usd: number; sessions: number; tokens: number; unpricedSessions: number }
  }
}

export interface ConfigResponse {
  source: string | null
  configFound: boolean
  roles: {
    planner: string
    executor_heavy: string
    executor_light: string
    default: string
    qa: string | null
  }
  pendingRouting: Array<{ id: string; model: string; executor: string }>
  apiMode: 'single-shot' | 'agentic'
  agent: string | null
  agenticMaxIterations: number
  externalTimeoutMinutes: number
  claudeCliDetected: boolean
  permissionMode?: 'yolo' | 'manual'
  roleChoice?: 'solo' | 'team' | null
  permissions?: { mode: 'yolo' | 'manual'; chat: string; tasks: string }
  roleAssignments?: Record<
    string,
    { agent: string; model: string; effort?: string; color?: string } | null
  >
}

/** Mode y Max iterations solo cuentan por API; sin CLI asignado al ejecutor, la API es el camino por defecto. */
export function usesApiExecutor(
  config:
    | (Pick<ConfigResponse, 'agent' | 'roleAssignments'> & {
        taskAgentRules?: Array<{ agent: string }>
      })
    | null,
): boolean {
  // Not loaded yet: showing the section would flash it away once the config arrives.
  if (!config) return false
  const executor = config.roleAssignments?.executor?.agent ?? config.agent
  return [
    executor ?? 'api',
    config.roleAssignments?.executor_judgment?.agent,
    ...(config.taskAgentRules ?? []).map((rule) => rule.agent),
  ].includes('api')
}

const CONFIG_ROLE_KEYS = ['planner', 'executor_heavy', 'executor_light', 'default', 'qa'] as const

function stripOpenrouterPrefix(value: string): string {
  return value.replace(/^openrouter\//, '')
}

export function mapConfigResponse(response: ConfigResponse): ConfigResponse {
  return {
    ...response,
    roles: {
      ...response.roles,
      ...Object.fromEntries(
        CONFIG_ROLE_KEYS.filter((key) => response.roles[key] !== null).map((key) => [
          key,
          response.roles[key] === null ? null : stripOpenrouterPrefix(response.roles[key]),
        ]),
      ),
    },
  } as ConfigResponse
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, init)
  const body = (await response.json().catch(() => null)) as { error?: string } | T | null
  if (!response.ok) {
    const message =
      body && typeof body === 'object' && body && 'error' in body ? body.error : undefined
    throw new Error(serverError(message, response.status))
  }
  return body as T
}

function jsonInit(method: string, body: unknown): RequestInit {
  return { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
}

export function mapSettingsKeys(response: SettingsResponse) {
  return {
    openrouter: response.OPENROUTER_API_KEY ?? { set: false, masked: '' },
    anthropic: response.ANTHROPIC_API_KEY ?? { set: false, masked: '' },
    openai: response.OPENAI_API_KEY ?? { set: false, masked: '' },
    ollama: { set: response._ollama?.set ?? false, masked: response._ollamaUrl?.masked ?? '' },
  }
}

export function mapUsageByModel(response: UsageResponse) {
  const rows = new Map<
    string,
    {
      model: string
      provider?: string
      source?: 'orchestos' | 'cli'
      runs: number
      tokens: number
      spend: number | null
    }
  >()
  for (const item of response.byDayModel) {
    const key = `${item.provider ?? ''}\u0000${item.model}`
    const source = item.source ?? 'orchestos'
    const keyWithSource = `${source}\u0000${key}`
    const row = rows.get(keyWithSource) ?? {
      model: item.model,
      ...(item.provider ? { provider: item.provider } : {}),
      ...(item.source ? { source: item.source } : {}),
      runs: 0,
      tokens: 0,
      spend: 0 as number | null,
    }
    row.runs += item.runs
    row.tokens +=
      item.inputTokens +
      (item.cacheReadTokens ?? 0) +
      (item.cacheWriteTokens ?? 0) +
      item.outputTokens
    row.spend = row.spend === null || item.usd === null ? null : row.spend + item.usd
    rows.set(keyWithSource, row)
  }
  return [...rows.values()].sort((a, b) => (b.spend ?? -1) - (a.spend ?? -1))
}

export async function getSettings(): Promise<SettingsResponse> {
  return request('/api/settings')
}
function projectInit(projectId?: string): RequestInit | undefined {
  return projectId ? { headers: { 'x-orchestos-project-id': projectId } } : undefined
}
export async function getSetup(projectId?: string): Promise<SetupResponse> {
  return request('/api/setup', projectInit(projectId))
}
export async function getHealth(projectId?: string): Promise<HealthResponse> {
  return request('/api/health', projectInit(projectId))
}
export async function installBrowser(): Promise<void> {
  await request('/api/system/browser/install', jsonInit('POST', {}))
}
export async function getLocalProvider(): Promise<LocalProviderResponse> {
  return request('/api/providers/local')
}
export async function getExecutorModes(): Promise<ExecutorModesResponse> {
  return request('/api/system/executor-modes')
}
export async function getUsage(signal?: AbortSignal): Promise<UsageResponse> {
  return request('/api/usage', { signal })
}
export async function getConfig(projectId?: string, signal?: AbortSignal): Promise<ConfigResponse> {
  return mapConfigResponse(
    await request<ConfigResponse>(
      projectId === 'none' ? '/api/config?project=none' : '/api/config',
      {
        ...(projectId && projectId !== 'none'
          ? { headers: { 'x-orchestos-project-id': projectId } }
          : {}),
        signal,
      },
    ),
  )
}
export async function saveSettings(values: Record<string, string>): Promise<void> {
  await request('/api/settings', jsonInit('POST', values))
}

export async function saveApiKey(
  provider: 'openrouter' | 'anthropic' | 'openai',
  key: string,
): Promise<void> {
  const result = await request<{ valid: boolean; error?: string }>(
    '/api/setup/api-key',
    jsonInit('POST', { provider, key }),
  )
  if (!result.valid) throw new Error(result.error || t('The provider rejected the key'))
}

export const CONFIG_CHANGED = 'orchestos:config-changed'

export async function saveConfig(body: Record<string, unknown>, projectId?: string): Promise<void> {
  // Roles ya vienen sin el `openrouter/` del GET (getConfig) y los del catálogo son ids tal cual
  // (`openrouter/auto` incluido): el server antepone el provider, así que se envían sin tocar.
  const init = jsonInit('PUT', body)
  if (projectId) init.headers = { ...init.headers, 'x-orchestos-project-id': projectId }
  await request('/api/config', init)
  globalThis.window?.dispatchEvent(new Event(CONFIG_CHANGED))
}

export async function resetSystem(projectId: string): Promise<void> {
  await request('/api/system/reset', {
    ...jsonInit('POST', { confirm: true }),
    headers: { 'content-type': 'application/json', 'x-orchestos-project-id': projectId },
  })
}

export interface CustomCliConfig {
  id: string
  label: string
  command: string
  args: string[]
  modelArgs?: string[]
  models?: string[]
  timeoutMs?: number
}
export type CustomCliEntry = CustomCliConfig & { installed: boolean }

export function cliArgumentLines(value: string): string[] {
  return value.split(/\r?\n/).filter((line) => line.trim().length > 0)
}

export async function getClis(): Promise<{ clis: CustomCliEntry[]; hiddenClis: string[] }> {
  return request('/api/clis')
}

export async function saveClis(clis: CustomCliConfig[], projectId?: string): Promise<void> {
  const init = jsonInit('PUT', { clis })
  if (projectId) init.headers = { ...init.headers, 'x-orchestos-project-id': projectId }
  await request('/api/clis', init)
}

export interface ProviderSnapshot {
  latestVersion: string | null
  updateAvailable: boolean
  functional: boolean
  /** On PATH but cannot start: offer Reinstall instead of the session state. */
  broken?: boolean
  authDetail?: string
  checkedAt: number
  id: string
  label: string
  installed: boolean
  version: string | null
  auth: { status: 'ok' | 'missing' | 'unknown'; account?: string; plan?: string }
  models: string[]
}

export interface CliCatalogEntry {
  id: string
  label: string
  command: string
  installUrl: string
  installed: boolean
}

export async function getProviders(
  refresh = false,
  projectId?: string,
  signal?: AbortSignal,
): Promise<{ providers: ProviderSnapshot[]; catalog?: CliCatalogEntry[] }> {
  return request(`/api/providers${refresh ? '?refresh=1' : ''}`, {
    ...(projectId ? { headers: { 'x-orchestos-project-id': projectId } } : {}),
    signal,
  })
}

export interface CliUpdateEntry {
  id: string
  label: string
  version: string | null
  latestVersion: string | null
  updateAvailable: boolean
  method: 'npm' | 'bun' | 'brew' | 'curl' | 'standalone' | 'native' | 'unknown'
  canUpdate: boolean
  reason?: string
  lastFailure?: { output: string; at: number; from: string | null }
}
export function getCliUpdates(
  refresh = false,
): Promise<{ checking: boolean; checkedAt: number | null; clis: CliUpdateEntry[] }> {
  return request(`/api/cli-updates${refresh ? '?refresh=1' : ''}`)
}

export async function updateProvider(id: string): Promise<{
  ok: boolean
  exitCode: number | null
  output: string
  method: CliUpdateEntry['method']
  version: string | null
}> {
  return request(`/api/providers/${encodeURIComponent(id)}/update`, { method: 'POST' })
}

export async function saveHiddenClis(hiddenClis: string[], projectId?: string): Promise<void> {
  const init = jsonInit('PUT', { hiddenClis })
  if (projectId) init.headers = { ...init.headers, 'x-orchestos-project-id': projectId }
  await request('/api/clis', init)
}
