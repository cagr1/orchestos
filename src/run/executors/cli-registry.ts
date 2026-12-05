/**
 * src/run/executors/cli-registry.ts — G.4.2
 *
 * Detección GENÉRICA de CLIs instalados — registro de datos, no una función
 * `findXBinary()` por cada CLI (corrección de User 2026-07-27: agregar un
 * CLI nuevo debe ser una entrada acá, no código nuevo en otro archivo).
 *
 * Detección es una capa separada de ejecución: un CLI puede aparecer
 * `installed: true` sin tener un `ExecutorEngine` real todavía (Codex hoy,
 * ver PLAN.md § G.4.2b) — `detectInstalledClis()` solo responde "¿está en
 * PATH?", nunca "¿se puede correr una tarea con esto?".
 *
 * `findClaudeBinary()`/`findOpencodeBinary()` (external.ts/opencode.ts) NO
 * se reemplazan por esto — siguen ahí con su mensaje de error específico
 * por engine. Este registro es la capa de detección que alimenta UI/cascada
 * (G.4.3/G.4.4), no el guard interno de cada executor.
 */

import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { parse } from 'yaml'
import { TimeoutMsSchema } from '../../boundary/config-limits.ts'
import { check } from '../../boundary/index.ts'
import { orchestosDir } from '../../config/orchestos-home.ts'
import type { CustomCliConfig } from '../../config/schema.ts'
import { excludeRuntimeArtifacts, ignoreSelf } from '../git-exclude.ts'
import { safeChildEnv } from '../path-policy.ts'
import {
  type CliDiscoveryProbe,
  cliSearchPath,
  systemCliDiscoveryProbe,
  whichCli,
} from './cli-discovery.ts'
import { cliForTaskEngine } from './task-engines.ts'

export type CliReadBoundary =
  // H.9.2 (reabierto 2026-09-06) — `project-root` ya no es una promesa del
  // registro: declara QUÉ mecanismo la sostiene y ese mecanismo se verifica
  // contra el binario instalado antes de spawnear (`readBoundaryFor()` abajo).
  // El cierre anterior daba por buena la frontera por estar escrita acá; las
  // sondas de PLAN.md § R.2-bis mostraron que no existía en ninguna dirección.
  { kind: 'project-root'; mechanism: 'restricted-flag' } | { kind: 'none'; reason: string }

/** AT.20 — cómo se le ofrece a este CLI el servidor MCP de OrchestOS (`create_task`) en el chat. */
export type CliMcpAdapter =
  | { kind: 'claude-mcp-config' }
  | { kind: 'codex-thread-config' }
  | { kind: 'none'; reason: string }

export interface CliDefinition {
  id: string
  binary: string
  label: string
  icon: string
  generic?: boolean
  readBoundary: CliReadBoundary
  subagentBlock: { args: string[] } | 'not-guaranteed'
  mcp: CliMcpAdapter
  quotaSource: boolean
  supportsActionApproval: boolean
  configHome: {
    directory: string
    instructionFile: string
    settingsFile?: string
    envVar?: 'CODEX_HOME'
  }
}

interface ProvisionedCliConfigHome {
  path: string
  settingsPath?: string
  envVar?: 'CODEX_HOME'
}

const GENERATED_INSTRUCTIONS = `# OrchestOS isolated agent home

This file is generated at runtime by OrchestOS for this project.
It contains only project-runtime rules: follow the instructions supplied by OrchestOS for the current project.
Do not load or reference user-level configuration, personal instructions, or private vaults unless the user names those paths in the conversation; user-named paths may be read, never modified.
`

/** Agregar un CLI nuevo = una entrada acá. `kimi` queda sin binario real
 * todavía (solo `Kimi.app`, GUI) — se detecta igual, `installed` da false
 * hasta que exista un binario alcanzable por PATH. */
