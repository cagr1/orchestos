import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { badRequest, readBody, z } from '../../boundary/index.ts'
import { loadOrcheConfig } from '../../config/load.ts'
import { readUserProfile } from '../../config/user-profile.ts'
import type { getProvider } from '../../providers/index.ts'
import type { ChatMessage, ChatResponse } from '../../providers/openrouter.ts'
import { chat as realOpenrouterChat } from '../../providers/openrouter.ts'
import { roleClient } from '../../router/role-runner.ts'
import { cliChatAdapterFor } from '../../run/executors/chat-adapters.ts'
import { compileSkill } from '../../skills/compile.ts'
import {
  describeSkills,
  downloadSkill,
  installSkill,
  isSkillInstalled,
  removeLibrarySkill,
  resolveSkillLink,
  SkillImportError,
} from '../../skills/library-import.ts'
import {
  getSkillPath,
  getSkillState,
  getUserSkillsDir,
  isSkillActive,
  listProSkillFiles,
  listSkillFilesWithOrigin,
  loadSkill,
  resolveProSkillPath,
  resolveSkillPath,
  type SkillDef,
  setSkillEnabled,
  validateSkill,
} from '../../skills/registry.ts'
import { isTaskClass } from '../../tasks/schema.ts'

// Mutable reference for test injection — same pattern as run-graph.ts __setRunGraphForTests.
// Bun's mock.module() on a shared provider module would leak across test files; this
// keeps the fake scoped to the single test file that calls __setChatForTests.
let chatImpl: (opts: {
  model: string
  system: string
  messages: ChatMessage[]
}) => Promise<ChatResponse> = realOpenrouterChat

function auxiliaryClient(root: string) {
  const config = loadOrcheConfig(root)
  const deps =
    chatImpl === realOpenrouterChat
      ? undefined
      : {
          getProvider: (name: string) =>
            ({ name, chat: chatImpl }) as ReturnType<typeof getProvider>,
        }
  return roleClient(config, 'auxiliary', { cwd: root, deps })
}

import { parse, stringify } from 'yaml'
import { db } from '../../db/sqlite.ts'
import {
  fetchRegistryEntry,
  fetchRegistryList,
  fetchRegistrySkillContent,
} from '../../skills/fetch.ts'
import { errorResponse, jsonResponse } from '../http.ts'
import {
  CURATOR_SYSTEM,
  curatorRetryMessage,
  IMPORT_SYSTEM,
  importFixMessage,
} from '../prompts/curator.ts'
import { checkSsrSafe } from '../ssrf.ts'
import type {
  MutationResult,
  RegistryImportResponse,
  RegistryListResponse,
  SkillBuildResponse,
  SkillCurateResponse,
  SkillImportResponse,
  SkillProRow,
  SkillRow,
  SkillWhen,
} from '../types.ts'

/** El revisor la usa como método propio: apagarla no cambiaría nada. */
const REVIEWER_SKILL = 'qa-structured'
/** Cargadas por perfil cuando el usuario no programa, activadas o no. */
const PROFILE_SKILLS = new Set(['grilling', 'security-audit'])

/** Todo lo que se puede usar en ejecución: el catálogo y las pro que no tapa. */
function listUsableSkillFiles(root: string) {
  const stem = (path: string) => basename(path).replace(/\.ya?ml$/, '')
  const files = listSkillFilesWithOrigin(root).map((entry) => ({ ...entry, key: stem(entry.path) }))
  const ordinary = new Set(files.map(({ key }) => key))
  const ownPro = join(root, 'skills', 'pro')
  for (const path of listProSkillFiles(root)) {
    if (ordinary.has(stem(path))) continue
    const origin = dirname(path) === ownPro ? ('project' as const) : ('built-in' as const)
    files.push({ path, origin, key: stem(path) })
  }
  return files
}

function skillWhen(skill: SkillDef, profileDefault: boolean, chat?: boolean): SkillWhen {
  if (skill.id === REVIEWER_SKILL) return { kind: 'always' }
  if (profileDefault) return { kind: 'profile' }
  const activation = skill.activation
  if (activation?.mode === 'automatic')
    return {
      kind: 'automatic',
      phases: activation.phases ?? [],
      triggers: activation.triggers ?? [],
    }
  return { kind: 'matched', ...(chat !== undefined && { chat }) }
}

