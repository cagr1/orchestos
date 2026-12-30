import { basename, join } from 'node:path'
import {
  renderSkillFolder,
  renderSkillGuidelines,
  renderSkillPointer,
} from '../prompts/task-text.ts'
import type { TaskClass } from '../router/classify.ts'
import type { Task } from '../tasks/schema.ts'
import type { SkillActivationMode, SkillDef } from './registry.ts'
import {
  getSkillState,
  isSkillActive,
  listProSkillFiles,
  listSkillFiles,
  listSkillFilesWithOrigin,
  loadSkill,
  resolveEnabledSkillPath,
  resolveSkillPath,
  skillFolder,
} from './registry.ts'
import { buildSections } from './targets/_shared.ts'

/**
 * O.2 (Bloque O, 2026-08-03) — catálogo de skills compartido.
 *
 * `listAllSkillCandidates()` e `isKnownSkillId()` vivían dentro de la capa
 * dashboard (`handlers/project.ts` y `handlers/tasks.ts`), pero el chat
 * (capa agents) necesita las dos: importar dashboard desde agents sería
 * invertir las capas. Se extraen acá; los handlers las re-exportan para no
 * romper su API pública ni los tests que las importan de la ubicación vieja.
 *
 * Este módulo NO decide qué skill aplica — solo describe qué hay disponible.
 * La decisión vive en el consumidor (`pickAutoSkill`, gates de O.3).
 */

interface SkillCandidateInfo {
  id: string
  name: string
  description: string
  whenToUse: string[]
  /** Ausente = la skill no declaró `activation` (contrato O.0). */
  mode?: SkillActivationMode
  phases?: TaskClass[]
}

/** Profile defaults use installed skills unless the project turned them off. */
export function loadInstalledSkill(id: string, root = process.cwd()): SkillDef | undefined {
  if (getSkillState(root).disabled.has(id)) return undefined
  try {
    return loadSkill(resolveSkillPath(id, root))
  } catch {
    return undefined
  }
}

/** A library override also shadows a Pro fallback while it is disabled. */
function runtimeSkillFiles(root: string): string[] {
  const ordinaryIds = new Set(
    listSkillFilesWithOrigin(root).map(({ path }) => basename(path).replace(/\.ya?ml$/, '')),
  )
  const state = getSkillState(root)
  return [
    ...listSkillFiles(root),
    ...listProSkillFiles(root).filter((path) => {
      const id = basename(path).replace(/\.ya?ml$/, '')
      return !ordinaryIds.has(id) && isSkillActive(id, 'built-in', state)
    }),
  ]
}

/** Todas las skills instaladas — propias del proyecto y centralizadas (O.1). */
export function listAllSkillCandidates(root = process.cwd()): SkillCandidateInfo[] {
  const out: SkillCandidateInfo[] = []
  for (const f of runtimeSkillFiles(root)) {
    try {
      const s = loadSkill(f)
      out.push({
        id: s.id,
        name: s.name,
        description: s.description.slice(0, 200),
        whenToUse: s.when_to_use ?? [],
        mode: s.activation?.mode,
        phases: s.activation?.phases,
      })
    } catch {}
  }
  return out
}

/** True when an automatic skill is reserved exclusively for the review phase. */
export function isReviewOnlyGate(
  activation: { mode?: SkillActivationMode; phases?: TaskClass[] } | undefined,
): boolean {
  return (
    activation?.mode === 'automatic' &&
    !!activation.phases?.length &&
    activation.phases.every((phase) => phase === 'review')
  )
}

/**
 * Bloque D (Mes 18, ex-IDEAS #21) — un `skill` inventado o mal escrito se ignora
 * en silencio en vez de romper la creación de la tarea; solo importa que exista.
 */
export function isKnownSkillId(id: string, root = process.cwd()): boolean {
  return listAllSkillCandidates(root).some((s) => s.id === id)
}

/**
 * Catálogo resumido para meter en un prompt: id + description + when_to_use.
 *
 * Es **solo metadata**, nunca el cuerpo de las skills — cargar las 24 completas
 * en cada prompt inflaría el contexto, mezclaría instrucciones irrelevantes y
 * diluiría las reglas que sí importan. El cuerpo se carga después, y solo el de
 * la skill elegida (`skillRoute` / `loadSkillGuidelines`).
 */
export function renderSkillCatalog(candidates?: SkillCandidateInfo[]): string {
  const list = candidates ?? listAllSkillCandidates()
  if (list.length === 0) return ''
  return list
    .map(
      (s) =>
        `- ${s.id}: ${s.description.slice(0, 200)}${s.whenToUse.length ? ` — Use when: ${s.whenToUse.join('; ')}` : ''}`,
    )
    .join('\n')
}

interface GateEvaluation {
  skill: SkillDef
  path: string
  /** Coincide fase + `mode: automatic` — era elegible, sin importar `triggers`. */
  candidate: boolean
  /** Candidata Y (sin triggers, o al menos uno coincidió con el texto de la tarea). */
  applied: boolean
  reason: string
}

