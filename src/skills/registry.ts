import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from 'node:fs'
import { basename, join } from 'node:path'
import { parse } from 'yaml'
import { check, z } from '../boundary/index.ts'
import { orchestosDir } from '../config/orchestos-home.ts'
import type { TaskClass } from '../router/classify.ts'
import { excludeRuntimeArtifacts } from '../run/git-exclude.ts'
import { PathPolicyError, realPathWithin } from '../run/path-policy.ts'

export type SkillTarget = 'claude' | 'cursor' | 'openai'

export interface SkillExample {
  title: string
  input: string
  output: string
}

export interface LanguageTarget {
  verifiers?: string[]
  anti_patterns?: string[]
}

export interface SkillRationalization {
  excuse: string
  refutation: string
}

export type SkillActivationMode = 'automatic' | 'suggest' | 'explicit'

// O.0 (Bloque O, 2026-08-02) — contrato de activación mínimo, 3 campos y
// nada más (ver PLAN.md § Bloque O para el porqué de cada uno y de lo
// descartado). `phases` reusa `TaskClass` — a propósito no se inventa una
// taxonomía de fase propia para skills.
export interface SkillActivation {
  mode: SkillActivationMode
  /** Solo para gates: señales deterministas/observables, nunca juicio del LLM que hace el trabajo. */
  triggers?: string[]
  phases?: TaskClass[]
}

export interface SkillDef {
  id: string
  version: string
  name: string
  description: string
  instructions: string
  targets: SkillTarget[]
  when_to_use?: string[]
  inputs_required?: string[]
  verifiers?: string[]
  anti_patterns?: string[]
  examples?: SkillExample[]
  language_targets?: Record<string, LanguageTarget>
  allowed_tools?: string[]
  iron_law?: string
  common_rationalizations?: SkillRationalization[]
  red_flags?: string[]
  activation?: SkillActivation
  source?: { url: string; fetchedAt: string }
}

const IRON_LAW_MAX_LENGTH = 300
const INSTRUCTIONS_MAX_CHARS = 32_000
/** Skills imported from a link (`source`) keep the whole SKILL.md. */
export const LIBRARY_SKILL_MAX_BYTES = 256 * 1024

const VALID_TARGETS: SkillTarget[] = ['claude', 'cursor', 'openai']
const VALID_ACTIVATION_MODES: SkillActivationMode[] = ['automatic', 'suggest', 'explicit']
const VALID_TASK_CLASSES: TaskClass[] = ['plan', 'implement', 'fix', 'review', 'doc']

/**
 * O.1 (Bloque O, 2026-08-03) — las skills viven CENTRALIZADAS en la instalación
 * de OrchestOS, no copiadas en cada proyecto gestionado. Mismo patrón y misma
 * decisión que los roadmaps (decisión M, 2026-07-30, "centralizado, no
 * copiado"): se prueba el proyecto primero y se cae a la instalación.
 *
 * Antes `getSkillsDir()` era `join(process.cwd(), 'skills')` **sin fallback**:
 * cuando OrchestOS gestionaba otro proyecto, ahí no hay carpeta `skills/`,
 * `listSkillFiles()` devolvía `[]` y **no se activaba ninguna skill jamás**.
 * Todo el Bloque O habría funcionado solo dentro de este repo.
 *
 * Lectura y escritura NO son simétricas, a propósito:
 * - leer  → proyecto, biblioteca del usuario, instalación como fallback (`resolveSkillPath`)
 * - escribir → SIEMPRE el proyecto (`getSkillPath`), nunca la instalación:
 *   crear/editar una skill mientras se gestiona otro repo no debe mutar el
 *   OrchestOS instalado. Es la misma excepción que `project-profile.md` en la
 *   decisión M.
 */
const SKILLS_INSTALL_ROOT = join(import.meta.dir, '..', '..')

/** Carpeta de skills del proyecto en curso. Destino de toda ESCRITURA. */
function getSkillsDir(root = process.cwd()): string {
  return join(root, 'skills')
}

/** Carpeta de skills de la instalación de OrchestOS. Solo LECTURA. */
function getInstallSkillsDir(): string {
  return join(SKILLS_INSTALL_ROOT, 'skills')
}

/**
 * Ruta de la que LEER una skill: la del proyecto gana; si no existe, la
 * biblioteca del usuario y luego la instalación. Devuelve la ruta del proyecto cuando no hay ninguna, para que
 * el mensaje de error apunte a donde el usuario esperaría crearla.
 */