function handleApiSkillsList(root = process.cwd(), projectId: string | null = null): Response {
  try {
    const files = listUsableSkillFiles(root)
    const state = getSkillState(root)
    const userDoesNotCode = readUserProfile().codes === false
    const chatAgent = loadOrcheConfig(root).roles.orchestrator?.agent
    const chatReadsSkills = !!cliChatAdapterFor(chatAgent)?.chat
    const skills: SkillRow[] = []
    for (const { path: f, origin, key } of files) {
      try {
        const s = loadSkill(f)
        const profileDefault = userDoesNotCode && PROFILE_SKILLS.has(key)
        skills.push({
          id: s.id,
          phases: s.activation?.mode === 'automatic' ? (s.activation.phases ?? []) : [],
          origin,
          enabled:
            key === REVIEWER_SKILL ||
            isSkillActive(key, origin, state) ||
            (profileDefault && !state.disabled.has(key)),
          name: s.name,
          description: s.description,
          version: s.version,
          targets: [...s.targets],
          instructionSummary:
            s.instructions.length > 100 ? `${s.instructions.slice(0, 100)}...` : s.instructions,
          when: skillWhen(
            s,
            profileDefault,
            origin === 'user-library' ? chatReadsSkills : undefined,
          ),
          when_to_use: s.when_to_use ?? [],
          usageRuns:
            db
              .query<{ count: number }, [string, string | null]>(
                'SELECT COUNT(*) AS count FROM runs WHERE skill_id = ? AND project_id IS ?',
              )
              .get(s.id, projectId)?.count ?? 0,
        })
      } catch {}
    }
    return jsonResponse(skills)
  } catch (e: any) {
    return errorResponse(e.message, 500)
  }
}

function handleApiSkillsGet(url: URL, root = process.cwd()): Response {
  const m = url.pathname.match(/^\/api\/skills\/([^/]+)$/)
  if (!m?.[1]) return errorResponse('Missing skill id', 400)
  const id: string = m[1]
  const path = resolveSkillPath(id, root)
  if (!existsSync(path)) return errorResponse('Skill not found', 404)
  try {
    const skill = loadSkill(path)
    return jsonResponse(skill)
  } catch (e: any) {
    return errorResponse(e.message, 500)
  }
}

function handleApiSkillsExport(url: URL, root = process.cwd()): Response {
  const m = url.pathname.match(/^\/api\/skills\/([^/]+)\/export$/)
  if (!m?.[1]) return errorResponse('Missing skill id', 400)
  const id: string = m[1]
  const path = resolveSkillPath(id, root)
  if (!existsSync(path)) return errorResponse('Skill not found', 404)
  try {
    const yaml = readFileSync(path, 'utf-8')
    return new Response(yaml, {
      status: 200,
      headers: {
        'Content-Type': 'application/x-yaml; charset=utf-8',
        'Content-Disposition': `attachment; filename="${encodeURIComponent(id)}.yaml"`,
      },
    })
  } catch (e: any) {
    return errorResponse(e.message, 500)
  }
}

async function handleApiSkillsCreate(req: Request, root = process.cwd()): Promise<Response> {
  let body: Record<string, unknown>
  try {
    body = (await req.json()) as Record<string, unknown>
  } catch {
    return errorResponse('Invalid JSON', 400)
  }

  const id = body.id as string
  if (!id || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(id)) {
    return errorResponse('Invalid id — must be kebab-case', 400)
  }

  const path = getSkillPath(id, root)
  if (existsSync(path)) return errorResponse('Skill already exists', 409)

  try {
    const validated = validateSkill(body, `api:${id}`)
    const yaml = stringify(validated, { lineWidth: 120 })
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, yaml, 'utf-8')
    return jsonResponse({ ok: true, id } satisfies MutationResult)
  } catch (e: any) {
    return errorResponse(e.message, 400)
  }
}

