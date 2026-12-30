import { existsSync, linkSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { stringify } from 'yaml'
import { parseJson, z } from '../boundary/index.ts'
import { convertSkillMarkdown, readSkillFrontmatter, skillId } from './markdown-import.ts'
import { LIBRARY_SKILL_MAX_BYTES, type SkillDef } from './registry.ts'

export const SKILL_MAX_FILES = 200
export const SKILL_MAX_TOTAL_BYTES = 5 * 1024 * 1024
export const SKILL_MAX_FILE_BYTES = 1024 * 1024
const MAX_LISTED_SKILLS = 100
const MAX_API_BYTES = 10 * 1024 * 1024

export class SkillImportError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message)
  }
}

export type SkillLink =
  | { kind: 'file'; url: URL; sourceUrl: string }
  | {
      kind: 'github'
      owner: string
      repo: string
      /** `repo` = whole repository; `tree` = a folder; `file` = one SKILL.md. */
      mode: 'repo' | 'tree' | 'file'
      /** Ref followed by path, still unsplit: a branch name may contain `/`. */
      rest: string[]
      /** Set when the link itself says whether the ref is a branch or a tag. */
      refKind?: 'heads' | 'tags'
    }

/** Returns why the URL must not be fetched, or null. */
export type UrlCheck = (url: URL) => Promise<string | null>

const EXPECTED = 'Expected a GitHub repository, folder or SKILL.md link'

function segment(value: string): string {
  const decoded = decodeURIComponent(value)
  if (decoded === '.' || decoded === '..' || /[/\\\0]/.test(decoded))
    throw new SkillImportError('Skill URL has an invalid path')
  return decoded
}

export function parseSkillLink(input: string): SkillLink {
  const text = input.trim()
  const short = text.match(/^([A-Za-z0-9-]+)\/([A-Za-z0-9._-]+)$/)
  const [, shortOwner, shortRepo] = short ?? []
  if (shortOwner && shortRepo) return repoLink(shortOwner, shortRepo)
  if (!URL.canParse(text)) throw new SkillImportError(EXPECTED)
  const url = new URL(text)
  if (url.protocol !== 'https:' && url.protocol !== 'http:')
    throw new SkillImportError('Skill URL must use HTTP or HTTPS')
  if (url.username || url.password)
    throw new SkillImportError('Skill URL must not contain credentials')
  const parts = url.pathname.split('/').filter(Boolean)
  if (url.hostname === 'github.com' || url.hostname === 'www.github.com') {
    const [owner, repo, kind, ...rest] = parts.map(segment)
    if (!owner || !repo) throw new SkillImportError(EXPECTED)
    if (!kind) return repoLink(owner, repo)
    if (kind === 'tree' && rest.length)
      return { ...repoLink(owner, repo), mode: 'tree', rest } as SkillLink
    if (kind === 'blob' && rest.length >= 2 && rest.at(-1) === 'SKILL.md')
      return { ...repoLink(owner, repo), mode: 'file', rest } as SkillLink
    throw new SkillImportError(EXPECTED)
  }
  if (parts.at(-1) !== 'SKILL.md') throw new SkillImportError('Expected a SKILL.md URL')
  if (url.hostname === 'raw.githubusercontent.com' && parts.length >= 4) {
    const [owner, repo, ...rest] = parts.map(segment)
    if (!owner || !repo) throw new SkillImportError(EXPECTED)
    const [prefix, refKind] = rest
    if (prefix === 'refs' && (refKind === 'heads' || refKind === 'tags'))
      return { ...repoLink(owner, repo), mode: 'file', rest: rest.slice(2), refKind } as SkillLink
    return { ...repoLink(owner, repo), mode: 'file', rest } as SkillLink
  }
  return { kind: 'file', url, sourceUrl: new URL('.', url).href }
}

function repoLink(owner: string, repo: string): SkillLink {
  const name = repo.replace(/\.git$/, '')
  if (!name || name === '.' || name === '..') throw new SkillImportError(EXPECTED)
  return { kind: 'github', owner, repo: name, mode: 'repo', rest: [] }
}