export function resolveSkillPath(id: string, root = process.cwd()): string {
  const entry = listSkillFilesWithOrigin(root).find(
    ({ path }) => basename(path).replace(/\.ya?ml$/, '') === id,
  )
  if (entry) return entry.path
  const own = join(getSkillsDir(root), `${id}.yaml`)
  const pro = resolveProSkillPath(id, root)
  return existsSync(pro) ? pro : own
}

/**
 * Une los `.yaml` del proyecto con los de la instalación, **el proyecto gana**
 * ante mismo id. Dedupe por nombre de archivo, no por ruta: si `cwd` es la
 * propia instalación (OrchestOS trabajando sobre sí mismo) las dos carpetas son
 * la misma y sin dedupe cada skill aparecería dos veces.
 */
function mergeSkillDirs(ownDir: string, installDir: string): string[] {
  const byName = new Map<string, string>()
  for (const dir of [installDir, ownDir]) {
    // ownDir segundo: pisa al central
    if (!existsSync(dir)) continue
    for (const f of readdirSync(dir).sort()) {
      if (!f.endsWith('.yaml') && !f.endsWith('.yml')) continue
      byName.set(f, join(dir, f))
    }
  }
  return [...byName.values()]
}

export function validateSkill(raw: Record<string, unknown>, filePath: string): SkillDef {
  const err = (msg: string): never => {
    throw new Error(`[skill:${filePath}] ${msg}`)
  }

  if (!raw.id || typeof raw.id !== 'string')
    err('missing or invalid "id" (must be kebab-case string)')
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(raw.id as string))
    err(`"id" must be kebab-case, got: ${raw.id}`)
  if (!raw.version || typeof raw.version !== 'string') err('missing "version" (e.g. 1.0.0)')
  if (!raw.name || typeof raw.name !== 'string') err('missing "name"')
  if (!raw.description || typeof raw.description !== 'string') err('missing "description"')
  if ((raw.description as string).length > 1024) err('"description" exceeds 1024 chars')
  if (!raw.instructions || typeof raw.instructions !== 'string') err('missing "instructions"')
  if (raw.source !== undefined) {
    if (Buffer.byteLength(raw.instructions as string) > LIBRARY_SKILL_MAX_BYTES)
      err('"instructions" exceeds 256 KB')
  } else if ((raw.instructions as string).length > INSTRUCTIONS_MAX_CHARS) {
    err('"instructions" exceeds 32000 chars')
  }
  if (!Array.isArray(raw.targets) || raw.targets.length === 0)
    err('"targets" must be a non-empty array')
  for (const t of raw.targets as string[]) {
    if (!VALID_TARGETS.includes(t as SkillTarget))
      err(`invalid target "${t}" — valid: ${VALID_TARGETS.join(', ')}`)
  }

  if (raw.allowed_tools !== undefined) {
    if (!Array.isArray(raw.allowed_tools)) err('"allowed_tools" must be an array of strings')
    for (const tool of raw.allowed_tools as string[]) {
      if (typeof tool !== 'string')
        err(`"allowed_tools" entries must be strings, got ${typeof tool}`)
    }
  }

  if (raw.iron_law !== undefined) {
    if (typeof raw.iron_law !== 'string' || raw.iron_law.length === 0)
      err('"iron_law" must be a non-empty string')
    if ((raw.iron_law as string).length > IRON_LAW_MAX_LENGTH)
      err(`"iron_law" exceeds ${IRON_LAW_MAX_LENGTH} chars — it's a rule, not a paragraph`)
  }

  if (raw.common_rationalizations !== undefined) {
    if (!Array.isArray(raw.common_rationalizations) || raw.common_rationalizations.length === 0) {
      err('"common_rationalizations" must be a non-empty array')
    }
    for (const r of raw.common_rationalizations as Record<string, unknown>[]) {
      if (typeof r !== 'object' || r === null)
        err('"common_rationalizations" entries must be objects with "excuse" and "refutation"')
      if (!r.excuse || typeof r.excuse !== 'string')
        err('"common_rationalizations" entry missing string "excuse"')
      if (!r.refutation || typeof r.refutation !== 'string')
        err('"common_rationalizations" entry missing string "refutation"')
    }
  }

  if (raw.red_flags !== undefined) {
    if (!Array.isArray(raw.red_flags) || raw.red_flags.length === 0)
      err('"red_flags" must be a non-empty array')
    for (const f of raw.red_flags as string[]) {
      if (typeof f !== 'string') err(`"red_flags" entries must be strings, got ${typeof f}`)
    }
  }

  if (raw.activation !== undefined) {
    const activation = raw.activation as Record<string, unknown>
    if (typeof activation !== 'object' || activation === null) err('"activation" must be an object')
    if (!VALID_ACTIVATION_MODES.includes(activation.mode as SkillActivationMode)) {
      err(
        `"activation.mode" must be one of: ${VALID_ACTIVATION_MODES.join(', ')} — got: ${activation.mode}`,
      )
    }
    if (activation.triggers !== undefined) {
      if (!Array.isArray(activation.triggers) || activation.triggers.length === 0) {
        err('"activation.triggers" must be a non-empty array')
      }
      for (const t of activation.triggers as string[]) {
        if (typeof t !== 'string')
          err(`"activation.triggers" entries must be strings, got ${typeof t}`)
      }
    }
    if (activation.phases !== undefined) {
      if (!Array.isArray(activation.phases) || activation.phases.length === 0) {
        err('"activation.phases" must be a non-empty array')
      }
      for (const p of activation.phases as string[]) {
        if (!VALID_TASK_CLASSES.includes(p as TaskClass)) {
          err(`"activation.phases" entry invalid: "${p}" — valid: ${VALID_TASK_CLASSES.join(', ')}`)
        }
      }
    }
  }

  const optional = check(
    z.object({
      when_to_use: z.array(z.string()).optional(),
      inputs_required: z.array(z.string()).optional(),
      verifiers: z.array(z.string()).optional(),
      anti_patterns: z.array(z.string()).optional(),
      examples: z
        .array(z.object({ title: z.string(), input: z.string(), output: z.string() }))
        .optional(),
      language_targets: z
        .record(
          z.string(),
          z.object({
            verifiers: z.array(z.string()).optional(),
            anti_patterns: z.array(z.string()).optional(),
          }),
        )
        .optional(),
      source: z.object({ url: z.string(), fetchedAt: z.string() }).optional(),
    }),
    raw,
  )
  if (!optional.ok) return err(optional.error)
  const fields = optional.data
  const activation = raw.activation as SkillActivation | undefined
  return {
    id: raw.id as string,
    version: raw.version as string,
    name: raw.name as string,
    description: raw.description as string,
    instructions: raw.instructions as string,
    targets: [...(raw.targets as SkillTarget[])],
    ...(fields.when_to_use !== undefined && { when_to_use: fields.when_to_use }),
    ...(fields.inputs_required !== undefined && { inputs_required: fields.inputs_required }),
    ...(fields.verifiers !== undefined && { verifiers: fields.verifiers }),
    ...(fields.anti_patterns !== undefined && { anti_patterns: fields.anti_patterns }),
    ...(fields.examples !== undefined && { examples: fields.examples }),
    ...(fields.language_targets !== undefined && { language_targets: fields.language_targets }),
    ...(raw.allowed_tools !== undefined && { allowed_tools: [...(raw.allowed_tools as string[])] }),
    ...(raw.iron_law !== undefined && { iron_law: raw.iron_law as string }),
    ...(raw.common_rationalizations !== undefined && {
      common_rationalizations: (raw.common_rationalizations as SkillRationalization[]).map(
        ({ excuse, refutation }) => ({ excuse, refutation }),
      ),
    }),
    ...(raw.red_flags !== undefined && { red_flags: [...(raw.red_flags as string[])] }),
    ...(activation !== undefined && {
      activation: {
        mode: activation.mode,
        ...(activation.triggers !== undefined && { triggers: [...activation.triggers] }),
        ...(activation.phases !== undefined && { phases: [...activation.phases] }),
      },
    }),
    ...(fields.source !== undefined && { source: fields.source }),
  }
}