async function handleApiSkillsUpdate(
  req: Request,
  url: URL,
  root = process.cwd(),
): Promise<Response> {
  const m = url.pathname.match(/^\/api\/skills\/([^/]+)$/)
  if (!m?.[1]) return errorResponse('Missing skill id', 400)
  const id: string = m[1]
  // O.1 — existe si está en el proyecto O centralizada, pero se escribe SIEMPRE
  // en el proyecto: editar una skill centralizada desde otro repo crea una
  // copia local que la pisa (copy-on-write), nunca muta la instalación.
  if (!existsSync(resolveSkillPath(id, root))) return errorResponse('Skill not found', 404)
  const path = getSkillPath(id, root)

  let body: Record<string, unknown>
  try {
    body = (await req.json()) as Record<string, unknown>
  } catch {
    return errorResponse('Invalid JSON', 400)
  }

  try {
    if (body.id !== undefined && body.id !== id)
      return errorResponse(`skill id "${body.id}" does not match URL id "${id}"`, 400)
    const validated = validateSkill({ ...body, id }, `api:${id}`)
    const yaml = stringify(validated, { lineWidth: 120 })
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, yaml, 'utf-8')
    return jsonResponse({ ok: true, id } satisfies MutationResult)
  } catch (e: any) {
    return errorResponse(e.message, 400)
  }
}

async function handleApiSkillsDelete(
  req: Request,
  url: URL,
  root = process.cwd(),
): Promise<Response> {
  const m = url.pathname.match(/^\/api\/skills\/([^/]+)$/)
  if (!m?.[1]) return errorResponse('Missing skill id', 400)
  const id: string = m[1]
  // O.1 — borrar SOLO toca el proyecto, nunca la instalación de OrchestOS: si
  // la skill resuelve únicamente contra la carpeta central, borrarla desde este
  // proyecto la haría desaparecer de todos los demás. Se rechaza explícito en
  // vez de fallar en silencio o de mutar la instalación.
  const path = getSkillPath(id, root)
  if (!existsSync(path)) {
    if (existsSync(resolveSkillPath(id, root))) {
      return errorResponse(
        `"${id}" is a centrally installed skill — it can't be deleted from this project`,
        409,
      )
    }
    return errorResponse('Skill not found', 404)
  }

  const parsed = await readBody(z.object({ confirm: z.boolean().optional() }), req)
  if (!parsed.ok)
    return badRequest(
      parsed.error === 'invalid JSON body'
        ? 'Invalid JSON'
        : parsed.error.startsWith('confirm:')
          ? 'Confirmation required — send { confirm: true }'
          : parsed.error,
    )
  const body = parsed.data
  if (body.confirm !== true)
    return errorResponse('Confirmation required — send { confirm: true }', 400)

  try {
    unlinkSync(path)
    return jsonResponse({ ok: true, id } satisfies MutationResult)
  } catch (e: any) {
    return errorResponse(e.message, 500)
  }
}

function handleApiSkillsBuild(url: URL, root = process.cwd()): Response {
  const m = url.pathname.match(/^\/api\/skills\/([^/]+)\/build$/)
  if (!m?.[1]) return errorResponse('Missing skill id', 400)
  const id: string = m[1]
  const path = resolveSkillPath(id, root)
  if (!existsSync(path)) return errorResponse('Skill not found', 404)

  try {
    const skill = loadSkill(path)
    const paths = compileSkill(skill, undefined, undefined, root)
    return jsonResponse({ ok: true, paths, skillId: id } satisfies SkillBuildResponse)
  } catch (e: any) {
    return jsonResponse(
      { ok: false, paths: [], skillId: id, error: e.message } as SkillBuildResponse & {
        error: string
      },
      500,
    )
  }
}

function handleApiSkillsProList(root = process.cwd()): Response {
  try {
    const files = listProSkillFiles(root)
    const skills: SkillProRow[] = []
    for (const f of files) {
      try {
        const s = loadSkill(f)
        skills.push({
          id: s.id,
          name: s.name,
          description: s.description,
          targets: [...s.targets],
          imported: existsSync(getSkillPath(s.id, root)),
        })
      } catch {}
    }
    return jsonResponse(skills)
  } catch (e: any) {
    return errorResponse(e.message, 500)
  }
}

function handleApiSkillsProImport(url: URL, root = process.cwd()): Response {
  const m = url.pathname.match(/^\/api\/skills\/pro\/([^/]+)\/import$/)
  if (!m?.[1]) return errorResponse('Missing skill id', 400)
  const id: string = m[1]

  const proPath = resolveProSkillPath(id, root)
  if (!existsSync(proPath)) return errorResponse('Pro skill not found', 404)

  const targetPath = getSkillPath(id, root)
  if (existsSync(targetPath)) return errorResponse('Skill already exists', 409)

  try {
    const skill = loadSkill(proPath)
    const yaml = stringify(skill, { lineWidth: 120 })
    mkdirSync(dirname(targetPath), { recursive: true })
    writeFileSync(targetPath, yaml, 'utf-8')
    return jsonResponse({ ok: true, id } satisfies MutationResult)
  } catch (e: any) {
    return errorResponse(e.message, 500)
  }
}