export const KNOWN_CLIS: CliDefinition[] = [
  {
    id: 'claude',
    quotaSource: true,
    supportsActionApproval: true,
    binary: 'claude',
    label: 'Claude Code',
    icon: 'claude',
    readBoundary: { kind: 'project-root', mechanism: 'restricted-flag' },
    subagentBlock: { args: ['--disallowedTools', 'Agent'] },
    mcp: { kind: 'claude-mcp-config' },
    configHome: {
      directory: 'claude',
      instructionFile: 'CLAUDE.md',
      settingsFile: 'settings.json',
    },
  },
  {
    id: 'codex',
    quotaSource: true,
    supportsActionApproval: true,
    binary: 'codex',
    label: 'Codex',
    icon: 'openai',
    readBoundary: {
      kind: 'none',
      reason: 'Codex no limita la lectura a este proyecto',
    },
    subagentBlock: 'not-guaranteed',
    mcp: { kind: 'codex-thread-config' },
    configHome: { directory: 'codex', instructionFile: 'AGENTS.md', envVar: 'CODEX_HOME' },
  },
  {
    id: 'opencode',
    quotaSource: false,
    supportsActionApproval: true,
    binary: 'opencode',
    label: 'opencode',
    icon: 'opencode',
    readBoundary: {
      kind: 'none',
      reason: 'No hay un contrato verificado de frontera de lectura para este CLI.',
    },
    subagentBlock: 'not-guaranteed',
    mcp: { kind: 'none', reason: 'OpenCode no participa en el chat (sin MCP en chat).' },
    configHome: { directory: 'opencode', instructionFile: 'AGENTS.md' },
  },
  {
    id: 'deepseek',
    quotaSource: false,
    supportsActionApproval: false,
    binary: 'deepseek',
    label: 'DeepSeek',
    icon: 'deepseek',
    readBoundary: {
      kind: 'none',
      reason: 'No hay un contrato verificado de frontera de lectura para este CLI.',
    },
    configHome: { directory: 'deepseek', instructionFile: 'AGENTS.md' },
    mcp: { kind: 'none', reason: 'Sin adaptador MCP verificado para el chat.' },
    subagentBlock: 'not-guaranteed',
  },
  {
    id: 'gemini',
    quotaSource: false,
    supportsActionApproval: false,
    binary: 'gemini',
    label: 'Gemini',
    icon: 'gemini',
    readBoundary: {
      kind: 'none',
      reason: 'No hay un contrato verificado de frontera de lectura para este CLI.',
    },
    configHome: { directory: 'gemini', instructionFile: 'AGENTS.md' },
    mcp: { kind: 'none', reason: 'Sin adaptador MCP verificado para el chat.' },
    subagentBlock: 'not-guaranteed',
  },
  {
    id: 'kimi',
    quotaSource: false,
    supportsActionApproval: false,
    binary: 'kimi',
    label: 'Kimi',
    icon: 'kimi',
    readBoundary: {
      kind: 'none',
      reason: 'No hay un contrato verificado de frontera de lectura para este CLI.',
    },
    configHome: { directory: 'kimi', instructionFile: 'AGENTS.md' },
    mcp: { kind: 'none', reason: 'Sin adaptador MCP verificado para el chat.' },
    subagentBlock: 'not-guaranteed',
  },
  {
    id: 'glm',
    quotaSource: false,
    supportsActionApproval: false,
    binary: 'glm',
    label: 'GLM',
    icon: 'glm',
    readBoundary: {
      kind: 'none',
      reason: 'No hay un contrato verificado de frontera de lectura para este CLI.',
    },
    configHome: { directory: 'glm', instructionFile: 'AGENTS.md' },
    mcp: { kind: 'none', reason: 'Sin adaptador MCP verificado para el chat.' },
    subagentBlock: 'not-guaranteed',
  },
]

