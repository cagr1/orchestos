import { existsSync, realpathSync, writeFileSync } from 'node:fs'
import { isAbsolute, join, relative, sep } from 'node:path'
import { parseJson, readBody, z } from '../../boundary/index.ts'
import { loadOrcheConfig } from '../../config/load.ts'
import type { RoleAssignment } from '../../config/schema.ts'
import { listInstructions } from '../../context/instructions.ts'
import { refreshProjectContext } from '../../context/load.ts'
import { buildProfile } from '../../detect/profile.ts'
import { generateAgentsMd } from '../../generators/agents-md.ts'
import { generateContextJson } from '../../generators/context-json.ts'
import type { CreateTaskArgs } from '../../mcp/server.ts'
import {
  renderClassifyProposal,
  renderDraftReply,
  renderDraftSystem,
} from '../../prompts/gen-text.ts'
import type { TaskClass } from '../../router/classify.ts'
import { roleClient } from '../../router/role-runner.ts'
import { git } from '../../run/sandbox.ts'
import { listAllSkillCandidates, renderSkillCatalog } from '../../skills/catalog.ts'
import { loadTasks } from '../../tasks/loader.ts'
import { isTaskClass } from '../../tasks/schema.ts'
import { errorResponse, jsonResponse } from '../http.ts'

function handleApiProjectContextGet(root: string): Response {
  return jsonResponse({ files: listInstructions(root) })
}

const newInstructionsSchema = z.object({
  name: z.enum(['AGENTS.md', 'CLAUDE.md']),
  content: z.string().max(1_000_000),
})

/** Only creates: an existing file is edited through `PUT /api/explorer/file`. */
async function handleApiProjectContextCreate(req: Request, root: string): Promise<Response> {
  const body = await readBody(newInstructionsSchema, req)
  if (!body.ok) return errorResponse(body.error, 400)
  try {
    writeFileSync(join(root, body.data.name), body.data.content, { flag: 'wx' })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    return errorResponse(`${body.data.name} already exists`, 409)
  }
  return jsonResponse({ ok: true })
}

function gitValue(root: string, args: string[], emptyAsNull = true): string | null {
  const result = Bun.spawnSync(['git', ...args], {
    cwd: root,
    env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' },
    stdout: 'pipe',
    stderr: 'ignore',
  })
  if (result.exitCode !== 0) return null
  const value = result.stdout.toString().trim()
  return value || (emptyAsNull ? null : '')
}

function handleApiProjectGit(root: string): Response {
  const isGitRepo = existsSync(join(root, '.git'))
  const hasCommits = isGitRepo && gitValue(root, ['rev-parse', '--verify', 'HEAD']) !== null
  const gitBranch = isGitRepo ? gitValue(root, ['rev-parse', '--abbrev-ref', 'HEAD']) : null
  const gitStatus = isGitRepo ? gitValue(root, ['status', '--porcelain'], false) : null
  return jsonResponse({
    gitBranch,
    isGitRepo,
    hasCommits,
    isCleanWorktree: gitStatus === null ? null : gitStatus === '',
  })
}

// Bloque D (Mes 18, ex-IDEAS #21) — lista de skills instaladas (main + pro) con
// su `when_to_use`/`description`, usada tanto para el prompt del clasificador
// como para validar los candidatos que devuelva el LLM (nunca confiar en un id
// inventado). Ver docs/done/design/semantic-skill-selection-design.md.
// O.2 — la implementación vive en skills/catalog.ts (la necesita también el
// planner, capa agents). Acá se re-exporta para no romper la API ni los tests.

// E.8 (Mes 18, paridad CLI↔Dashboard) — equivalente de `orchestos detect [path]`:
// dry-run, regenera AGENTS.md + context.json sobre el proyecto actual sin tocar la DB.
async function handleApiProjectDetect(root: string, req?: Request): Promise<Response> {
  let force = false
  if (req) {
    const body = await readBody(z.object({ force: z.boolean().optional() }), req)
    force = body.ok && body.data.force === true
  }
  const path = join(root, 'AGENTS.md')
  if (existsSync(path) && !force) {
    return jsonResponse({ ok: false, error: 'AGENTS.md exists', path }, 409)
  }
  const t0 = performance.now()
  const profile = await buildProfile(root)
  const agentsMd = generateAgentsMd(profile)
  const contextJson = generateContextJson(profile)
  writeFileSync(join(root, 'AGENTS.md'), agentsMd, 'utf-8')
  writeFileSync(join(root, 'context.json'), JSON.stringify(contextJson, null, 2), 'utf-8')
  const elapsedMs = Math.round(performance.now() - t0)
  return jsonResponse({
    ok: true,
    name: profile.manifest.name,
    runtime: profile.manifest.runtime,
    framework: profile.manifest.framework,
    elapsedMs,
  })
}

interface NaturalDraft {
  id: string
  description: string
  output: string[]
  skillCandidates: string[]
  skillOptions: { id: string; name: string; description: string }[]
  /** Clase declarada por la intención del pedido; ausente si el LLM no dio un valor válido. */
  taskClass?: TaskClass
}