// Test harnesses inject a URL probe; production always uses checkSsrSafe.
let libraryUrlCheck: typeof checkSsrSafe = checkSsrSafe
export function __setLibraryUrlCheckForTests(check: typeof checkSsrSafe = checkSsrSafe): void {
  libraryUrlCheck = check
}

const libraryLinkSchema = z.object({
  url: z.string().min(1),
  paths: z.array(z.string()).min(1).max(100).optional(),
})

async function readLibraryLink(req: Request) {
  const parsed = await readBody(libraryLinkSchema, req)
  if (!parsed.ok) throw new SkillImportError(parsed.error)
  return parsed.data
}

function libraryError(error: unknown): Response {
  const status = error instanceof SkillImportError ? error.status : 400
  return errorResponse(error instanceof Error ? error.message : String(error), status)
}

async function handleApiSkillsLibraryFind(req: Request): Promise<Response> {
  try {
    const { url } = await readLibraryLink(req)
    const found = await resolveSkillLink(url, libraryUrlCheck)
    return jsonResponse(await describeSkills(found, getUserSkillsDir()))
  } catch (error) {
    return libraryError(error)
  }
}

async function handleApiSkillsLibrary(req: Request): Promise<Response> {
  try {
    const { url, paths } = await readLibraryLink(req)
    const found = await resolveSkillLink(url, libraryUrlCheck)
    if (!paths && found.length > 1)
      return errorResponse(`This link has ${found.length} skills — choose which to add`, 400)
    const chosen = paths
      ? [...new Set(paths)].map((path) => {
          const skill = found.find((candidate) => candidate.path === path)
          if (!skill) throw new SkillImportError(`No skill at "${path}"`, 404)
          return skill
        })
      : found
    // Everything is downloaded and checked before the first write.
    const downloads = []
    for (const skill of chosen) downloads.push(await downloadSkill(skill, libraryUrlCheck))
    const dir = getUserSkillsDir()
    const ids = downloads.map(({ skill }) => skill.id)
    if (new Set(ids).size !== ids.length || ids.some((id) => isSkillInstalled(dir, id)))
      return errorResponse('Skill already exists', 409)
    const added: string[] = []
    try {
      for (const download of downloads) {
        installSkill(dir, download)
        added.push(download.skill.id)
      }
    } catch (error) {
      for (const id of added) removeLibrarySkill(dir, id)
      throw error
    }
    return jsonResponse({
      ok: true,
      id: ids[0],
      ids,
      skill: downloads[0]?.skill,
      warnings: downloads.flatMap(({ warnings }) => warnings),
    })
  } catch (error) {
    return libraryError(error)
  }
}

async function handleApiSkillsLibraryRemove(req: Request, url: URL): Promise<Response> {
  const id = url.pathname.match(/^\/api\/skills\/library\/([a-z0-9]+(?:-[a-z0-9]+)*)$/)?.[1]
  if (!id) return errorResponse('Invalid skill id', 400)
  const parsed = await readBody(z.object({ confirm: z.literal(true) }), req)
  if (!parsed.ok) return errorResponse('Confirmation required — send { confirm: true }', 400)
  const dir = getUserSkillsDir()
  if (!isSkillInstalled(dir, id)) return errorResponse('Library skill not found', 404)
  try {
    removeLibrarySkill(dir, id)
    return jsonResponse({ ok: true, id } satisfies MutationResult)
  } catch (error) {
    return errorResponse(error instanceof Error ? error.message : String(error), 500)
  }
}