/** Read afresh: project YAML can never contribute executable declarations. */
export function configuredClis(directory = orchestosDir()): CustomCliConfig[] {
  const path = join(directory, 'config.yaml')
  if (!existsSync(path)) return []
  let raw: unknown
  try {
    raw = parse(readFileSync(path, 'utf8'))?.clis
  } catch {
    console.error('[config] ignorando clis: config global inválida')
    return []
  }
  if (raw === undefined) return []
  const warn = () => console.error('[config] ignorando entrada clis inválida o duplicada')
  if (!Array.isArray(raw)) {
    warn()
    return []
  }
  const ids = new Set(KNOWN_CLIS.map((cli) => cli.id))
  const result: CustomCliConfig[] = []
  for (const entry of raw) {
    if (customCliValidationError(entry, ids)) {
      warn()
      continue
    }
    ids.add(entry.id)
    result.push({
      id: entry.id,
      label: entry.label,
      command: entry.command,
      args: entry.args,
      ...(entry.modelArgs === undefined ? {} : { modelArgs: entry.modelArgs }),
      ...(entry.timeoutMs === undefined ? {} : { timeoutMs: entry.timeoutMs }),
      ...(entry.models === undefined ? {} : { models: entry.models }),
    })
  }
  return result
}

/** Shared by the forgiving config reader and the strict Settings writer. */
export function customCliValidationError(
  entry: unknown,
  ids: ReadonlySet<string> = new Set(KNOWN_CLIS.map((cli) => cli.id)),
): string | null {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return 'debe ser un objeto'
  const value = entry as Record<string, unknown>
  if (typeof value.id !== 'string' || !/^[a-z0-9][a-z0-9-]*$/.test(value.id))
    return '.id debe contener letras minúsculas, números o guiones'
  if (ids.has(value.id)) return `.id choca con "${value.id}"`
  for (const key of ['label', 'command'] as const)
    if (typeof value[key] !== 'string' || !value[key].trim()) return `.${key} no puede estar vacío`
  const strings = (input: unknown) =>
    Array.isArray(input) && input.every((item) => typeof item === 'string')
  for (const key of ['args', 'modelArgs', 'models'] as const)
    if ((key === 'args' || value[key] !== undefined) && !strings(value[key]))
      return `.${key} debe ser una lista de textos`
  if (value.timeoutMs !== undefined && !check(TimeoutMsSchema, value.timeoutMs).ok)
    return '.timeoutMs debe ser un entero entre 60000 y 86400000'
  return null
}

export function allClis(): CliDefinition[] {
  return [
    ...KNOWN_CLIS,
    ...configuredClis().map(
      (cli): CliDefinition => ({
        id: cli.id,
        label: cli.label,
        binary: cli.command,
        icon: 'terminal',
        generic: true,
        quotaSource: false,
        readBoundary: {
          kind: 'none',
          reason: 'CLI configurado por el usuario: OrchestOS no limita su lectura',
        },
        subagentBlock: 'not-guaranteed',
        mcp: { kind: 'none', reason: 'CLI genérico' },
        supportsActionApproval: false,
        // Generic task engines do not provision a config home or claim isolation.
        configHome: { directory: cli.id, instructionFile: 'AGENTS.md' },
      }),
    ),
  ]
}