/** Contexto del chat que acompaña al mensaje actual al pedir el borrador. */
interface NaturalDraftContext {
  history?: { role: string; content: string }[]
  assistantReply?: string
}

const DRAFT_CONTEXT_TURNS = 6
const DRAFT_TURN_CHARS = 4000

/** Valor válido de `task_class` o `undefined`: nunca se guarda un valor inventado. */
export function parseDraftTaskClass(value: unknown): TaskClass | undefined {
  return isTaskClass(value) ? value : undefined
}

/**
 * Mensajes que recibe el LLM del borrador. Sin contexto: solo el mensaje actual.
 * Con contexto: los últimos turnos (acotados) y la respuesta del orquestador de este turno.
 */
export function buildDraftMessages(
  input: string,
  context?: NaturalDraftContext,
): { role: 'user' | 'assistant'; content: string }[] {
  const reply = context?.assistantReply?.trim()
  const turns = (context?.history ?? []).filter(
    (t) => t && typeof t.content === 'string' && t.content.trim(),
  )
  if (!context || (!reply && turns.length === 0)) return [{ role: 'user', content: input }]

  const messages: { role: 'user' | 'assistant'; content: string }[] = []
  for (const turn of turns.slice(-DRAFT_CONTEXT_TURNS)) {
    const role = turn.role === 'assistant' ? 'assistant' : 'user'
    const content = turn.content.slice(0, DRAFT_TURN_CHARS)
    const last = messages[messages.length - 1]
    if (last && last.role === role) last.content += `\n\n${content}`
    else messages.push({ role, content })
  }
  // El mensaje actual ya puede venir como último turno del historial: no duplicarlo.
  const last = messages[messages.length - 1]
  if (last && last.role === 'user' && last.content.endsWith(input.slice(0, DRAFT_TURN_CHARS)))
    messages.pop()

  const current = reply ? renderDraftReply(input, reply.slice(0, DRAFT_TURN_CHARS)) : input
  const prev = messages[messages.length - 1]
  if (prev && prev.role === 'user') prev.content += `\n\n${current}`
  else messages.push({ role: 'user', content: current })
  return messages
}

/**
 * Respaldo de rutas cuando el LLM no declaró `output`: primero el mensaje, luego la respuesta
 * del orquestador y luego los turnos previos (del más reciente al más antiguo).
 * Se queda con el primer texto que nombre rutas existentes.
 */
export function fallbackDraftOutput(
  input: string,
  root: string,
  context?: NaturalDraftContext,
): string[] {
  const sources = [input]
  if (context?.assistantReply) sources.push(context.assistantReply)
  const turns = context?.history ?? []
  for (let i = turns.length - 1; i >= 0; i--) {
    const content = turns[i]?.content
    if (typeof content === 'string') sources.push(content)
  }
  for (const text of sources) {
    const paths = extractMentionedPaths(text, root)
    if (paths.length) return paths
  }
  return []
}