async function handleApiSkillEnabled(
  req: Request,
  url: URL,
  root = process.cwd(),
): Promise<Response> {
  const id = url.pathname.match(/^\/api\/skills\/([a-z0-9]+(?:-[a-z0-9]+)*)\/enabled$/)?.[1]
  if (!id) return errorResponse('Invalid skill id', 400)
  try {
    const body = await req.json()
    if (typeof body?.enabled !== 'boolean') return errorResponse('enabled must be a boolean', 400)
    if (id === REVIEWER_SKILL)
      return errorResponse('qa-structured is the reviewer method and cannot be turned off', 409)
    const files = listUsableSkillFiles(root)
    const entry =
      files.find(({ key }) => key === id) ??
      files.find(({ path }) => {
        try {
          return loadSkill(path).id === id
        } catch {
          return false
        }
      })
    if (!entry) return errorResponse('Skill not found', 404)
    // El runtime identifica las skills por nombre de archivo.
    setSkillEnabled(entry.key, body.enabled, root)
    return jsonResponse({ ok: true, id, enabled: body.enabled })
  } catch (error: any) {
    return errorResponse(error.message, 400)
  }
}

async function handleApiSkillPhases(
  req: Request,
  url: URL,
  root = process.cwd(),
): Promise<Response> {
  const id = url.pathname.match(/^\/api\/skills\/([a-z0-9]+(?:-[a-z0-9]+)*)\/phases$/)?.[1]
  if (!id) return errorResponse('Invalid skill id', 400)
  try {
    const body = await req.json()
    if (
      !Array.isArray(body?.phases) ||
      !body.phases.every(isTaskClass) ||
      new Set(body.phases).size !== body.phases.length
    )
      return errorResponse('phases must contain unique task classes', 400)
    const entry = listSkillFilesWithOrigin(root).find(
      ({ path, origin }) => origin === 'user-library' && loadSkill(path).id === id,
    )
    if (!entry) return errorResponse('Library skill not found', 404)
    const skill = loadSkill(entry.path)
    if (body.phases.length) {
      skill.activation = {
        mode: 'automatic',
        phases: body.phases,
        ...(skill.activation?.triggers ? { triggers: skill.activation.triggers } : {}),
      }
    } else delete skill.activation
    const validated = validateSkill(skill as unknown as Record<string, unknown>, entry.path)
    const temp = `${entry.path}.${crypto.randomUUID()}.tmp`
    try {
      writeFileSync(temp, stringify(validated, { lineWidth: 120 }), 'utf8')
      renameSync(temp, entry.path)
    } finally {
      if (existsSync(temp)) unlinkSync(temp)
    }
    return jsonResponse({ ok: true, id, phases: body.phases })
  } catch (error: any) {
    return errorResponse(error.message, 400)
  }
}

async function handleApiSkillsImport(req: Request, root = process.cwd()): Promise<Response> {
  let body: { type?: string; url?: string; yaml?: string }
  try {
    body = (await req.json()) as { type?: string; url?: string; yaml?: string }
  } catch {
    return errorResponse('Invalid JSON', 400)
  }

  let rawYaml: string
  let sourceDesc: string

  if (body.type === 'url') {
    if (!body.url) return errorResponse('url is required', 400)
    sourceDesc = `URL: ${body.url}`
    try {
      const parsed = new URL(body.url)
      const ssrfBlock = await checkSsrSafe(parsed)
      if (ssrfBlock) return errorResponse(ssrfBlock, 400)
      const resp = await fetch(body.url, { redirect: 'error', signal: AbortSignal.timeout(15000) })
      if (!resp.ok) return errorResponse(`HTTP ${resp.status} fetching URL`, 400)
      const contentLength = Number(resp.headers.get('content-length') ?? 0)
      if (contentLength > 256 * 1024)
        return errorResponse('Fetched skill exceeds the 256 KB limit', 413)
      rawYaml = (await resp.text()).slice(0, 256 * 1024)
    } catch (e: any) {
      return errorResponse(`Failed to fetch URL: ${e.message}`, 400)
    }
  } else if (body.type === 'yaml') {
    if (!body.yaml) return errorResponse('yaml content is required', 400)
    sourceDesc = 'pasted YAML'
    rawYaml = body.yaml
  } else {
    return errorResponse('type must be "url" or "yaml"', 400)
  }

  let parsed: Record<string, unknown>
  try {
    parsed = parse(rawYaml) as Record<string, unknown>
  } catch (e: any) {
    return normalizeImport(rawYaml, `YAML syntax error: ${e.message}`, sourceDesc, root)
  }

  if (typeof parsed.id === 'string') {
    parsed.id = parsed.id
      .toLowerCase()
      .replace(/[^a-z0-9-]/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '')
  }

  try {
    const validated = validateSkill(parsed, 'import')
    return jsonResponse({
      ok: true,
      skill: { ...validated },
      normalized: false,
      warnings: [],
      iterations: 0,
    } satisfies SkillImportResponse)
  } catch (e: any) {
    return normalizeImport(rawYaml, e.message, sourceDesc, root)
  }
}

