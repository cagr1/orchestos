#!/usr/bin/env bun
/**
 * H.7.5 — lectura normalizada de la sesión interactiva más reciente del proyecto.
 *
 * Descubre transcripts; el significado de sus datos sigue perteneciendo al registro
 * de `context-adapters.ts`. El dashboard y la CLI consumen esta misma función para no
 * mantener dos cálculos que puedan divergir.
 */
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  realpathSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { globSync } from 'glob'
import { type CliDetectionResult, detectInstalledClis } from '../src/run/executors/cli-registry.ts'
import { OPENCODE_USAGE_WINDOW_MS, readOpencodeTokens } from '../src/usage/opencode-tokens.ts'
import {
  type ContextAdapter,
  DEFAULT_ADAPTERS,
  readCodexRateLimitsLive,
  readSessionMetrics,
  type SessionMetrics,
} from './context-adapters.ts'

export interface SessionStatus {
  id: CliDetectionResult['id']
  label: string
  binary: string
  icon: string
  supportsWebTools: CliDetectionResult['supportsWebTools']
  installed: boolean
  available: boolean
  /** Última escritura de la fuente (statusline de Claude o transcript), no hora del request. */
  observedAt: string | null
  context: SessionMetrics['context'] | null
  rateLimits: SessionMetrics['rateLimits']
  /** Tokens de las últimas 5 h para CLIs sin ventana de cuota (OpenCode); ausente en el resto. */
  usageTokens5h?: number | null
}

export interface SessionStatusResponse {
  available: boolean
  clis: SessionStatus[]
}

type ClaudeStatuslineReading = {
  windows: import('./context-adapters.ts').RateLimitWindow[]
  observedAt: string
}

function readClaudeStatuslineFile(path: string): ClaudeStatuslineReading | null {
  try {
    const stat = statSync(path)
    const payload = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>
    const limits = payload.rate_limits
    if (typeof limits !== 'object' || limits === null || Array.isArray(limits)) return null
    const windows = ['five_hour', 'seven_day'].flatMap((id) => {
      const raw = (limits as Record<string, unknown>)[id]
      if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return []
      const record = raw as Record<string, unknown>
      const usedPct = record.used_percentage
      if (typeof usedPct !== 'number' || !Number.isFinite(usedPct) || usedPct < 0 || usedPct > 100)
        return []
      const resetsAt =
        typeof record.resets_at === 'number' && Number.isFinite(record.resets_at)
          ? record.resets_at
          : null
      return [
        {
          id,
          usedPct,
          remainingPct: 100 - usedPct,
          windowMinutes: id === 'five_hour' ? 300 : 10080,
          resetsAt,
          observedAt: stat.mtime.toISOString(),
        },
      ]
    })
    return windows.length > 0 ? { windows, observedAt: stat.mtime.toISOString() } : null
  } catch {
    return null
  }
}

function transcriptMtime(path: string): Date | null {
  try {
    return statSync(path).mtime
  } catch {
    return null
  }
}

const STATUSLINE_SESSION_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000

function statuslineHome(
  agentHome: string,
  override = process.env.ORCHESTOS_CLAUDE_STATUSLINE_HOME,
): string {
  return override ?? process.env.ORCHESTOS_HOME ?? join(agentHome, '.orchestos')
}

type ClaudeQuotaWindows = Record<string, { used_percentage: number; resets_at?: number }>

function writeClaudeQuotaFile(
  fileName: string,
  windows: ClaudeQuotaWindows,
  agentHome: string,
  statuslineHomeOverride?: string,
): void {
  const directory = join(statuslineHome(agentHome, statuslineHomeOverride), 'claude-statusline')
  mkdirSync(directory, { recursive: true })
  const path = join(directory, fileName)
  const temporary = `${path}.${process.pid}.${Date.now()}.tmp`
  writeFileSync(temporary, JSON.stringify({ rate_limits: windows }))
  renameSync(temporary, path)
}

let lastClaudeUsageAttempt: number | undefined