async function request(url: URL, urlCheck: UrlCheck): Promise<Response> {
  const blocked = await urlCheck(url)
  if (blocked) throw new SkillImportError(blocked)
  try {
    return await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(15000) })
  } catch (error: any) {
    throw new SkillImportError(`Could not fetch ${url.hostname}: ${error.message}`)
  }
}

async function readCapped(response: Response, limit: number, tooBig: string): Promise<Buffer> {
  if (Number(response.headers.get('content-length') ?? 0) > limit) {
    await response.body?.cancel()
    throw new SkillImportError(tooBig, 413)
  }
  const reader = response.body?.getReader()
  if (!reader) return Buffer.alloc(0)
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > limit) {
        await reader.cancel()
        throw new SkillImportError(tooBig, 413)
      }
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }
  return Buffer.concat(chunks)
}

async function download(url: URL, urlCheck: UrlCheck, limit: number, tooBig: string) {
  const response = await request(url, urlCheck)
  if (!response.ok) throw new SkillImportError(`HTTP ${response.status} fetching URL`)
  return readCapped(response, limit, tooBig)
}

const encodePath = (path: string) => path.split('/').map(encodeURIComponent).join('/')

async function githubApi<S extends z.ZodType>(
  schema: S,
  path: string,
  urlCheck: UrlCheck,
  missing: string,
): Promise<z.infer<S>> {
  const response = await request(new URL(`https://api.github.com${path}`), urlCheck)
  if (
    response.status === 429 ||
    (response.status === 403 && response.headers.get('x-ratelimit-remaining') === '0')
  )
    throw new SkillImportError('GitHub rate limit reached. Try again later.', 429)
  if (response.status === 404) throw new SkillImportError(missing, 404)
  if (response.status === 409) throw new SkillImportError('This repository has no SKILL.md')
  if (!response.ok) throw new SkillImportError(`GitHub answered HTTP ${response.status}`)
  const body = await readCapped(response, MAX_API_BYTES, 'This repository is too large to list')
  const parsed = parseJson(schema, body.toString('utf8'))
  if (!parsed.ok) throw new SkillImportError('GitHub sent an unreadable answer')
  return parsed.data
}

type GithubLink = Extract<SkillLink, { kind: 'github' }>

const NO_REPO = 'Repository not found. Private repositories are not supported.'

/** Splits `rest` into ref and path, asking GitHub which refs exist when the split is open. */
async function resolveRef(
  link: GithubLink,
  urlCheck: UrlCheck,
): Promise<{ ref: string; rawRef: string; path: string }> {
  const rest = link.mode === 'file' ? link.rest.slice(0, -1) : link.rest
  const split = (length: number, rawPrefix = '') => {
    const ref = rest.slice(0, length).join('/')
    return { ref, rawRef: `${rawPrefix}${ref}`, path: rest.slice(length).join('/') }
  }
  if (!rest.length) return { ref: 'HEAD', rawRef: 'HEAD', path: '' }
  const first = rest[0] ?? ''
  const prefix = link.refKind ? `refs/${link.refKind}/` : ''
  if (rest.length === 1 || /^[0-9a-f]{40}$/.test(first)) return split(1, prefix)
  for (const kind of link.refKind ? [link.refKind] : ['heads', 'tags']) {
    const refs = await githubApi(
      z.array(z.object({ ref: z.string() })),
      `/repos/${link.owner}/${link.repo}/git/matching-refs/${kind}/${encodeURIComponent(first)}`,
      urlCheck,
      NO_REPO,
    )
    const names = new Set(refs.map(({ ref }) => ref.slice(`refs/${kind}/`.length)))
    for (let length = 1; length <= rest.length; length++)
      if (names.has(rest.slice(0, length).join('/')))
        return split(length, length > 1 ? `refs/${kind}/` : prefix)
  }
  return split(1, prefix)
}

export interface FoundSkill {
  /** Skill folder inside the repository; '' is its root. */
  path: string
  sourceUrl: string
  files: Array<{ path: string; size: number; url: URL; symlink: boolean }>
  markdown: () => Promise<string>
}

