/**
 * scripts/context-adapters.ts — H.7.2b
 *
 * Registro extensible de adaptadores de presupuesto de contexto, uno por CLI
 * agente. Reemplaza el camino único de H.7.1, que estaba atado al formato de
 * transcript de Claude Code.
 *
 * Regla que obliga esta forma (Carlos, 2026-09-03): *"las soluciones no las
 * hacemos una por modelo sino para los LLMs que vengan"*. Agregar un CLI nuevo
 * debe ser **una entrada de datos** en `DEFAULT_ADAPTERS`, no código nuevo
 * regado por el repo — mismo patrón que el registro de detección de binarios
 * (G.4.2) y que `CLI_EFFORT_LEVELS` (H.8.1).
 *
 * La detección es por **contenido** del transcript, no por su ruta: `read()`
 * devuelve `null` cuando el archivo no tiene la forma que ese CLI escribe, y
 * `readContextBudget()` se queda con el primer adaptador que responde. Elegir
 * por ruta sería frágil — las rutas cambian entre versiones y sistemas.
 *
 * Los dos adaptadores calculan de forma **distinta** y devuelven lo **mismo**;
 * ahí está el valor del registro:
 *   - `claude`: suma `input + cache_creation + cache_read` del último evento con
 *     `message.usage`; la ventana sale del catálogo y de la configuración de
 *     Claude Code, porque su transcript no la trae.
 *   - `codex`:  lee `payload.info.last_token_usage.total_tokens` y la ventana
 *     publicada en `payload.info.model_context_window`, del propio transcript.
 */
import { Database } from 'bun:sqlite'
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { claudeEffectiveWindow } from '../src/run/executors/claude-window.ts'
import {
  type BudgetThresholds,
  budgetStatus,
  contextWindowFor,
  DEFAULT_BUDGET_THRESHOLDS,
  readTranscriptUsage,
} from './context-budget.ts'

export interface ContextReading {
  /** Tokens que ocupan la ventana ahora mismo. */
  used: number
  /** Tamaño de la ventana del modelo en curso. */
  window: number
  /** Identificador del modelo tal como lo escribe el CLI; `null` si no lo publica. */
  model: string | null
}

/** Una ventana de cupo publicada por el CLI. `usedPct` nunca significa contexto. */
export interface RateLimitWindow {
  /** Identificador estable dentro del adaptador (`primary`, `secondary`, etc.). */
  id: string
  /** Porcentaje consumido de esta ventana, entre 0 y 100. */
  usedPct: number
  /** Duración publicada por el CLI; `null` cuando no la informa. */
  windowMinutes: number | null
  /** Epoch Unix en segundos; `null` cuando el CLI no publica el reset. */
  resetsAt: number | null
  observedAt?: string
  /** Complemento de usedPct, como lo presenta la UI oficial del CLI. */
  remainingPct?: number
}

export interface ResetCredits {
  available: number
  nextExpiresAt: number | null
}

export interface CodexRateLimits {
  windows: RateLimitWindow[]
  resetCredits: ResetCredits | null
}

export function parseCodexResetCredits(value: unknown): ResetCredits | null {
  const field = objectAt({ value }, 'value')
  if (!field || !Array.isArray(field.credits)) return null
  const credits = field.credits.map((credit) => objectAt({ credit }, 'credit'))
  if (credits.some((credit) => !credit || typeof credit.status !== 'string')) return null
  const availableCredits = credits.filter((credit) => credit?.status === 'available')
  const count = field.availableCount
  if (count !== undefined && (typeof count !== 'number' || !Number.isInteger(count) || count < 0))
    return null
  const expirations: number[] = []
  for (const credit of availableCredits) {
    if (credit?.expiresAt == null) continue
    const expiresAt = nonNegativeNumber(credit.expiresAt)
    if (expiresAt === null) return null
    expirations.push(expiresAt)
  }
  return {
    available: count === undefined ? availableCredits.length : (count as number),
    nextExpiresAt: expirations.length > 0 ? Math.min(...expirations) : null,
  }
}

export interface ContextAdapter {
  /** Identificador del CLI; viaja al resultado como `source`. */
  id: string
  /**
   * Umbrales como **dato del adaptador**, no constantes globales: un CLI con
   * otra ventana o distinto comportamiento de compactación trae los suyos.
   */
  thresholds: BudgetThresholds
  /** `null` cuando el transcript no tiene la forma que escribe este CLI. */
  read(transcriptPath: string): Promise<ContextReading | null>
  /**
   * Ventanas de cupo de la cuenta. Es opcional porque algunos CLIs solo publican
   * contexto. Ausencia no equivale a 0%: los consumidores deben mostrar "no disponible".
   */
  readRateLimits?(transcriptPath: string): Promise<RateLimitWindow[]>
}