export function pickClaudeCredential(sources: (string | null)[], now: number): string | null {
  const parsed = sources.flatMap((raw) => {
    if (!raw) return []
    try {
      const oauth = JSON.parse(raw)?.claudeAiOauth
      if (typeof oauth?.accessToken !== 'string' || !oauth.accessToken) return []
      if (typeof oauth.expiresAt !== 'number' || !Number.isFinite(oauth.expiresAt)) return []
      return [{ raw, expiresAt: oauth.expiresAt }]
    } catch {
      return []
    }
  })
  return parsed.find(({ expiresAt }) => expiresAt > now)?.raw ?? parsed[0]?.raw ?? null
}

export async function readClaudeCredentialSources(options: {
  agentHome: string
  timeoutMs?: number
  readKeychain?: () => Promise<string | null>
  readFile?: () => string | null
}): Promise<(string | null)[]> {
  const path = join(options.agentHome, '.claude/.credentials.json')
  const sources: (string | null)[] = []
  if (process.platform === 'darwin' || options.readKeychain) {
    try {
      const value = await (
        options.readKeychain ??
        (async () => {
          const child = Bun.spawn(
            ['security', 'find-generic-password', '-s', 'Claude Code-credentials', '-w'],
            {
              stdout: 'pipe',
              stderr: 'ignore',
              timeout: options.timeoutMs ?? 3000,
              killSignal: 'SIGKILL',
            },
          )
          const credential = await new Response(child.stdout).text()
          return (await child.exited) === 0 && credential.trim() ? credential : null
        })
      )()
      sources.push(value)
    } catch {
      sources.push(null)
    }
  }
  try {
    const value = options.readFile
      ? options.readFile()
      : existsSync(path)
        ? readFileSync(path, 'utf8')
        : null
    sources.push(value)
  } catch {
    sources.push(null)
  }
  return sources
}

export function resetClaudeUsageThrottleForTests(): void {
  lastClaudeUsageAttempt = undefined
}

/** Última escritura de cualquier transcript del CLI en esta máquina (Orca, Claude Code, OrchestOS…): el cupo es
 * de la cuenta, así que el uso fuera de OrchestOS también debe adelantar la lectura. 0 si no hay. */
export function lastAgentActivity(
  cli: 'claude' | 'codex',
  agentHome = homedir(),
  now = new Date(),
): number {
  const dirs =
    cli === 'claude'
      ? safeReaddir(join(agentHome, '.claude', 'projects')).map((name) =>
          join(agentHome, '.claude', 'projects', name),
        )
      : [0, 1].map((daysAgo) => {
          const day = new Date(now.getTime() - daysAgo * 86_400_000)
          const pad = (value: number) => String(value).padStart(2, '0')
          return join(
            agentHome,
            '.codex',
            'sessions',
            String(day.getFullYear()),
            pad(day.getMonth() + 1),
            pad(day.getDate()),
          )
        })
  let latest = 0
  for (const dir of dirs)
    for (const name of safeReaddir(dir)) {
      if (!name.endsWith('.jsonl')) continue
      const mtime = transcriptMtime(join(dir, name))?.getTime() ?? 0
      if (mtime > latest) latest = mtime
    }
  return latest
}

function safeReaddir(dir: string): string[] {
  try {
    return readdirSync(dir)
  } catch {
    return []
  }
}

/** Sin actividad nueva basta una lectura por minuto; con actividad, cada 20 s. */
export const CLAUDE_USAGE_IDLE_MS = 60_000
export const CLAUDE_USAGE_ACTIVE_MS = 20_000

