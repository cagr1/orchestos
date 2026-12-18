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

import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parse } from 'yaml'
import { orchestosDir } from '../../config/orchestos-home.ts'
import type { CustomCliConfig } from '../../config/schema.ts'
import { type CliDiscoveryProbe, cliSearchPath, systemCliDiscoveryProbe } from './cli-discovery.ts'
import { cliForTaskEngine } from './task-engines.ts'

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
  supportsWebTools: boolean
  subagentBlock: { args: string[] } | 'not-guaranteed'
  mcp: CliMcpAdapter
  quotaSource: boolean
  supportsActionApproval: boolean
}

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
    supportsWebTools: true,
    subagentBlock: { args: ['--disallowedTools', 'Agent'] },
    mcp: { kind: 'claude-mcp-config' },
  },
  {
    id: 'codex',
    quotaSource: true,
    supportsActionApproval: true,
    binary: 'codex',
    label: 'Codex',
    icon: 'openai',
    supportsWebTools: true,
    subagentBlock: 'not-guaranteed',
    mcp: { kind: 'codex-thread-config' },
  },
  {
    id: 'opencode',
    quotaSource: false,
    supportsActionApproval: true,
    binary: 'opencode',
    label: 'opencode',
    icon: 'opencode',
    supportsWebTools: true,
    subagentBlock: 'not-guaranteed',
    mcp: { kind: 'none', reason: 'OpenCode no participa en el chat (sin MCP en chat).' },
  },
  {
    id: 'deepseek',
    quotaSource: false,
    supportsActionApproval: false,
    binary: 'deepseek',
    label: 'DeepSeek',
    icon: 'deepseek',
    supportsWebTools: false,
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
    supportsWebTools: true,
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
    supportsWebTools: false,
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
    supportsWebTools: false,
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
        supportsWebTools: false,
        subagentBlock: 'not-guaranteed',
        mcp: { kind: 'none', reason: 'CLI genérico' },
        supportsActionApproval: false,
      }),
    ),
  ]
}

export interface CliDetectionResult {
  id: CliDefinition['id']
  label: string
  binary: string
  icon: string
  generic?: boolean
  supportsWebTools: boolean
  installed: boolean
  path: string | null
}

export function detectInstalledClis(
  discovery: CliDiscoveryProbe = systemCliDiscoveryProbe,
): CliDetectionResult[] {
  const searchPath = cliSearchPath(discovery)
  return allClis().map((def) => {
    const path = discovery.which(def.binary, searchPath)
    return {
      id: def.id,
      label: def.label,
      binary: def.binary,
      icon: def.icon,
      supportsWebTools: def.supportsWebTools,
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