export function provisionCliConfigHome(
  projectRoot: string,
  cliId: CliDefinition['id'],
  userHome = homedir(),
  configHomeOverride?: string,
): ProvisionedCliConfigHome {
  const definition = KNOWN_CLIS.find((cli) => cli.id === cliId)
  if (!definition) throw new Error(`Unknown CLI: ${cliId}`)

  const path =
    configHomeOverride ??
    join(projectRoot, '.orchestos', 'agent-home', definition.configHome.directory)
  excludeRuntimeArtifacts(projectRoot)
  if (!configHomeOverride) ignoreSelf(join(projectRoot, '.orchestos', 'agent-home'))
  mkdirSync(path, { recursive: true })
  if (cliId === 'codex') {
    rmSync(join(path, 'cache', 'remote_plugin_catalog'), { recursive: true, force: true })
    rmSync(join(path, 'plugins', 'cache'), { recursive: true, force: true })
  }
  writeFileSync(join(path, definition.configHome.instructionFile), GENERATED_INSTRUCTIONS, 'utf8')

  const settingsPath = definition.configHome.settingsFile
    ? join(path, definition.configHome.settingsFile)
    : undefined
  if (settingsPath) {
    // H.9.2 (reabierto 2026-09-06) — acá vivía `permissions.deny: ['Read(//*)']`,
    // que NO acotaba la lectura al proyecto: bloqueaba TODO, incluido el propio
    // root (sonda 1, PLAN.md § R.2-bis) — el chat de proyecto no podía leer ni un
    // archivo. La frontera real la da `--restricted` en el spawn
    // (`CLAUDE_CHAT_BOUNDARY_FLAGS`, external.ts), no un patrón de permisos: no
    // existe un `deny` que exprese "todo salvo X" (deny gana sobre allow siempre).
    // El settings vacío no aísla por sí solo: --restricted ignora las fuentes
    // user/project/local; --strict-mcp-config elimina los MCP heredados.
    writeFileSync(settingsPath, `${JSON.stringify({})}\n`, 'utf8')
  }

  if (cliId === 'codex' && existsSync(join(userHome, '.codex', 'auth.json'))) {
    const authTarget = join(path, 'auth.json')
    let targetExists = false
    try {
      lstatSync(authTarget)
      targetExists = true
    } catch {}
    if (!targetExists) symlinkSync(join(userHome, '.codex', 'auth.json'), authTarget)
  }

  return { path, settingsPath, envVar: definition.configHome.envVar }
}

/**
 * H.9.2 (reabierto 2026-09-06) — la frontera declarada en KNOWN_CLIS es una
 * INTENCIÓN; esto verifica si el binario instalado la sostiene de verdad.
 *
 * Motivo concreto, medido en la máquina de User: convivían dos instalaciones
 * de Claude Code (2.1.234 en `~/.local/bin` sombreando a 2.1.263 de npm) y solo
 * una soporta `--restricted`. Asumir la capability por "el CLI se llama claude"
 * habría corrido el chat de proyecto SIN frontera y sin decirlo — exactamente el
 * fallo que reabrió este ítem.
 *
 * Sonda inyectable, nunca un spawn directo dentro del test: es la misma regla que
 * `ToolchainProbe` (`detect/roadmap-profile.ts`), impuesta tras el incidente de
 * CI del 2026-08-01 (un test que afirmaba sobre el PATH del host).
 */
export type CliCapabilityProbe = (binary: string, args: string[]) => string | null

const spawnCliCapabilityProbe: CliCapabilityProbe = (binary, args) => {
  const startedAt = performance.now()
  let exitCode: number | null = null
  let signalCode: string | null = null
  try {
    const proc = Bun.spawnSync([binary, ...args], { env: safeChildEnv(), timeout: 5_000 })
    exitCode = proc.exitCode
    signalCode = proc.signalCode ?? null
    return proc.exitCode === 0 ? proc.stdout.toString() : null
  } catch {
    return null /* binario ausente o no ejecutable — se trata como "sin capability" */
  } finally {
    if (exitCode !== 0) {
      console.error(
        `[cli-capability] binary=${JSON.stringify(binary)} exitCode=${exitCode} signalCode=${signalCode} durationMs=${Math.round(performance.now() - startedAt)}`,
      )
    }
  }
}

/** Cache por binario: `--help` es barato pero está en el camino caliente del chat. */
const CAPABILITY_FAILURE_RETRY_MS = 30_000
const capabilityCache = new Map<string, { supported: boolean; retryAt?: number }>()

/** Solo para tests — evita que una entrada cacheada filtre entre casos. */
export function _resetCliCapabilityCache(): void {
  capabilityCache.clear()
}