/** Reads Claude Code's existing session without persisting or rotating credentials. */
export async function refreshClaudeUsageLive(
  options: {
    agentHome?: string
    statuslineHomeOverride?: string
    readCredential?: () => Promise<string | null>
    fetchImpl?: typeof fetch
    now?: () => number
    timeoutMs?: number
    /** `lastAgentActivity('claude')`: uso de la cuenta desde la última lectura acorta la espera. */
    activityAt?: number
  } = {},
): Promise<boolean> {
  try {
    const now = options.now ?? Date.now
    const attemptedAt = now()
    const active =
      lastClaudeUsageAttempt !== undefined && (options.activityAt ?? 0) > lastClaudeUsageAttempt
    const gap = active ? CLAUDE_USAGE_ACTIVE_MS : CLAUDE_USAGE_IDLE_MS
    if (lastClaudeUsageAttempt !== undefined && attemptedAt - lastClaudeUsageAttempt < gap)
      return false
    lastClaudeUsageAttempt = attemptedAt
    const agentHome = options.agentHome ?? homedir()
    const readCredential =
      options.readCredential ??
      (async () =>
        pickClaudeCredential(
          await readClaudeCredentialSources({
            agentHome,
            timeoutMs: options.timeoutMs,
          }),
          now(),
        ))
    const rawCredential = await readCredential()
    if (!rawCredential) return false
    const credential = JSON.parse(rawCredential)?.claudeAiOauth
    if (
      typeof credential?.accessToken !== 'string' ||
      !credential.accessToken ||
      typeof credential.expiresAt !== 'number' ||
      !Number.isFinite(credential.expiresAt) ||
      credential.expiresAt <= now()
    )
      return false
    const response = await (options.fetchImpl ?? fetch)(
      'https://api.anthropic.com/api/oauth/usage',
      {
        headers: {
          Authorization: `Bearer ${credential.accessToken}`,
          'anthropic-beta': 'oauth-2025-04-20',
        },
        signal: AbortSignal.timeout(options.timeoutMs ?? 3000),
      },
    )
    if (response.status !== 200) return false
    const payload = await response.json()
    const windows: ClaudeQuotaWindows = {}
    for (const id of ['five_hour', 'seven_day']) {
      const raw = payload?.[id]
      const utilization = raw?.utilization
      if (
        typeof utilization !== 'number' ||
        !Number.isFinite(utilization) ||
        utilization < 0 ||
        utilization > 100
      )
        continue
      const resetsAt = typeof raw.resets_at === 'string' ? Date.parse(raw.resets_at) : Number.NaN
      windows[id] = {
        used_percentage: utilization,
        ...(Number.isFinite(resetsAt) ? { resets_at: Math.floor(resetsAt / 1000) } : {}),
      }
    }
    if (Object.keys(windows).length === 0) return false
    writeClaudeQuotaFile('orchestos-usage.json', windows, agentHome, options.statuslineHomeOverride)
    return true
  } catch {
    return false
  }
}

/** Persists Claude quota events emitted by OrchestOS-owned CLI runs. */
export function recordClaudeRateLimitEvent(
  event: unknown,
  agentHome = homedir(),
  statuslineHomeOverride?: string,
): boolean {
  try {
    if (typeof event !== 'object' || event === null || Array.isArray(event)) return false
    const payload = event as Record<string, unknown>
    if (payload.type !== 'rate_limit_event') return false
    const info = payload.rate_limit_info
    if (typeof info !== 'object' || info === null || Array.isArray(info)) return false
    const rawWindows = (info as Record<string, unknown>).unifiedWindows
    if (typeof rawWindows !== 'object' || rawWindows === null || Array.isArray(rawWindows))
      return false

    const windows: Record<string, { used_percentage: number; resets_at?: number }> = {}
    for (const id of ['five_hour', 'seven_day']) {
      const raw = (rawWindows as Record<string, unknown>)[id]
      if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) continue
      const window = raw as Record<string, unknown>
      const utilization = window.utilization
      if (
        typeof utilization !== 'number' ||
        !Number.isFinite(utilization) ||
        utilization < 0 ||
        utilization > 1
      )
        continue
      windows[id] = {
        used_percentage: Math.round(utilization * 1000) / 10,
        ...(typeof window.resetsAt === 'number' && Number.isFinite(window.resetsAt)
          ? { resets_at: window.resetsAt }
          : {}),
      }
    }
    if (Object.keys(windows).length === 0) return false

    writeClaudeQuotaFile('orchestos-stream.json', windows, agentHome, statuslineHomeOverride)
    return true
  } catch {
    return false
  }
}

const SAME_WINDOW_RESET_TOLERANCE_S = 60