export function loadSkill(filePath: string): SkillDef {
  const content = readFileSync(filePath, 'utf-8')
  const raw = parse(content) as Record<string, unknown>
  return validateSkill(raw, filePath)
}

export type SkillOrigin = 'project' | 'user-library' | 'built-in'

export function getUserSkillsDir(): string {
  return join(orchestosDir(), 'skills')
}

interface SkillState {
  enabled: Set<string>
  disabled: Set<string>
}

export function getSkillState(root = process.cwd()): SkillState {
  let state: { enabled?: unknown; disabled?: unknown } = {}
  try {
    state = JSON.parse(readFileSync(join(root, '.orchestos', 'skills.json'), 'utf8')) ?? {}
  } catch {}
  const ids = (list: unknown) =>
    new Set(Array.isArray(list) && list.every((id) => typeof id === 'string') ? list : [])
  return { enabled: ids(state.enabled), disabled: ids(state.disabled) }
}

/** La regla única: apagar gana siempre; la biblioteca del usuario además se activa a mano. */
export function isSkillActive(id: string, origin: SkillOrigin, state: SkillState): boolean {
  return !state.disabled.has(id) && (origin !== 'user-library' || state.enabled.has(id))
}

export function setSkillEnabled(id: string, enabled: boolean, root = process.cwd()): void {
  const state = getSkillState(root)
  if (enabled) {
    state.enabled.add(id)
    state.disabled.delete(id)
  } else {
    state.enabled.delete(id)
    state.disabled.add(id)
  }
  const dir = join(root, '.orchestos')
  excludeRuntimeArtifacts(root)
  mkdirSync(dir, { recursive: true })
  const path = join(dir, 'skills.json')
  const temp = `${path}.${crypto.randomUUID()}.tmp`
  const next = { enabled: [...state.enabled], disabled: [...state.disabled] }
  writeFileSync(temp, `${JSON.stringify(next, null, 2)}\n`)
  renameSync(temp, path)
}