/** Extracts existing, project-confined file paths explicitly mentioned by the user. */
export function extractMentionedPaths(input: string, root: string): string[] {
  let realRoot: string
  try {
    realRoot = realpathSync(root)
  } catch {
    return []
  }

  const paths: string[] = []
  const seen = new Set<string>()
  for (const token of input.match(/\S+/g) ?? []) {
    const candidate = token.replace(/^["'([{<`*]+/, '').replace(/["'`*.,;:!?)}>\]]+$/, '')
    if (!candidate || (!candidate.includes('/') && !/\.[^/]+$/.test(candidate))) continue
    if (isAbsolute(candidate) || candidate.split('/').includes('..')) continue

    try {
      const realCandidate = realpathSync(join(realRoot, candidate))
      const rel = relative(realRoot, realCandidate)
      if (!rel || rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) continue
      // Salidas de tarea con `/` en todo SO: el contrato las compara con rutas de git.
      const normalized = rel.split(sep).join('/')
      if (!seen.has(normalized)) {
        seen.add(normalized)
        paths.push(normalized)
      }
    } catch {
      // Missing or unreadable tokens are not task outputs.
    }
  }
  return paths
}

/** Removes declared outputs ignored by the project's Git rules. */
export function dropIgnoredOutputs(root: string, output: string[]): string[] {
  return output.filter((path) => git(['check-ignore', '-q', '--', path], root).exitCode !== 0)
}

export function buildDraftSystemPrompt(parts: {
  projectCtx: string
  tasksSummary: string
  skillsSummary: string
  hasContext: boolean
}): string {
  return renderDraftSystem(parts)
}

// D.7 (Mes 22) — extraído de handleApiNatural para que el auto-flow del chat
// (handlers/chat.ts) pueda pedir el mismo draft por lenguaje natural sin pasar
// por una Request/Response HTTP. handleApiNatural queda como wrapper delgado.
async function buildNaturalDraft(
  input: string,
  root = process.cwd(),
  context?: NaturalDraftContext,
  signal?: AbortSignal,
  /** Agente del chat: hace de Orquestador cuando el rol no está asignado. */
  orchestratorFallback?: RoleAssignment,
): Promise<NaturalDraft> {
  const projectCtx = (await refreshProjectContext(root))?.agentsMd ?? ''
  let tasksSummary = ''
  try {
    const file = loadTasks(root)
    tasksSummary = (file.tasks as any[])
      .slice(0, 15)
      .map((t: any) => `- ${t.id}: ${t.description}`)
      .join('\n')
  } catch {}

  const skillCandidateInfos = listAllSkillCandidates(root)
  const skillsSummary = renderSkillCatalog(skillCandidateInfos)

  const systemPrompt = buildDraftSystemPrompt({
    projectCtx,
    tasksSummary,
    skillsSummary,
    hasContext: Boolean(context),
  })

  const orchestrator = roleClient(
    loadOrcheConfig(root),
    'orchestrator',
    { cwd: root },
    orchestratorFallback,
  )
  const resp = await orchestrator.provider.chat({
    model: orchestrator.model,
    system: systemPrompt,
    messages: buildDraftMessages(input, context),
    signal,
  })
  const raw = resp.text
    .replace(/^```(?:json)?\n?/, '')
    .replace(/\n?```$/, '')
    .trim()
  const draft = JSON.parse(raw) as {
    id: string
    description: string
    output: string[]
    skill_candidates?: unknown
    task_class?: unknown
  }
  draft.id =
    (draft.id || '')
      .toLowerCase()
      .replace(/[^a-z0-9-]/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 64) || 'nueva-tarea'
  if (!Array.isArray(draft.output)) draft.output = []
  if (draft.output.length === 0) draft.output = fallbackDraftOutput(input, root, context)
  draft.output = dropIgnoredOutputs(
    root,
    draft.output.filter((f) => typeof f === 'string'),
  )

  // Fail-safe: solo se aceptan ids que existen de verdad — un id inventado
  // por el LLM se descarta como si no hubiera dicho nada (mismo espíritu
  // que needsClarify/el clasificador de intención del Mes 18).
  const validIds = new Set(skillCandidateInfos.map((s) => s.id))
  const rawCandidates = Array.isArray(draft.skill_candidates) ? draft.skill_candidates : []
  const skillCandidates = rawCandidates.filter(
    (id): id is string => typeof id === 'string' && validIds.has(id),
  )
  const skillOptions = skillCandidateInfos
    .filter((s) => skillCandidates.includes(s.id))
    .map((s) => ({ id: s.id, name: s.name, description: s.description }))

  return {
    id: draft.id,
    description: draft.description,
    output: draft.output,
    skillCandidates,
    skillOptions,
    taskClass: parseDraftTaskClass(draft.task_class),
  }
}

const taskProposalClassification = z.object({
  id: z.string(),
  task_class: z.unknown().optional(),
  skill_candidates: z.unknown().optional(),
})

export async function classifyTaskProposal(
  proposals: Pick<CreateTaskArgs, 'description' | 'outputs' | 'acceptance_criteria'>[],
  root: string,
  signal?: AbortSignal,
  orchestratorFallback?: RoleAssignment,
): Promise<Pick<NaturalDraft, 'id' | 'taskClass' | 'skillOptions'> | undefined> {
  try {
    let existingIds: string[] = []
    try {
      existingIds = loadTasks(root).tasks.map(({ id }) => id)
    } catch {}

    const skills = listAllSkillCandidates(root)
    const system = renderClassifyProposal(
      existingIds,
      skills.map(({ id, description }) => `- ${id} — ${description}`),
    )
    const orchestrator = roleClient(
      loadOrcheConfig(root),
      'orchestrator',
      { cwd: root },
      orchestratorFallback,
    )
    const { text } = await orchestrator.provider.chat({
      model: orchestrator.model,
      system,
      messages: [{ role: 'user', content: JSON.stringify(proposals) }],
      signal,
    })
    const parsed = parseJson(taskProposalClassification, text)
    if (!parsed.ok) return undefined
    const classification = parsed.data
    const id = classification.id
      .toLowerCase()
      .replace(/[^a-z0-9-]/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 64)
    if (!id) return undefined
    const candidates = Array.isArray(classification.skill_candidates)
      ? classification.skill_candidates
      : []
    return {
      id,
      taskClass: parseDraftTaskClass(classification.task_class),
      skillOptions: skills
        .filter((skill) => candidates.includes(skill.id))
        .map(({ id, name, description }) => ({ id, name, description })),
    }
  } catch {
    signal?.throwIfAborted()
    return undefined
  }
}

async function handleApiNatural(req: Request, root = process.cwd()): Promise<Response> {
  let body: { input: string }
  try {
    body = (await req.json()) as { input: string }
  } catch {
    return errorResponse('Invalid JSON', 400)
  }
  const input = body.input?.trim()
  if (!input) return errorResponse('input is required', 400)
  try {
    return jsonResponse(await buildNaturalDraft(input, root))
  } catch (e: any) {
    return errorResponse(`LLM draft failed: ${e.message}`, 502)
  }
}

export {
  buildNaturalDraft,
  handleApiNatural,
  handleApiProjectContextCreate,
  handleApiProjectContextGet,
  handleApiProjectDetect,
  handleApiProjectGit,
  listAllSkillCandidates,
}