/** Selects the newest monotonic value for each Claude quota window. */
export function readClaudeStatuslineRateLimits(
  agentHome = homedir(),
  statuslineHomeOverride?: string,
): ClaudeStatuslineReading | null {
  const home = statuslineHome(agentHome, statuslineHomeOverride)
  const directory = join(home, 'claude-statusline')
  let paths: string[] = []
  try {
    paths = readdirSync(directory)
      .filter((name) => name.endsWith('.json'))
      .map((name) => join(directory, name))
      .filter((path) => {
        // A session file older than the longest window (7 days) can no longer win: drop it.
        try {
          if (Date.now() - statSync(path).mtimeMs <= STATUSLINE_SESSION_MAX_AGE_MS) return true
          unlinkSync(path)
        } catch {
          // Another reader removed it first.
        }
        return false
      })
  } catch {
    // Fall back to the pre-UI.13.5 single-file format.
  }
  if (paths.length === 0) paths = [join(home, 'claude-statusline.json')]

  const readings = paths
    .map((path) => readClaudeStatuslineFile(path))
    .filter((reading): reading is ClaudeStatuslineReading => reading !== null)
  if (readings.length === 0) return null

  const byWindow = new Map<string, import('./context-adapters.ts').RateLimitWindow>()
  for (const reading of readings) {
    for (const window of reading.windows) {
      const current = byWindow.get(window.id)
      // La API en vivo trunca `resets_at` (…599) y el stream lo da entero (…600): segundos de diferencia = misma ventana.
      const resetGap = (window.resetsAt ?? 0) - (current?.resetsAt ?? 0)
      if (
        !current ||
        resetGap > SAME_WINDOW_RESET_TOLERANCE_S ||
        (Math.abs(resetGap) <= SAME_WINDOW_RESET_TOLERANCE_S &&
          (window.usedPct > current.usedPct ||
            (window.usedPct === current.usedPct &&
              (window.observedAt ?? '') > (current.observedAt ?? ''))))
      ) {
        byWindow.set(window.id, window)
      }
    }
  }
  const newest = readings.reduce((latest, reading) =>
    reading.observedAt > latest.observedAt ? reading : latest,
  )
  return { windows: [...byWindow.values()], observedAt: newest.observedAt }
}

interface SessionStatusOptions {
  projectRoot?: string
  transcriptPath?: string
  agentHome?: string
  adapters?: ContextAdapter[]
  readCodexRateLimits?: typeof readCodexRateLimitsLive
  refreshClaudeUsage?: () => Promise<unknown>
  detectClis?: typeof detectInstalledClis
  readOpencodeTokens?: typeof readOpencodeTokens
}

type CodexLimits = Awaited<ReturnType<typeof readCodexRateLimitsLive>>
const lastCodexLimits = new WeakMap<object, { limits: CodexLimits; at: number }>()
export const CODEX_LIMITS_STALE_MS = 15 * 60_000

/** Un atasco esporádico del app-server (USO.37) no borra el cupo: vuelve la última lectura buena reciente. */
export function rememberCodexLimits(
  reader: object,
  limits: CodexLimits,
  now = Date.now(),
): CodexLimits {
  if (limits.windows.length > 0 || limits.resetCredits !== null) {
    lastCodexLimits.set(reader, { limits, at: now })
    return limits
  }
  const last = lastCodexLimits.get(reader)
  if (!last || now - last.at > CODEX_LIMITS_STALE_MS) return limits
  const observedAt = new Date(last.at).toISOString()
  return {
    ...last.limits,
    windows: last.limits.windows.map((window) => ({
      ...window,
      observedAt: window.observedAt ?? observedAt,
    })),
  }
}

/** Cada lectura de Codex arranca un app-server: sin uso nuevo desde la última lectura buena y con menos de
 * 2 min, se reutiliza. */
export const CODEX_LIMITS_IDLE_MS = 2 * 60_000
export function reuseCodexLimits(
  reader: object,
  activityAt: number,
  now = Date.now(),
): CodexLimits | null {
  const last = lastCodexLimits.get(reader)
  if (!last || now - last.at > CODEX_LIMITS_IDLE_MS || activityAt > last.at) return null
  return last.limits
}