async function normalizeImport(
  rawYaml: string,
  error: string,
  sourceDesc: string,
  root: string,
  registryId?: string,
): Promise<Response> {
  const MAX_RETRIES = 2
  let lastError = error

  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    const userMessage = importFixMessage(attempt, rawYaml, lastError)

    let raw: string
    try {
      const client = auxiliaryClient(root)
      const resp = await client.provider.chat({
        model: client.model,
        system: IMPORT_SYSTEM,
        messages: [{ role: 'user', content: userMessage }],
      })
      raw = resp.text
        .replace(/^```(?:json)?\n?/, '')
        .replace(/\n?```$/, '')
        .trim()
    } catch (e: any) {
      return errorResponse(`LLM normalization failed: ${e.message}`, 502)
    }

    let draft: Record<string, unknown>
    try {
      draft = JSON.parse(raw) as Record<string, unknown>
    } catch {
      lastError = 'Response was not valid JSON'
      continue
    }

    if (typeof draft.id === 'string') {
      draft.id = draft.id
        .toLowerCase()
        .replace(/[^a-z0-9-]/g, '-')
        .replace(/-+/g, '-')
        .replace(/^-|-$/g, '')
    }

    try {
      const validated = validateSkill(
        registryId === undefined ? draft : { ...draft, id: registryId },
        'import',
      )
      return jsonResponse({
        ok: true,
        skill: { ...validated },
        normalized: true,
        warnings: [`Original ${sourceDesc} had issues: ${error}. Fixed by AI curator.`],
        iterations: attempt + 1,
      } satisfies SkillImportResponse)
    } catch (e: any) {
      lastError = e.message
    }
  }

  return jsonResponse(
    {
      ok: false,
      error: `Could not normalize after ${MAX_RETRIES + 1} attempts: ${lastError}`,
      normalized: false,
      warnings: [],
      iterations: MAX_RETRIES + 1,
    } satisfies SkillImportResponse,
    422,
  )
}

async function handleApiSkillsRegistryList(): Promise<Response> {
  try {
    const items = await fetchRegistryList()
    const skills = items.map((item) => ({
      id: item.id,
      name: item.name,
      description: item.description,
      source: item.source,
      fileCount: item.fileCount,
      bundleHash: item.bundleHash,
      reviewStatus:
        item.reviewStatus === 'approved' ||
        item.reviewStatus === 'pending' ||
        item.reviewStatus === 'rejected'
          ? (item.reviewStatus as 'approved' | 'pending' | 'rejected')
          : ('pending' as const),
    }))
    return jsonResponse({
      ok: true,
      skills,
      count: skills.length,
      generatedAt: new Date().toISOString(),
    } satisfies RegistryListResponse)
  } catch (e: any) {
    return errorResponse(`Registry unavailable: ${e.message}`, 502)
  }
}