/**
 * O.3 (Bloque O, 2026-08-05) — gates transversales que NO puede decidir el
 * mismo LLM que hace el trabajo (esa es la razón de ser de iron_law/
 * common_rationalizations, N.1-N.3: si quien elige la skill puede
 * descartarla, el endurecimiento no sirve). La condición de gate vive
 * enteramente en `activation.mode: automatic` + `activation.phases` +
 * `activation.triggers` del YAML de la skill (contrato O.0) — nunca en un
 * `if` de código, para no romper la portabilidad a otros proyectos (O.1).
 *
 * `triggers` ausente o vacío = la skill aplica siempre que la fase coincide
 * (caso `qa-structured`, sin triggers). `triggers` presente = requiere al
 * menos una coincidencia case-insensitive contra la descripción de la tarea
 * (caso `security-review`, con "authentication"/"user_input"/etc — los guiones
 * bajos también matchean con espacio, ya que las skills los escriben así por
 * legibilidad pero el texto de la tarea normalmente no).
 */
export function resolveGates(
  taskText: string,
  phase: TaskClass,
  root = process.cwd(),
): GateEvaluation[] {
  const out: GateEvaluation[] = []
  const haystack = taskText.toLowerCase()
  for (const f of runtimeSkillFiles(root)) {
    let skill: SkillDef
    try {
      skill = loadSkill(f)
    } catch {
      continue
    }
    const activation = skill.activation
    if (activation?.mode !== 'automatic') continue
    if (!activation.phases?.includes(phase)) continue

    const triggers = activation.triggers
    if (!triggers || triggers.length === 0) {
      out.push({
        skill,
        path: f,
        candidate: true,
        applied: true,
        reason: 'sin triggers declarados — aplica siempre en esta fase',
      })
      continue
    }
    const matched = triggers.filter((t) => {
      const needle = t.toLowerCase()
      return haystack.includes(needle) || haystack.includes(needle.replace(/_/g, ' '))
    })
    if (matched.length > 0) {
      out.push({
        skill,
        path: f,
        candidate: true,
        applied: true,
        reason: `trigger match: ${matched.join(', ')}`,
      })
    } else {
      out.push({
        skill,
        path: f,
        candidate: true,
        applied: false,
        reason: 'ningún trigger coincidió con la descripción de la tarea',
      })
    }
  }
  return out
}

/** Automatic execution skills; review-only gates remain in the QA path. */
export function resolvePhaseSkills(taskText: string, phase: TaskClass, root = process.cwd()) {
  return resolveGates(taskText, phase, root).filter(
    ({ skill }) => !isReviewOnlyGate(skill.activation),
  )
}

export const SKILL_GUIDELINES_MAX_CHARS = 48_000

/** A skill's block for a task prompt; with a folder, it says where its relative paths start. */
function renderSkillBlock(skill: SkillDef, path: string, root = process.cwd()): string {
  const folder = skillFolder(path, root)
  const note = folder ? [renderSkillFolder(folder)] : []
  return renderSkillGuidelines(skill.name, [...note, ...buildSections(skill)])
}

/** What goes in when the body does not fit: description and where to read it. */
function renderSkillReference(skill: SkillDef, path: string, root: string): string {
  const folder = skillFolder(path, root)
  return renderSkillGuidelines(skill.name, [
    skill.description,
    renderSkillPointer(folder ? join(folder, 'SKILL.md') : path),
  ])
}

export function fitSkillBlock(
  skill: SkillDef,
  path: string,
  root: string,
  used = 0,
): { block: string; referenced: boolean } {
  const block = renderSkillBlock(skill, path, root)
  if (used + block.length <= SKILL_GUIDELINES_MAX_CHARS) return { block, referenced: false }
  return { block: renderSkillReference(skill, path, root), referenced: true }
}

export interface PhaseSkillEvaluation {
  id: string
  applied: boolean
  reason: string
}

/** Shared by middleware and the standalone prompt builder. The primary is always included. */
export function buildSkillInstructions(
  task: Pick<Task, 'skill' | 'description'>,
  phase: TaskClass,
  root = process.cwd(),
): { text: string; phaseSkills: PhaseSkillEvaluation[] } {
  let text = ''
  let primaryId: string | undefined
  if (task.skill) {
    try {
      const path = resolveEnabledSkillPath(task.skill, root)
      const skill = loadSkill(path)
      if (!isReviewOnlyGate(skill.activation)) {
        text = fitSkillBlock(skill, path, root).block
        primaryId = skill.id
      }
    } catch {
      // Missing or invalid primary skills keep the existing empty fallback.
    }
  }
  const phaseSkills = resolvePhaseSkills(task.description, phase, root).map((evaluation) => {
    const { skill, path, applied, reason } = evaluation
    if (!applied || skill.id === primaryId) return { id: skill.id, applied, reason }
    const { block, referenced } = fitSkillBlock(skill, path, root, text.length)
    if (referenced && text.length + block.length > SKILL_GUIDELINES_MAX_CHARS)
      return { id: skill.id, applied: false, reason: 'omitted: skill context budget (48000 chars)' }
    text += block
    return {
      id: skill.id,
      applied: true,
      reason: referenced ? `${reason}; path only: skill context budget (48000 chars)` : reason,
    }
  })
  return { text, phaseSkills }
}