/** No expone paths ni contenido del transcript: solo métricas normalizadas. */
export async function readActiveSessionStatus(
  options: SessionStatusOptions = {},
): Promise<SessionStatus | null> {
  const statuses = await readActiveSessionStatuses(options)
  return statuses.find((status) => status.available) ?? null
}

/** Devuelve una tarjeta por CLI conocido, incluso cuando no hay telemetría disponible. */
export async function readActiveSessionStatuses(
  options: SessionStatusOptions = {},
): Promise<SessionStatus[]> {
  const projectRoot = realProjectRoot(options.projectRoot ?? process.cwd())
  const explicit = options.transcriptPath ?? process.env.ORCHESTOS_SESSION_TRANSCRIPT
  const paths = explicit
    ? existsSync(explicit)
      ? [realpathSync(explicit)]
      : []
    : discoverSessionTranscripts(projectRoot, options.agentHome)
  const adapters = options.adapters ?? DEFAULT_ADAPTERS
  const detections = (options.detectClis ?? detectInstalledClis)()
  const found = new Map<CliDetectionResult['id'], SessionStatus>()
  const candidates = (
    await Promise.all(
      paths.map(async (transcriptPath) => ({
        transcriptPath,
        mtime: transcriptMtime(transcriptPath),
        metrics: await readSessionMetrics(transcriptPath, adapters),
      })),
    )
  )
    .filter((candidate) => candidate.metrics && candidate.mtime)
    .sort((a, b) => (b.mtime?.getTime() ?? 0) - (a.mtime?.getTime() ?? 0))

  const selected = new Map<CliDetectionResult['id'], (typeof candidates)[number]>()
  for (const candidate of candidates) {
    const source = candidate.metrics?.context.source
    const cli = detections.find((detection) => detection.id === source)
    if (cli && !selected.has(cli.id)) selected.set(cli.id, candidate)
  }
  const codex = detections.find((detection) => detection.id === 'codex')
  if (!explicit && options.refreshClaudeUsage) await options.refreshClaudeUsage()
  const claudeStatusline = readClaudeStatuslineRateLimits(options.agentHome)
  const readCodexLimits = options.readCodexRateLimits ?? readCodexRateLimitsLive
  const liveLimits =
    !explicit && codex?.installed
      ? (reuseCodexLimits(readCodexLimits, lastAgentActivity('codex', options.agentHome)) ??
        rememberCodexLimits(
          readCodexLimits,
          await readCodexLimits({
            binary: codex.binary,
          }),
        ))
      : { windows: [], resetCredits: null }

  for (const [id, candidate] of selected) {
    const cli = detections.find((detection) => detection.id === id)
    if (!cli || !candidate.metrics) continue
    const normalized =
      id === 'codex' && (liveLimits.windows.length > 0 || liveLimits.resetCredits !== null)
        ? { ...candidate.metrics, rateLimits: { source: 'codex' as const, ...liveLimits } }
        : id === 'claude' && claudeStatusline
          ? {
              ...candidate.metrics,
              rateLimits: { source: 'claude' as const, windows: claudeStatusline.windows },
            }
          : candidate.metrics
    found.set(id, {
      id: cli.id,
      label: cli.label,
      binary: cli.binary,
      icon: cli.icon,
      supportsWebTools: cli.supportsWebTools,
      installed: cli.installed,
      available: true,
      observedAt:
        id === 'claude' && claudeStatusline
          ? claudeStatusline.observedAt
          : (candidate.mtime ?? new Date()).toISOString(),
      ...normalized,
    })
  }

  if (claudeStatusline && !found.has('claude')) {
    const cli = detections.find((detection) => detection.id === 'claude')
    if (cli) {
      found.set('claude', {
        id: cli.id,
        label: cli.label,
        binary: cli.binary,
        icon: cli.icon,
        supportsWebTools: cli.supportsWebTools,
        installed: cli.installed,
        available: true,
        observedAt: claudeStatusline.observedAt,
        context: null,
        rateLimits: { source: 'claude', windows: claudeStatusline.windows },
      })
    }
  }

  if (
    (liveLimits.windows.length > 0 || liveLimits.resetCredits !== null) &&
    !found.has('codex') &&
    codex
  ) {
    found.set('codex', {
      id: codex.id,
      label: codex.label,
      binary: codex.binary,
      icon: codex.icon,
      supportsWebTools: codex.supportsWebTools,
      installed: codex.installed,
      available: true,
      observedAt: null,
      context: null,
      rateLimits: { source: 'codex', ...liveLimits },
    })
  }

  const opencodeTokens = options.readOpencodeTokens ?? readOpencodeTokens
  return detections.map((cli) => ({
    ...(cli.id === 'opencode' && cli.installed && !explicit
      ? { usageTokens5h: opencodeTokens(Date.now() - OPENCODE_USAGE_WINDOW_MS) }
      : {}),
    ...(found.get(cli.id) ?? {
      id: cli.id,
      label: cli.label,
      binary: cli.binary,
      icon: cli.icon,
      supportsWebTools: cli.supportsWebTools,
      installed: cli.installed,
      available: false,
      observedAt: null,
      context: null,
      rateLimits: null,
    }),
  }))
}