const treeSchema = z.object({
  truncated: z.boolean().optional(),
  tree: z.array(
    z.object({ path: z.string(), mode: z.string(), type: z.string(), size: z.number().optional() }),
  ),
})

function once<T>(load: () => Promise<T>): () => Promise<T> {
  let value: Promise<T> | undefined
  return () => (value ??= load())
}

function skillMarkdown(url: URL, urlCheck: UrlCheck) {
  return once(async () =>
    (
      await download(
        url,
        urlCheck,
        LIBRARY_SKILL_MAX_BYTES,
        'Fetched skill exceeds the 256 KB limit',
      )
    ).toString('utf8'),
  )
}

export async function resolveSkillLink(input: string, urlCheck: UrlCheck): Promise<FoundSkill[]> {
  const link = parseSkillLink(input)
  if (link.kind === 'file') {
    const markdown = skillMarkdown(link.url, urlCheck)
    await markdown()
    return [
      {
        path: '',
        sourceUrl: link.sourceUrl,
        files: [{ path: 'SKILL.md', size: 0, url: link.url, symlink: false }],
        markdown,
      },
    ]
  }
  const { ref, rawRef, path: base } = await resolveRef(link, urlCheck)
  const listing = await githubApi(
    treeSchema,
    `/repos/${link.owner}/${link.repo}/git/trees/${encodeURIComponent(ref)}?recursive=1`,
    urlCheck,
    ref === 'HEAD' ? NO_REPO : `Branch or tag "${ref}" not found, or the repository is private`,
  )
  if (listing.truncated) throw new SkillImportError('This repository is too large to list')
  const blobs = listing.tree.filter(
    (entry) => entry.type === 'blob' && (!base || entry.path.startsWith(`${base}/`)),
  )
  if (base && !blobs.length) throw new SkillImportError(`Folder "${base}" not found in ${ref}`, 404)
  const folders = blobs
    .filter((entry) => entry.path === 'SKILL.md' || entry.path.endsWith('/SKILL.md'))
    .map((entry) => entry.path.slice(0, -'SKILL.md'.length).replace(/\/$/, ''))
    .filter((folder) => link.mode !== 'file' || folder === base)
    .sort()
  if (!folders.length)
    throw new SkillImportError(
      base ? 'This folder has no SKILL.md' : 'This repository has no SKILL.md',
      404,
    )
  if (folders.length > MAX_LISTED_SKILLS)
    throw new SkillImportError(
      `More than ${MAX_LISTED_SKILLS} skills here — link one of its folders`,
    )
  const rawUrl = (path: string) =>
    new URL(
      `https://raw.githubusercontent.com/${link.owner}/${link.repo}/${encodePath(rawRef)}/${encodePath(path)}`,
    )
  return folders.map((folder) => {
    const prefix = folder ? `${folder}/` : ''
    // A root SKILL.md would otherwise swallow every other skill of the repository.
    const nested = folder ? [] : folders.filter(Boolean)
    return {
      path: folder,
      sourceUrl: `https://github.com/${link.owner}/${link.repo}/tree/${ref}${folder ? `/${folder}` : ''}`,
      files: blobs
        .filter(
          (entry) =>
            entry.path.startsWith(prefix) &&
            !nested.some((other) => entry.path.startsWith(`${other}/`)),
        )
        .map((entry) => ({
          path: entry.path.slice(prefix.length),
          size: entry.size ?? 0,
          url: rawUrl(entry.path),
          symlink: entry.mode === '120000',
        })),
      markdown: skillMarkdown(rawUrl(`${prefix}SKILL.md`), urlCheck),
    }
  })
}

export function isSkillInstalled(dir: string, id: string): boolean {
  return existsSync(join(dir, `${id}.yaml`)) || existsSync(join(dir, `${id}.yml`))
}