export function supportsRestrictedMode(
  binary: string,
  probe: CliCapabilityProbe = spawnCliCapabilityProbe,
  options: { cache?: boolean; now?: () => number } = {},
): boolean {
  // Por defecto solo se cachea el resultado de la sonda REAL. Cachear las inyectadas
  // hacía que una sonda distinta devolviera el valor de la anterior — detectado
  // en el gate en vivo del 2026-09-06, donde simular un binario viejo devolvió
  // `project-root` porque la llamada anterior ya había cacheado `true`. Un cache
  // que ignora su entrada es peor que no tener cache: miente en silencio.
  const useCache = options.cache ?? probe === spawnCliCapabilityProbe
  const now = options.now ?? Date.now
  let cacheKey = binary
  if (useCache) {
    try {
      const resolved = whichCli(binary)
      if (!resolved) return false
      binary = realpathSync(resolved)
      const stat = statSync(binary)
      cacheKey = `${binary}:${stat.ino}:${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}`
    } catch {
      return false
    }
    const cached = capabilityCache.get(cacheKey)
    if (cached !== undefined) {
      if (cached.retryAt === undefined || now() < cached.retryAt) return cached.supported
      capabilityCache.delete(cacheKey)
    }
  }
  const help = probe(binary, ['--help'])
  // Se busca el flag en su forma declarada, no una subcadena suelta: `--restricted`
  // aparece en la línea de opciones seguida de espacios y su descripción.
  const supported = help !== null && /^\s*--restricted(\s|$)/m.test(help)
  // Un fallo transitorio sigue siendo fail-closed y se reintenta tras una ventana breve.
  if (useCache) {
    if (capabilityCache.size >= 32) capabilityCache.clear()
    capabilityCache.set(
      cacheKey,
      help === null
        ? { supported: false, retryAt: now() + CAPABILITY_FAILURE_RETRY_MS }
        : { supported },
    )
  }
  return supported
}

/**
 * Frontera EFECTIVA de un CLI: la declarada, degradada a `none` si el binario
 * instalado no sostiene su mecanismo. Fail-closed por diseño — quien consuma
 * esto y reciba `none` debe rechazar el chat de proyecto, nunca correrlo igual.
 */
export function readBoundaryFor(
  definition: CliDefinition,
  probe: CliCapabilityProbe = spawnCliCapabilityProbe,
): CliReadBoundary {
  if (definition.readBoundary.kind !== 'project-root') return definition.readBoundary
  if (definition.readBoundary.mechanism === 'restricted-flag') {
    if (!supportsRestrictedMode(definition.binary, probe)) {
      return {
        kind: 'none',
        reason: `El binario \`${definition.binary}\` instalado no soporta \`--restricted\` (requiere Claude Code 2.1.248 o superior), que es lo que sostiene su frontera de lectura. Actualizá el CLI para habilitar el chat de proyecto.`,
      }
    }
  }
  return definition.readBoundary
}

export interface CliDetectionResult {
  id: CliDefinition['id']
  label: string
  binary: string
  icon: string
  generic?: boolean
  readBoundary: CliReadBoundary
  installed: boolean
  path: string | null
}

export function detectInstalledClis(
  probe: CliCapabilityProbe = spawnCliCapabilityProbe,
  discovery: CliDiscoveryProbe = systemCliDiscoveryProbe,
): CliDetectionResult[] {
  const searchPath = cliSearchPath(discovery)
  return allClis().map((def) => {
    const path = discovery.which(def.binary, searchPath)
    // H.9.2 — se expone la frontera EFECTIVA (verificada contra el binario), no la
    // declarada: si la UI mostrara `project-root` sobre un binario que no la
    // sostiene, estaría prometiendo un aislamiento inexistente.
    const readBoundary: CliReadBoundary = path
      ? readBoundaryFor({ ...def, binary: path }, probe)
      : { kind: 'none', reason: `El binario ${def.binary} no está instalado.` }
    return {
      id: def.id,
      label: def.label,
      binary: def.binary,
      icon: def.icon,
      readBoundary,
      installed: !!path,
      path,
    }
  })
}

/** Task engines without action approval execute with full access. */
export function actionApprovalPolicy(
  engine: string,
  requested: 'supervised' | 'auto-edit' | 'full' = 'full',
) {
  const cliId = cliForTaskEngine(engine)
  const cli = allClis().find((entry) => entry.id === cliId)
  return {
    requestedApprovalMode: requested,
    approvalMode: cli?.supportsActionApproval ? requested : ('full' as const),
    approvalCli: cli?.label ?? 'API',
  }
}