/**
 * Claude ya separa los proyectos por carpeta. Codex usa un árbol global, por lo que
 * se confirma el `cwd` del propio JSONL antes de aceptar un archivo.
 */
export function discoverSessionTranscripts(projectRoot: string, agentHome = homedir()): string[] {
  const root = realProjectRoot(projectRoot)
  const claudeKey = root.replace(/[\\/:]/g, '-')
  const claude = globSync('*.jsonl', {
    cwd: join(agentHome, '.claude', 'projects', claudeKey),
    absolute: true,
    nodir: true,
  })
  const codex = globSync('**/rollout-*.jsonl', {
    cwd: join(agentHome, '.codex', 'sessions'),
    absolute: true,
    nodir: true,
  }).filter((path) => transcriptDeclaresProject(path, root))

  return [...claude, ...codex]
    .map((path) => ({ path, mtime: transcriptMtime(path) }))
    .filter((candidate) => candidate.mtime)
    .sort((a, b) => (b.mtime?.getTime() ?? 0) - (a.mtime?.getTime() ?? 0))
    .map((candidate) => candidate.path)
}

function transcriptDeclaresProject(path: string, projectRoot: string): boolean {
  let fd: number | null = null
  try {
    fd = openSync(path, 'r')
    const buffer = Buffer.alloc(128 * 1024)
    const bytes = readSync(fd, buffer, 0, buffer.length, 0)
    for (const line of buffer.toString('utf8', 0, bytes).split('\n')) {
      try {
        const parsed = JSON.parse(line) as Record<string, unknown>
        const payload = recordAt(parsed, 'payload')
        if (parsed.cwd === projectRoot || payload?.cwd === projectRoot) return true
      } catch {
        // La última línea del bloque puede estar cortada: seguir con las completas.
      }
    }
  } catch {
    return false
  } finally {
    if (fd !== null) closeSync(fd)
  }
  return false
}

function realProjectRoot(path: string): string {
  try {
    return realpathSync(resolve(path))
  } catch {
    return resolve(path)
  }
}

function recordAt(value: Record<string, unknown>, key: string): Record<string, unknown> | null {
  const found = value[key]
  return typeof found === 'object' && found !== null && !Array.isArray(found)
    ? (found as Record<string, unknown>)
    : null
}

if (import.meta.main) {
  const transcriptFlag = process.argv.indexOf('--transcript')
  const projectFlag = process.argv.indexOf('--project')
  const status = await readActiveSessionStatus({
    transcriptPath: transcriptFlag >= 0 ? process.argv[transcriptFlag + 1] : undefined,
    projectRoot: projectFlag >= 0 ? process.argv[projectFlag + 1] : undefined,
  })
  console.log(
    JSON.stringify(
      status ?? { available: false, observedAt: null, context: null, rateLimits: null },
    ),
  )
}