/** Listing for the picker; a skill with unreadable frontmatter is left out. */
export async function describeSkills(found: FoundSkill[], libraryDir: string) {
  const rows = []
  let failure: unknown
  for (let start = 0; start < found.length; start += 8) {
    const batch = found.slice(start, start + 8).map(async (skill) => {
      try {
        const { name, description } = readSkillFrontmatter(await skill.markdown())
        return {
          path: skill.path,
          name,
          description,
          files: skill.files.length,
          installed: isSkillInstalled(libraryDir, skillId(name)),
        }
      } catch (error) {
        failure = error
        return null
      }
    })
    for (const row of await Promise.all(batch)) if (row) rows.push(row)
  }
  if (!rows.length && failure) throw failure
  return rows
}

export interface DownloadedSkill {
  skill: SkillDef
  warnings: string[]
  files: Map<string, Buffer>
}

function assertSafePath(path: string): void {
  if (
    path.startsWith('/') ||
    path.split('/').some((part) => !part || part === '.' || part === '..' || /[\\\0]/.test(part))
  )
    throw new SkillImportError(`Unsafe file path in skill: ${path}`)
}

export async function downloadSkill(
  found: FoundSkill,
  urlCheck: UrlCheck,
): Promise<DownloadedSkill> {
  if (found.files.length > SKILL_MAX_FILES)
    throw new SkillImportError(`Skill has more than ${SKILL_MAX_FILES} files`, 413)
  const tooBig = (path: string) => `${path} exceeds the 1 MB per-file limit`
  const totalTooBig = 'Skill exceeds the 5 MB total limit'
  for (const file of found.files) {
    assertSafePath(file.path)
    if (file.symlink)
      throw new SkillImportError(`Skill contains a symbolic link: ${file.path}. Not supported.`)
    if (file.size > SKILL_MAX_FILE_BYTES) throw new SkillImportError(tooBig(file.path), 413)
  }
  if (found.files.reduce((sum, file) => sum + file.size, 0) > SKILL_MAX_TOTAL_BYTES)
    throw new SkillImportError(totalTooBig, 413)

  const markdown = await found.markdown()
  const paths = new Set(found.files.map((file) => file.path))
  const { skill, warnings } = convertSkillMarkdown(markdown, found.sourceUrl, paths)
  const main = Buffer.from(markdown)
  const files = new Map<string, Buffer>([['SKILL.md', main]])
  let total = main.byteLength
  for (const file of found.files) {
    if (file.path === 'SKILL.md') continue
    const content = await download(file.url, urlCheck, SKILL_MAX_FILE_BYTES, tooBig(file.path))
    total += content.byteLength
    if (total > SKILL_MAX_TOTAL_BYTES) throw new SkillImportError(totalTooBig, 413)
    files.set(file.path, content)
  }
  return { skill, warnings, files }
}

export function removeLibrarySkill(libraryDir: string, id: string): void {
  for (const extension of ['yaml', 'yml'])
    rmSync(join(libraryDir, `${id}.${extension}`), { force: true })
  rmSync(join(libraryDir, id), { recursive: true, force: true })
}

/** The folder is staged and renamed; the YAML, which is what registers the skill, goes last. */
export function installSkill(libraryDir: string, { skill, files }: DownloadedSkill): void {
  if (isSkillInstalled(libraryDir, skill.id))
    throw new SkillImportError('Skill already exists', 409)
  mkdirSync(libraryDir, { recursive: true })
  const staging = join(libraryDir, `.tmp-${crypto.randomUUID()}`)
  const folder = join(libraryDir, skill.id)
  const yaml = `${staging}.yaml.tmp`
  let moved = false
  try {
    for (const [path, content] of files) {
      const target = join(staging, path)
      mkdirSync(dirname(target), { recursive: true })
      writeFileSync(target, content, { flag: 'wx', mode: 0o644 })
    }
    writeFileSync(yaml, stringify(skill, { lineWidth: 120 }), 'utf8')
    // A folder without YAML is left over from an interrupted install.
    rmSync(folder, { recursive: true, force: true })
    renameSync(staging, folder)
    moved = true
    linkSync(yaml, join(libraryDir, `${skill.id}.yaml`))
  } catch (error) {
    if (moved) rmSync(folder, { recursive: true, force: true })
    throw error
  } finally {
    rmSync(staging, { recursive: true, force: true })
    rmSync(yaml, { force: true })
  }
}