export interface ContextBudget extends ContextReading {
  pct: number
  level: 'ok' | 'warn' | 'critical'
  /** `id` del adaptador que produjo el número. */
  source: string
}

export interface SessionMetrics {
  context: ContextBudget
  /** `null` si el adaptador no publica cupo; nunca se inventa un cero. */
  rateLimits: {
    source: string
    windows: RateLimitWindow[]
    resetCredits?: ResetCredits | null
  } | null
}

/**
 * Umbrales por defecto (Carlos, 2026-09-03): avisar al 60% y escalar al 65%.
 * El 65% reemplaza al 75% original porque el autocompact de Claude Code
 * dispara a ~78% y `autoCompact: false` es ignorado en la práctica
 * (anthropics/claude-code#18264): el margen tiene que absorber un turno pesado
 * entero, o el aviso llega después de la compactación que existe para evitar.
 */
export const DEFAULT_THRESHOLDS: BudgetThresholds = DEFAULT_BUDGET_THRESHOLDS

/**
 * Claude Code — el transcript no publica la ventana, así que se resuelve por
 * catálogo. Es el código de H.7.1, movido detrás de la interfaz del registro.
 *
 * El puente por statusline (Claude Code sí entrega `used_percentage` ya
 * calculado ahí) se evaluó y se **descartó**: el slot `statusLine` de esta
 * máquina está ocupado por software de terceros, y además solo existe en
 * Claude Code — justo el atajo por-proveedor que este registro evita. Detalle
 * y evidencia en PLAN.md § H.7.2b, alcance 2.
 */
export const claudeAdapter: ContextAdapter = {
  id: 'claude',
  thresholds: DEFAULT_THRESHOLDS,
  async read(transcriptPath) {
    const usage = readTranscriptUsage(transcriptPath)
    if (!usage) return null
    const window = await contextWindowFor(usage.model)
    // Sin ventana publicada no se avisa: un porcentaje sobre una ventana
    // inventada es peor que el silencio (mismo criterio que H.7.1).
    if (!window) return null
    return {
      used: usage.used,
      window: claudeEffectiveWindow(usage.model ?? '', window, {
        projectRoot: usage.cwd ?? process.cwd(),
      }),
      model: usage.model,
    }
  },
}

/**
 * Codex CLI — contrato verificado en vivo sobre
 * `~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl` (2026-09-03).
 *
 * El evento es `payload.type === 'token_count'`; el campo que ocupa la ventana
 * es `info.last_token_usage.total_tokens`. **No** `total_token_usage`: ese es
 * el acumulado de la sesión entera (5.847.113 tokens medidos contra una
 * ventana de 258.400, 22× de más) y usarlo daría un porcentaje absurdo.
 * `openai/codex#17618` menciona `token_count`, pero ese es el nombre del
 * evento, no el del campo.
 */
export const codexAdapter: ContextAdapter = {
  id: 'codex',
  thresholds: DEFAULT_THRESHOLDS,
  async read(transcriptPath) {
    let latest: ContextReading | null = null
    for (const line of readFileSync(transcriptPath, 'utf-8').split('\n')) {
      if (line.trim() === '') continue
      let parsed: unknown
      try {
        parsed = JSON.parse(line)
      } catch {
        // Codex también puede dejar la última línea a medio escribir.
        continue
      }
      const payload = objectAt(parsed, 'payload')
      if (payload?.type !== 'token_count') continue
      const info = objectAt(payload, 'info')
      const used = positiveNumber(objectAt(info, 'last_token_usage')?.total_tokens)
      const window = positiveNumber(info?.model_context_window)
      if (used === null || window === null) continue
      latest = { used, window, model: stringAt(payload, 'model') }
    }
    return latest
  },
  async readRateLimits(transcriptPath) {
    let latest: RateLimitWindow[] = []
    for (const line of readFileSync(transcriptPath, 'utf-8').split('\n')) {
      if (line.trim() === '') continue
      let parsed: unknown
      try {
        parsed = JSON.parse(line)
      } catch {
        continue
      }
      const payload = objectAt(parsed, 'payload')
      if (payload?.type !== 'token_count') continue
      const limits = objectAt(payload, 'rate_limits')
      if (!limits) continue
      latest = ['primary', 'secondary'].flatMap((id) => {
        const window = objectAt(limits, id)
        const usedPct = percentage(window?.used_percent)
        if (!window || usedPct === null) return []
        return [
          {
            id,
            usedPct,
            windowMinutes: positiveNumber(window.window_minutes),
            resetsAt: positiveNumber(window.resets_at),
            remainingPct: 100 - usedPct,
          },
        ]
      })
    }
    return latest
  },
}