async function handleApiSkillsRegistryImport(
  _req: Request,
  url: URL,
  root = process.cwd(),
): Promise<Response> {
  const m = url.pathname.match(/^\/api\/skills\/registry\/([^/]+)\/import$/)
  if (!m?.[1]) return errorResponse('Missing skill id', 400)
  const id: string = m[1]
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(id)) return errorResponse('invalid skill id', 400)

  const targetPath = getSkillPath(id, root)
  if (existsSync(targetPath)) return errorResponse('Skill already exists', 409)

  let rawContent: string
  try {
    const entry = await fetchRegistryEntry(id)
    if (!entry) return errorResponse('Skill not found in registry', 404)
    if (entry.review?.status === 'rejected')
      return errorResponse('Skill was rejected by registry review', 409)
    rawContent = await fetchRegistrySkillContent(id)
  } catch (e: any) {
    return errorResponse(`Failed to fetch skill from registry: ${e.message}`, 502)
  }

  // Try direct parse first (some SKILL.md frontmatter may be valid SkillDef)
  let parsed: Record<string, unknown>
  try {
    parsed = parse(rawContent) as Record<string, unknown>
    parsed.id = id
    const validated = validateSkill(parsed, `registry:${id}`)
    // Valid as-is — save directly
    const yaml = stringify(validated, { lineWidth: 120 })
    mkdirSync(dirname(targetPath), { recursive: true })
    writeFileSync(targetPath, yaml, 'utf-8')
    return jsonResponse({
      ok: true,
      id,
      normalized: false,
      warnings: [],
    } satisfies RegistryImportResponse)
  } catch {
    // Needs AI normalization
  }

  return normalizeImport(
    rawContent,
    'SKILL.md format — needs SkillDef conversion',
    `Registry: ${id}`,
    root,
    id,
  ).then(async (resp) => {
    const data = (await resp.json()) as {
      ok: boolean
      skill?: Record<string, unknown>
      error?: string
      normalized: boolean
      warnings: string[]
      iterations: number
    }
    if (data.ok && data.skill) {
      const validated = validateSkill({ ...data.skill, id }, `registry:${id}`)
      const yaml = stringify(validated, { lineWidth: 120 })
      mkdirSync(dirname(targetPath), { recursive: true })
      writeFileSync(targetPath, yaml, 'utf-8')
      return jsonResponse({
        ok: true,
        id,
        normalized: data.normalized,
        warnings: data.warnings || [],
      } satisfies RegistryImportResponse)
    }
    return jsonResponse(
      {
        ok: false,
        error: data.error || 'Normalization failed',
        normalized: false,
        warnings: [],
      } satisfies RegistryImportResponse,
      422,
    )
  })
}

async function handleApiSkillsCurate(req: Request, root = process.cwd()): Promise<Response> {
  let body: { text?: string }
  try {
    body = (await req.json()) as { text?: string }
  } catch {
    return errorResponse('Invalid JSON', 400)
  }
  const text = body.text?.trim()
  if (!text) return errorResponse('text is required', 400)

  const MAX_RETRIES = 2
  let lastError = ''

  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    const userMessage = curatorRetryMessage(attempt, text, lastError)

    let raw: string
    try {
      const client = auxiliaryClient(root)
      const resp = await client.provider.chat({
        model: client.model,
        system: CURATOR_SYSTEM,
        messages: [{ role: 'user', content: userMessage }],
      })
      raw = resp.text
        .replace(/^```(?:json)?\n?/, '')
        .replace(/\n?```$/, '')
        .trim()
    } catch (e: any) {
      return errorResponse(`LLM call failed: ${e.message}`, 502)
    }

    let draft: Record<string, unknown>
    try {
      draft = JSON.parse(raw) as Record<string, unknown>
    } catch {
      lastError = 'Response was not valid JSON'
      continue
    }

    if (typeof draft.id === 'string') {
      draft.id = draft.id
        .toLowerCase()
        .replace(/[^a-z0-9-]/g, '-')
        .replace(/-+/g, '-')
        .replace(/^-|-$/g, '')
    }

    try {
      const validated = validateSkill(draft, 'curate')
      return jsonResponse({
        ok: true,
        skill: { ...validated },
        iterations: attempt + 1,
      } satisfies SkillCurateResponse)
    } catch (e: any) {
      lastError = e.message
    }
  }

  return jsonResponse(
    {
      ok: false,
      error: `Curator failed after ${MAX_RETRIES + 1} attempts: ${lastError}`,
      iterations: MAX_RETRIES + 1,
    } satisfies SkillCurateResponse,
    422,
  )
}

/** Test-only: swap chat implementation without touching the shared module graph. */
function __setChatForTests(
  fn: (opts: { model: string; system: string; messages: ChatMessage[] }) => Promise<ChatResponse>,
): void {
  chatImpl = fn
}
/** Test-only: restore the real chat implementation. */
function __resetChatForTests(): void {
  chatImpl = realOpenrouterChat
}

export {
  __resetChatForTests,
  __setChatForTests,
  handleApiSkillEnabled,
  handleApiSkillPhases,
  handleApiSkillsBuild,
  handleApiSkillsCreate,
  handleApiSkillsCurate,
  handleApiSkillsDelete,
  handleApiSkillsExport,
  handleApiSkillsGet,
  handleApiSkillsImport,
  handleApiSkillsLibrary,
  handleApiSkillsLibraryFind,
  handleApiSkillsLibraryRemove,
  handleApiSkillsList,
  handleApiSkillsProImport,
  handleApiSkillsProList,
  handleApiSkillsRegistryImport,
  handleApiSkillsRegistryList,
  handleApiSkillsUpdate,
}
