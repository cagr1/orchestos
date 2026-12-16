/**
 * src/config/load.ts
 *
 * Loads orchestos.config.yaml with a 3-tier fallback chain:
 *   1. <projectPath>/orchestos.config.yaml
 *   2. ~/.orchestos/config.yaml
 *   3. DEFAULT_CONFIG (hardcoded defaults — always works, no file needed)
 *
 * Returns a fully resolved OrcheConfig — callers never deal with missing fields.
 */

import { existsSync, readFileSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import { parse } from 'yaml'
import {
  BUILTIN_ROLE_AGENTS,
  MaxIterationsSchema,
  TimeoutMsSchema,
} from '../boundary/config-limits.ts'
import { check } from '../boundary/index.ts'
import { autoRoute } from '../router/auto-route.ts'
import {
  resolveProjectAgentRule,
  taskAgentIds,
  taskFieldsFromRule,
} from '../router/engine-cascade.ts'
import { lastKnownCliHealth, readCliHealth } from '../run/executors/cli-health.ts'
import { allClis, configuredClis, detectInstalledClis } from '../run/executors/cli-registry.ts'
import type { Task } from '../tasks/schema.ts'
import { orchestosDir } from './orchestos-home.ts'
import {
  type AgentChoice,
  DEFAULT_CONFIG,
  isRoleColorId,
  type OrcheConfig,
  parseRoleValue,
  ROLE_NAMES,
  type RoleAssignment,
  type RoleName,
  type TaskAgentRule,
} from './schema.ts'

/** Agents supported by task routing, including local and API execution. */
export function agentChoices(): AgentChoice[] {
  return taskAgentIds()
}

export function isAgentChoice(value: unknown): value is AgentChoice {
  return typeof value === 'string' && agentChoices().includes(value)
}

/**
 * Load and merge config from project → global → defaults.
 * Never throws — worst case returns DEFAULT_CONFIG.
 */
export function loadOrcheConfig(projectPath?: string): OrcheConfig {
  const projectFile = projectPath ? join(projectPath, 'orchestos.config.yaml') : undefined
  const globalRaw = readRawConfig(join(orchestosDir(), 'config.yaml'))
  const projectRaw = projectFile ? readRawConfig(projectFile) : undefined
  if (projectRaw && projectRaw.clis !== undefined)
    console.error('[config] ignorando clis del proyecto: solo se permite config global')
  const merged = mergeRawConfigs(globalRaw, projectRaw)
  if (!merged) return { ...DEFAULT_CONFIG, clis: configuredClis() }
  return { ...mergeWithDefaults(merged), clis: configuredClis() }
}

function readRawConfig(path: string): Record<string, unknown> | undefined {
  if (!existsSync(path)) return undefined
  try {
    const raw = parse(readFileSync(path, 'utf8')) as unknown
    return raw && typeof raw === 'object' && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : undefined
  } catch {
    return undefined // malformed YAML → treated as absent
  }
}

function plainObject(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

/** Project values override the global ones per field; `roles` and `models` merge per key. */
function mergeRawConfigs(
  globalRaw: Record<string, unknown> | undefined,
  projectRaw: Record<string, unknown> | undefined,
): Record<string, unknown> | undefined {
  if (!globalRaw) return projectRaw && withoutClis(projectRaw)
  if (!projectRaw) return globalRaw
  const merged: Record<string, unknown> = { ...globalRaw }
  for (const [key, value] of Object.entries(withoutClis(projectRaw))) {
    if (key === 'roles' || key === 'models') continue
    if (value !== undefined && value !== null) merged[key] = value
  }
  // `roles.<name>: null` en el proyecto desasigna el rol heredado.
  merged.roles = { ...plainObject(globalRaw.roles), ...plainObject(projectRaw.roles) }
  merged.models = { ...plainObject(globalRaw.models), ...plainObject(projectRaw.models) }
  return merged
}

function withoutClis(raw: Record<string, unknown>): Record<string, unknown> {
  const { clis: _clis, ...rest } = raw
  return rest
}

function mergeWithDefaults(raw: Record<string, unknown>): OrcheConfig {
  const models = (raw.models ?? {}) as Record<string, unknown>
  const d = DEFAULT_CONFIG.models

  return {
    config_version: typeof raw.config_version === 'number' ? raw.config_version : 1,
    roles: resolveRoles(raw),
    models: {
      ...(models.planner !== undefined
        ? { planner: parseRoleValue(models.planner, { provider: '', model: '' }) }
        : {}),
      ...(models.executor_heavy !== undefined
        ? { executor_heavy: parseRoleValue(models.executor_heavy, { provider: '', model: '' }) }
        : {}),
      ...(models.executor_light !== undefined
        ? { executor_light: parseRoleValue(models.executor_light, { provider: '', model: '' }) }
        : {}),
      ...(models.default !== undefined
        ? { default: parseRoleValue(models.default, { provider: '', model: '' }) }
        : {}),
      // qa has no default fallback — absence means "not configured", resolved at call time (harness.ts F2.2)
      qa:
        models.qa !== undefined
          ? parseRoleValue(models.qa, d.default ?? { provider: '', model: '' })
          : undefined,
    },
    // CC.D1 (2026-08-17) — `agent`/`apiMode` reemplazan a `executor_mode`/`executorEngine`
    // (dos campos que eran el mismo concepto con nombres distintos para sus valores CLI —
    // ver schema.ts). Configs existentes con los nombres viejos se migran en memoria acá,
    // sin reescribir el archivo — la próxima vez que Settings guarde, se persiste con el
    // nombre nuevo y el viejo queda huérfano en el YAML (inofensivo, ya no se lee).
    agent: resolveAgent(raw),
    taskAgentRules: parseTaskAgentRules(raw.taskAgentRules),
    apiMode: resolveApiMode(raw),
    agentic: parseAgenticConfig(raw.agentic),
    external: parseExternalConfig(raw.external),
    sandbox: parseSandboxConfig(raw.sandbox),
    permissionMode: raw.permissionMode === 'manual' ? 'manual' : undefined,
    roleChoice: raw.roleChoice === 'solo' || raw.roleChoice === 'team' ? raw.roleChoice : undefined,
  }
}

function parseSandboxConfig(value: unknown): OrcheConfig['sandbox'] {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  const derivedFiles = (value as Record<string, unknown>).derivedFiles
  if (!Array.isArray(derivedFiles) || !derivedFiles.every((path) => typeof path === 'string'))
    return undefined
  return {
    derivedFiles: derivedFiles.flatMap((entry) => {
      const path = entry.startsWith('./') ? entry.slice(2) : entry
      const segments = path.split('/')
      if (
        !path ||
        path === '.' ||
        path.endsWith('/') ||
        path.includes('\\') ||
        isAbsolute(path) ||
        segments.some((segment) => !segment || segment === '.' || segment === '..')
      )
        return []
      return [path]
    }),
  }
}

function resolveRoles(raw: Record<string, unknown>): Partial<Record<RoleName, RoleAssignment>> {
  const result: Partial<Record<RoleName, RoleAssignment>> = {}
  const explicit =
    raw.roles && typeof raw.roles === 'object' && !Array.isArray(raw.roles)
      ? (raw.roles as Record<string, unknown>)
      : {}
  const legacy = (raw.models && typeof raw.models === 'object' ? raw.models : {}) as Record<
    string,
    unknown
  >
  const sources: Partial<Record<RoleName, string>> = {
    orchestrator: 'planner',
    executor: 'executor_heavy',
    reviewer: 'qa',
  }
  const allowedAgents = [...BUILTIN_ROLE_AGENTS, ...configuredClis().map((cli) => cli.id)]
  for (const name of ROLE_NAMES) {
    if (Object.hasOwn(explicit, name)) {
      const value = explicit[name]
      if (value === null) continue // null desasigna también los roles migrables desde models.
      const obj =
        value && typeof value === 'object' && !Array.isArray(value)
          ? (value as Record<string, unknown>)
          : {}
      if (
        typeof obj.agent !== 'string' ||
        !obj.agent.trim() ||
        typeof obj.model !== 'string' ||
        // Modelo vacío = default del CLI; solo un modelo API es obligatorio.
        (obj.agent === 'api' && !obj.model.trim())
      ) {
        warnIgnored(`roles.${name}`, value, ['{ agent, model }'])
        continue
      }
      if (!allowedAgents.includes(obj.agent)) {
        warnIgnored(`roles.${name}`, obj.agent, allowedAgents)
        continue
      }
      const assignment: RoleAssignment = {
        agent: obj.agent as RoleAssignment['agent'],
        model: obj.model.trim(),
      }
      if (typeof obj.effort === 'string' && obj.effort.trim()) assignment.effort = obj.effort.trim()
      if (typeof obj.provider === 'string' && obj.provider.trim())
        assignment.provider = obj.provider.trim()
      if (isRoleColorId(obj.color)) assignment.color = obj.color
      result[name] = assignment
      continue
    }
    const from = sources[name]
    if (!from || legacy[from] === undefined) continue
    // Los nombres legacy de CLI no traducen un modelo API viejo a un modelo CLI.
    if (name === 'executor' && allClis().some((cli) => cli.id === resolveAgent(raw))) continue
    const parsed = parseRoleValue(legacy[from], { provider: '', model: '' })
    if (!parsed.model.trim()) continue
    result[name] = { agent: 'api', model: parsed.model, provider: parsed.provider }
  }
  return result
}

export class RoleUnassignedError extends Error {
  constructor(role: RoleName, message?: string) {
    super(
      message ??
        `${role.charAt(0).toUpperCase()}${role.slice(1)} role is unassigned — assign it in Settings → Model routing`,
    )
    this.name = 'RoleUnassignedError'
  }
}

export const NO_AGENT_CLI_MESSAGE =
  'No agent CLI found — install one or assign a model in Settings → Model routing'

/** Sondea la salud de los CLI si nunca se midió: `defaultCliAssignment` es síncrono y solo lee la caché. */
export async function primeCliHealth(): Promise<void> {
  if (lastKnownCliHealth().size === 0) await readCliHealth().catch(() => [])
}

/**
 * Primer CLI instalado y con sesión, en el orden de `cli-registry`. Sin modelo: cada CLI usa el suyo.
 * `health` es la última medición conocida; un CLI sin medición no es elegible (`primeCliHealth` la hace antes).
 */
export function defaultCliAssignment(
  deps: {
    detect?: () => { id: string; installed: boolean }[]
    health?: () => ReadonlyMap<string, { functional: boolean }>
  } = {},
): RoleAssignment | undefined {
  const health = (deps.health ?? lastKnownCliHealth)()
  const cli = (deps.detect ?? detectInstalledClis)().find(
    (entry) => entry.installed && health.get(entry.id)?.functional === true,
  )
  return cli ? { agent: cli.id, model: '' } : undefined
}

/** Proyecto → global (ya fusionados en `cfg`) → `fallback` → CLI por defecto; sin nada, el rol sigue sin asignar. */
export function resolveRole(
  cfg: OrcheConfig,
  role: RoleName,
  fallback?: RoleAssignment,
  deps?: Parameters<typeof defaultCliAssignment>[0],
): RoleAssignment {
  const assignment = cfg.roles[role] ?? fallback ?? defaultCliAssignment(deps)
  if (!assignment) throw new RoleUnassignedError(role, NO_AGENT_CLI_MESSAGE)
  return assignment
}

/**
 * Una tarea pedida desde el chat se crea sin roles asignados: quien no tiene rol usa el agente del chat o el CLI por
 * defecto. Solo bloquea una regla `taskAgentRules` inválida o un proyecto sin git cuyo agente exige copia aislada.
 * `null` = se puede crear.
 */
export function taskCreationBlocker(
  cfg: OrcheConfig,
  outputs: string[] = [],
  options: { isGitRepo: boolean; chatAgent?: string } = { isGitRepo: true },
): string | null {
  const rule = resolveProjectAgentRule(cfg.taskAgentRules, { output: outputs })
  const fields = rule ? taskFieldsFromRule(rule, cfg) : {}
  if ('error' in fields) return fields.error
  const agent =
    autoRoute({ ...fields } as Task, cfg)?.agent ??
    cfg.roles.executor?.agent ??
    options.chatAgent ??
    defaultCliAssignment()?.agent
  if (!options.isGitRepo && agent && agent !== 'api' && agent !== 'local')
    return `This project is not a git repository, and the ${agent} agent runs tasks only in an isolated git copy. Click "Initialize git" in the chat, or run git init and make a first commit, then ask again.`
  return null
}

/** Avisa en vez de descartar en silencio — un typo no debe cambiar el agente sin decirlo. */
function warnIgnored(field: string, value: unknown, allowed: readonly string[]): void {
  console.error(
    `[config] ignorando ${field}: '${String(value)}' no es un valor válido — ` +
      `se usará el default. Valores permitidos: ${allowed.join(', ')}.`,
  )
}

// CC.D1 — mapeo de migración desde los dos campos viejos. `executor_mode` tenía prioridad
// sobre `executorEngine` en la precedencia de BB.1 (task.engine → executor_mode →
// executorEngine) — se conserva ese orden acá: si ambos están presentes en un YAML viejo,
// gana lo que vendría de executor_mode.
const LEGACY_EXECUTOR_MODE_TO_AGENT: Record<string, AgentChoice> = {
  'cli-claude': 'claude',
  'cli-opencode': 'opencode',
  'cli-codex': 'codex',
  local: 'local',
  api: 'api',
}
const LEGACY_EXECUTOR_ENGINE_TO_AGENT: Record<string, AgentChoice> = {
  external: 'claude',
  opencode: 'opencode',
  codex: 'codex',
}

function resolveAgent(raw: Record<string, unknown>): AgentChoice | undefined {
  if (raw.agent !== undefined && raw.agent !== null) {
    if (isAgentChoice(raw.agent)) return raw.agent
    warnIgnored('agent', raw.agent, agentChoices())
    return undefined
  }
  if (typeof raw.executor_mode === 'string' && raw.executor_mode in LEGACY_EXECUTOR_MODE_TO_AGENT) {
    return LEGACY_EXECUTOR_MODE_TO_AGENT[raw.executor_mode]
  }
  if (
    typeof raw.executorEngine === 'string' &&
    raw.executorEngine in LEGACY_EXECUTOR_ENGINE_TO_AGENT
  ) {
    return LEGACY_EXECUTOR_ENGINE_TO_AGENT[raw.executorEngine]
  }
  return undefined
}

// I.3 — igual criterio defensivo que el resto de este archivo: una entrada mal
// formada se descarta con aviso (nunca rompe la carga del config entero), y
// nunca infiere un `agent` inválido a partir de basura en el YAML.
function parseTaskAgentRules(v: unknown): TaskAgentRule[] | undefined {
  if (!Array.isArray(v) || v.length === 0) return undefined
  const rules: TaskAgentRule[] = []
  for (const entry of v) {
    if (typeof entry !== 'object' || entry === null) {
      warnIgnored('taskAgentRules[]', entry, ['{ match, agent }'])
      continue
    }
    const obj = entry as Record<string, unknown>
    if (!isAgentChoice(obj.agent)) {
      warnIgnored('taskAgentRules[].agent', obj.agent, agentChoices())
      continue
    }
    const matchRaw = obj.match
    if (typeof matchRaw !== 'object' || matchRaw === null) {
      warnIgnored('taskAgentRules[].match', matchRaw, ['{ output?, skill? }'])
      continue
    }
    const matchObj = matchRaw as Record<string, unknown>
    const output = Array.isArray(matchObj.output)
      ? matchObj.output.filter((x): x is string => typeof x === 'string')
      : undefined
    const skill = typeof matchObj.skill === 'string' ? matchObj.skill : undefined
    if (!output?.length && !skill) {
      warnIgnored('taskAgentRules[].match', matchRaw, ['{ output: string[] }', '{ skill: string }'])
      continue
    }
    rules.push({
      match: { output, skill },
      agent: obj.agent,
      // Modelo vacío = default del CLI; solo un agente API exige modelo.
      model:
        typeof obj.model === 'string' && (obj.model.trim() || obj.agent !== 'api')
          ? obj.model.trim()
          : undefined,
      cli_effort: typeof obj.cli_effort === 'string' ? obj.cli_effort : undefined,
    })
  }
  return rules.length ? rules : undefined
}

function resolveApiMode(raw: Record<string, unknown>): 'single-shot' | 'agentic' | undefined {
  if (raw.apiMode === 'single-shot' || raw.apiMode === 'agentic') return raw.apiMode
  // Legacy: executorEngine solo migra a apiMode cuando tenía uno de estos 2 valores —
  // los valores CLI (external/opencode/codex) ya se migraron a `agent` arriba.
  if (raw.executorEngine === 'single-shot' || raw.executorEngine === 'agentic')
    return raw.executorEngine
  return undefined
}

function parseAgenticConfig(v: unknown): { maxIterations?: number } | undefined {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return undefined
  const obj = v as Record<string, unknown>
  if (obj.maxIterations === undefined) return {}
  const result = check(MaxIterationsSchema, obj.maxIterations)
  if (!result.ok) warnIgnored('agentic.maxIterations', obj.maxIterations, ['entero entre 1 y 100'])
  return { maxIterations: result.ok ? result.data : undefined }
}

// B.2 — mirror of parseAgenticConfig. Mismo principio: cualquier tipo incorrecto → undefined, sin throw,
// para que una config mal escrita no rompa el proyecto entero — el engine cae a su default interno.
function parseExternalConfig(v: unknown): { timeoutMs?: number } | undefined {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return undefined
  const obj = v as Record<string, unknown>
  if (obj.timeoutMs === undefined) return {}
  const result = check(TimeoutMsSchema, obj.timeoutMs)
  if (!result.ok)
    warnIgnored('external.timeoutMs', obj.timeoutMs, ['entero entre 60000 y 86400000'])
  return { timeoutMs: result.ok ? result.data : undefined }
}

/**
 * Generate a starter orchestos.config.yaml content string.
 */
export function scaffoldConfigYaml(): string {
  return `# orchestos.config.yaml
# Model routing configuration for this project.
# Each role maps to a provider/model pair.
# Format: "provider/model-id" or an object with provider + model fields.
# Docs: https://github.com/cagr1/orchestos

config_version: 1

models:
  # Planning tasks (architect, design, scaffold)
  planner:
    provider: openrouter
    model: deepseek/deepseek-v4-flash

  # Heavy execution tasks (fix bugs, implement features, refactor)
  executor_heavy:
    provider: openrouter
    model: deepseek/deepseek-v4-flash

  # Light execution tasks (docs, comments, small edits)
  executor_light:
    provider: openrouter
    model: deepseek/deepseek-v4-flash

  # Fallback for unclassified tasks
  default:
    provider: openrouter
    model: deepseek/deepseek-v4-flash

  # Optional: QA judge model (must differ from the executor — see docs)
  # qa:
  #   provider: anthropic
  #   model: claude-haiku-4-5

# Model routing por rol (MR.1); sin asignaciones por defecto.
# roles:
#   orchestrator: { agent: claude, model: claude-sonnet-4-5, effort: medium }
#   executor: { agent: codex, model: gpt-6-luna, effort: medium }
#   reviewer: { agent: api, model: openai/gpt-4.1, provider: openrouter }
#   auxiliary: { agent: opencode, model: anthropic/claude-sonnet-4-5 }

# Optional: I.3 — qué agente/CLI corre cada tarea, por proyecto (no por chat).
# Precedencia: taskAgentRules > agent (arriba) > cascada automática. Primera
# regla que matchea gana; output (glob) tiene prioridad sobre skill.
# taskAgentRules:
#   - match: { output: ["apps/api/**"] }
#     agent: codex
#   - match: { skill: "frontend-design" }
#     agent: claude
#     model: claude-sonnet-4-5
#     cli_effort: high

# Examples:
#   planner:        "anthropic/claude-opus-4-7"
#   executor_heavy: "openai/gpt-4o"
#   executor_light: "openrouter/deepseek/deepseek-v3"
#   executor_heavy: codex   # uses Codex CLI (requires OS_ENABLE_EXEC_CODEX=1)
`
}