/** OpenCode — el uso de la conversación se guarda en su base de datos SQLite local. */
export function createOpencodeAdapter(options: {
  dbPath: string
  catalogPath: string
}): ContextAdapter {
  return {
    id: 'opencode',
    thresholds: DEFAULT_THRESHOLDS,
    async read(transcriptPath) {
      const prefix = 'opencode-session:'
      if (!transcriptPath.startsWith(prefix)) return null
      const sessionId = transcriptPath.slice(prefix.length)
      if (!sessionId || !existsSync(options.dbPath) || !existsSync(options.catalogPath)) return null

      let db: Database | null = null
      try {
        db = new Database(options.dbPath, { readonly: true })
        const row = db
          .query(
            `SELECT message.data AS data
             FROM message
             JOIN session ON session.id = message.session_id
             WHERE session.id = ? AND json_extract(message.data, '$.role') = 'assistant'
             ORDER BY COALESCE(json_extract(message.data, '$.time.created'), message.rowid) DESC`,
          )
          .all(sessionId) as { data: string }[]

        let latest: Record<string, unknown> | null = null
        let latestUsed = 0
        for (const candidate of row) {
          let data: unknown
          try {
            data = JSON.parse(candidate.data)
          } catch {
            continue
          }
          if (!isRecord(data) || !isRecord(data.tokens)) continue
          const tokens = data.tokens
          const input = nonNegativeNumber(tokens.input)
          const cache = isRecord(tokens.cache) ? tokens.cache : {}
          const cacheRead = nonNegativeNumber(cache.read)
          const cacheWrite = nonNegativeNumber(cache.write)
          if (input === null || cacheRead === null || cacheWrite === null) continue
          const used = input + cacheRead + cacheWrite
          if (used <= 0) continue
          latest = data
          latestUsed = used
          break
        }
        if (!latest || typeof latest.providerID !== 'string') return null
        const modelID = latest.modelID
        if (typeof modelID !== 'string') return null
        let catalog: unknown
        try {
          catalog = JSON.parse(readFileSync(options.catalogPath, 'utf8'))
        } catch {
          return null
        }
        const model = objectAt(objectAt(catalog, latest.providerID)?.models ?? null, modelID)
        const limit = objectAt(model, 'limit')
        const window = positiveNumber(limit?.context)
        if (!window) return null
        return { used: latestUsed, window, model: `${latest.providerID}/${modelID}` }
      } catch {
        return null
      } finally {
        db?.close()
      }
    },
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function nonNegativeNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null
}

const opencodeHome = homedir()
export const opencodeAdapter = createOpencodeAdapter({
  dbPath: join(
    process.env.XDG_DATA_HOME ?? join(opencodeHome, '.local', 'share'),
    'opencode',
    'opencode.db',
  ),
  catalogPath: join(
    process.env.XDG_CACHE_HOME ?? join(opencodeHome, '.cache'),
    'opencode',
    'models.json',
  ),
})

/**
 * Lee los cupos actuales del app-server oficial de Codex.
 *
 * El proceso y sus argumentos son constantes: nunca se interpola entrada del
 * usuario. La salida se limita a la primera respuesta válida y el timeout mata
 * el proceso para que el dashboard no quede esperando a un daemon persistente.
 */
export async function readCodexRateLimitsLive(
  options: { binary?: string; timeoutMs?: number } = {},
): Promise<CodexRateLimits> {
  const binary = options.binary ?? 'codex'
  const timeoutMs = options.timeoutMs ?? CODEX_RATE_LIMITS_TIMEOUT_MS
  const startedAt = Date.now()
  let processHandle: ReturnType<typeof Bun.spawn> | null = null
  try {
    // CLI.3: mismos flags que CODEX_LEAN_ARGS (src/run/executors/codex.ts); el script no importa de src/.
    const lean = ['-c', 'features.plugins=false', '-c', 'features.remote_plugin=false']
    processHandle = Bun.spawn([binary, 'app-server', ...lean], {
      stdin: 'pipe',
      stdout: 'pipe',
      stderr: 'ignore',
    })
    const request = (id: number, method: string, params?: Record<string, unknown>) =>
      `${JSON.stringify({ jsonrpc: '2.0', id, method, ...(params ? { params } : {}) })}\n`
    const stdin = processHandle.stdin as Bun.FileSink
    const stdout = processHandle.stdout as ReadableStream<Uint8Array>
    await stdin.write(
      request(1, 'initialize', {
        clientInfo: { name: 'orchestos-dashboard', title: 'OrchestOS', version: '0.12.0' },
        capabilities: {},
      }),
    )
    await stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'initialized', params: {} })}\n`)
    await stdin.write(request(2, 'account/rateLimits/read'))

    const reader = stdout.getReader()
    const deadline = Date.now() + timeoutMs
    let buffer = ''
    while (Date.now() < deadline) {
      const remaining = Math.max(1, deadline - Date.now())
      let timer: ReturnType<typeof setTimeout> | undefined
      const next = await Promise.race([
        reader.read(),
        new Promise<ReadableStreamReadResult<Uint8Array> | null>((resolve) => {
          timer = setTimeout(() => resolve(null), remaining)
        }),
      ]).finally(() => clearTimeout(timer))
      if (!next || next.done) break
      buffer += new TextDecoder().decode(next.value)
      const lines = buffer.split('\n')
      buffer = lines.pop() ?? ''
      for (const line of lines) {
        let parsed: unknown
        try {
          parsed = JSON.parse(line)
        } catch {
          continue
        }
        const result = objectAt(parsed, 'result')
        const limits = objectAt(result, 'rateLimits') ?? objectAt(result, 'rate_limits')
        if (!limits) continue
        const windows = ['primary', 'secondary'].flatMap((id) => {
          const window = objectAt(limits, id)
          const usedPct = percentage(window?.usedPercent ?? window?.used_percent)
          if (!window || usedPct === null) return []
          return [
            {
              id,
              usedPct,
              remainingPct: 100 - usedPct,
              windowMinutes: positiveNumber(window.windowDurationMins ?? window.window_minutes),
              resetsAt: positiveNumber(window.resetsAt ?? window.resets_at),
            },
          ]
        })
        return { windows, resetCredits: parseCodexResetCredits(result?.rateLimitResetCredits) }
      }
    }
  } catch {
    // El log único de fallo se emite después de cerrar el proceso.
  } finally {
    try {
      processHandle?.kill()
    } catch {
      /* proceso ya terminado */
    }
  }
  console.error(
    `[rate-limits] codex app-server sin respuesta de account/rateLimits/read tras ${Date.now() - startedAt} ms (tope ${timeoutMs} ms)`,
  )
  return { windows: [], resetCredits: null }
}

export const CODEX_RATE_LIMITS_TIMEOUT_MS = 8_000

/** Agregar un CLI nuevo es agregar una entrada acá, no escribir un camino nuevo. */
export const DEFAULT_ADAPTERS: ContextAdapter[] = [claudeAdapter, codexAdapter, opencodeAdapter]

/**
 * Primer adaptador que reconoce el transcript gana. `null` si ninguno lo
 * reconoce o si el archivo no se puede leer: el llamador **falla abierto** —
 * un hook que rompe el turno es peor que un hook que no avisa.
 */
export async function readContextBudget(
  transcriptPath: string,
  adapters: ContextAdapter[] = DEFAULT_ADAPTERS,
): Promise<ContextBudget | null> {
  return (await readSessionMetrics(transcriptPath, adapters))?.context ?? null
}

/**
 * Contrato H.7.5: contexto de sesión y cupo de cuenta viajan separados aunque
 * provengan del mismo adaptador. Agregar un CLI no cambia endpoint ni UI.
 */
export async function readSessionMetrics(
  transcriptPath: string,
  adapters: ContextAdapter[] = DEFAULT_ADAPTERS,
): Promise<SessionMetrics | null> {
  for (const adapter of adapters) {
    let reading: ContextReading | null
    try {
      reading = await adapter.read(transcriptPath)
    } catch {
      continue
    }
    if (!reading) continue
    const status = budgetStatus({
      used: reading.used,
      window: reading.window,
      thresholds: adapter.thresholds ?? DEFAULT_BUDGET_THRESHOLDS,
    })
    let windows: RateLimitWindow[] = []
    try {
      windows = (await adapter.readRateLimits?.(transcriptPath)) ?? []
    } catch {
      // Un cupo ilegible no invalida una lectura de contexto correcta.
    }
    return {
      context: { ...reading, pct: status.pct, level: status.level, source: adapter.id },
      rateLimits: windows.length > 0 ? { source: adapter.id, windows } : null,
    }
  }
  return null
}

function objectAt(value: unknown, key: string): Record<string, unknown> | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
  const child = (value as Record<string, unknown>)[key]
  if (typeof child !== 'object' || child === null || Array.isArray(child)) return null
  return child as Record<string, unknown>
}

function stringAt(value: Record<string, unknown> | null, key: string): string | null {
  const found = value?.[key]
  return typeof found === 'string' && found.trim() !== '' ? found : null
}

function positiveNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null
}

function percentage(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 100
    ? value
    : null
}