/** Complete catalog for Settings; precedence is independent of activation. */
export function listSkillFilesWithOrigin(
  root = process.cwd(),
): Array<{ path: string; origin: SkillOrigin }> {
  const byId = new Map<string, { path: string; origin: SkillOrigin }>()
  for (const [dir, origin] of [
    [getInstallSkillsDir(), 'built-in'],
    [getUserSkillsDir(), 'user-library'],
    [getSkillsDir(root), 'project'],
  ] as const) {
    if (!existsSync(dir)) continue
    if (origin === 'project' && !realPathWithin(root, dir))
      throw new PathPolicyError('Skill directory escapes project root')
    for (const file of readdirSync(dir).sort()) {
      if (!/\.ya?ml$/.test(file)) continue
      const path = join(dir, file)
      if (origin === 'project' && !realPathWithin(root, path))
        throw new PathPolicyError('Skill path escapes project root')
      byId.set(basename(file).replace(/\.ya?ml$/, ''), { path, origin })
    }
  }
  return [...byId.values()]
}

/** Runtime catalog: only the skills active in this project. */
export function listSkillFiles(root = process.cwd()): string[] {
  const state = getSkillState(root)
  return listSkillFilesWithOrigin(root)
    .filter(({ path, origin }) =>
      isSkillActive(basename(path).replace(/\.ya?ml$/, ''), origin, state),
    )
    .map(({ path }) => path)
}

/** Runtime resolution cannot bypass project activation through an explicit id. */
export function resolveEnabledSkillPath(id: string, root = process.cwd()): string {
  const entry = listSkillFilesWithOrigin(root).find(
    ({ path }) => basename(path).replace(/\.ya?ml$/, '') === id,
  )
  // Sin entrada es el fallback a pro, que también obedece a `disabled`.
  if (!isSkillActive(id, entry?.origin ?? 'built-in', getSkillState(root)))
    throw new Error(`Skill "${id}" is disabled in this project`)
  return entry?.path ?? resolveSkillPath(id, root)
}

/** Folder with SKILL.md and its resources, next to the skill's YAML; undefined for YAML-only skills. */
export function skillFolder(yamlPath: string, root = process.cwd()): string | undefined {
  const folder = yamlPath.replace(/\.ya?ml$/, '')
  const markdown = join(folder, 'SKILL.md')
  if (!existsSync(markdown)) return undefined
  // A project folder must not be a way out of the project.
  if (folder.startsWith(`${getSkillsDir(root)}/`) && !realPathWithin(root, markdown))
    return undefined
  return folder
}

/** Destino de ESCRITURA — siempre el proyecto, nunca la instalación. Para leer usar `resolveSkillPath()`. */
export function getSkillPath(id: string, root = process.cwd()): string {
  return join(getSkillsDir(root), `${id}.yaml`)
}

function getProSkillsDir(root = process.cwd()): string {
  return join(getSkillsDir(root), 'pro')
}

function getInstallProSkillsDir(): string {
  return join(getInstallSkillsDir(), 'pro')
}

/** Catálogo pro legible: pro del proyecto + pro centralizadas (proyecto gana). */
export function listProSkillFiles(root = process.cwd()): string[] {
  return mergeSkillDirs(getProSkillsDir(root), getInstallProSkillsDir())
}

/** Destino de ESCRITURA de una skill pro — siempre el proyecto. */
export function getProSkillPath(id: string, root = process.cwd()): string {
  return join(getProSkillsDir(root), `${id}.yaml`)
}

/** Ruta de LECTURA de una skill pro: proyecto primero, instalación como fallback. */
export function resolveProSkillPath(id: string, root = process.cwd()): string {
  const own = join(getProSkillsDir(root), `${id}.yaml`)
  if (existsSync(own)) return own
  const central = join(getInstallProSkillsDir(), `${id}.yaml`)
  if (existsSync(central)) return central
  return own
}
