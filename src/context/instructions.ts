import { existsSync, readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { PathPolicyError, resolveProjectPath } from '../run/path-policy.ts'

/** Same total Codex applies to its project instructions. */
export const API_INSTRUCTIONS_CAP = 32 * 1024

export type InstructionReader = 'Claude' | 'Codex' | 'OpenCode' | 'API'
export type InstructionFileId =
  | 'agents'
  | 'agents-override'
  | 'claude'
  | 'claude-global'
  | 'context'

export interface InstructionPresence {
  /** Non-empty AGENTS.md in the project. */
  agents: boolean
  /** AGENTS.md exists, even empty: OpenCode then skips CLAUDE.md. */
  agentsFile: boolean
  /** Non-empty AGENTS.override.md: Codex reads it instead of AGENTS.md. */
  agentsOverride: boolean
  /** Non-empty CLAUDE.md in the project. */
  claude: boolean
  /** Any CLAUDE.md in the project or above it, even empty. */
  claudeInTree: boolean
  openCodeGlobal: boolean
}

export function instructionReaders(
  file: InstructionFileId,
  has: InstructionPresence,
): InstructionReader[] {
  const readers: InstructionReader[] = []
  if (file === 'agents' && has.agents) {
    if (!has.claudeInTree) readers.push('Claude')
    if (!has.agentsOverride) readers.push('Codex')
    readers.push('OpenCode', 'API')
  }
  if (file === 'agents-override' && has.agentsOverride) readers.push('Codex')
  if (file === 'claude' && has.claude) {
    readers.push('Claude')
    if (!has.agentsFile) readers.push('OpenCode')
    if (!has.agents) readers.push('API')
  }
  if (file === 'claude-global') {
    readers.push('Claude')
    if (!has.openCodeGlobal) readers.push('OpenCode')
  }
  return readers
}

interface DatedFile {
  content: Buffer
  mtimeMs: number
}

/** The date goes first: a write in between must look like a conflict, never like our version. */
export function readDated(
  path: string,
  read: (path: string) => Buffer = (file) => readFileSync(file),
): DatedFile {
  const { mtimeMs } = statSync(path)
  return { content: read(path), mtimeMs }
}

/** Null when the file is absent, unreadable or resolves outside the project. */
function readProjectFile(root: string, name: string): DatedFile | null {
  try {
    const path = resolveProjectPath(root, name, 'read')
    return statSync(path).isFile() ? readDated(path) : null
  } catch (error) {
    if (error instanceof PathPolicyError) return null
    const code = (error as NodeJS.ErrnoException).code
    if (code === 'ENOENT' || code === 'ENOTDIR') return null
    throw error
  }
}

const hasText = (file: DatedFile | null) => !!file?.content.toString('utf-8').trim()

function claudeInTree(root: string): boolean {
  for (let dir = root; ; dir = dirname(dir)) {
    if (existsSync(join(dir, 'CLAUDE.md'))) return true
    if (dirname(dir) === dir) return false
  }
}

/** The file the API executor gets: CLI agents read theirs from disk on their own. */
export function apiInstructions(
  root: string,
): { name: string; text: string; truncated: boolean } | null {
  for (const name of ['AGENTS.md', 'CLAUDE.md']) {
    const file = readProjectFile(root, name)
    if (!file || !hasText(file)) continue
    const buf = file.content
    const truncated = buf.length > API_INSTRUCTIONS_CAP
    const text = truncated
      ? // `stream` drops a character cut in half instead of emitting U+FFFD.
        new TextDecoder().decode(buf.subarray(0, API_INSTRUCTIONS_CAP), { stream: true })
      : buf.toString('utf-8')
    return { name, text, truncated }
  }
  return null
}

export function apiInstructionsBlock(root: string, log?: (message: string) => void): string {
  const found = apiInstructions(root)
  if (!found) return ''
  if (!found.truncated) return `## ${found.name}\n\n${found.text}`
  const notice = `${found.name} truncated to its first ${API_INSTRUCTIONS_CAP / 1024} KB`
  log?.(`context: ${notice}`)
  return `## ${found.name}\n\n${found.text}\n\n[${notice}]`
}

export interface InstructionFile {
  id: InstructionFileId
  name: string
  exists: boolean
  editable: boolean
  content: string
  mtimeMs: number | null
  readers: InstructionReader[]
  truncatedForApi: boolean
}

export function listInstructions(root: string, home: string = homedir()): InstructionFile[] {
  const agents = readProjectFile(root, 'AGENTS.md')
  const override = readProjectFile(root, 'AGENTS.override.md')
  const claude = readProjectFile(root, 'CLAUDE.md')
  const has: InstructionPresence = {
    agents: hasText(agents),
    agentsFile: existsSync(join(root, 'AGENTS.md')),
    agentsOverride: hasText(override),
    claude: hasText(claude),
    claudeInTree: claudeInTree(root),
    openCodeGlobal: existsSync(join(home, '.config', 'opencode', 'AGENTS.md')),
  }
  const api = apiInstructions(root)
  const projectRow = (
    id: InstructionFileId,
    name: string,
    file: DatedFile | null,
  ): InstructionFile => {
    const onDisk = existsSync(join(root, name))
    return {
      id,
      name,
      exists: onDisk,
      // A link that leaves the project is neither read nor written from here.
      editable: !onDisk || file !== null,
      content: file?.content.toString('utf-8') ?? '',
      mtimeMs: file?.mtimeMs ?? null,
      readers: instructionReaders(id, has),
      truncatedForApi: api?.name === name && api.truncated,
    }
  }
  const files = [
    projectRow('agents', 'AGENTS.md', agents),
    ...(existsSync(join(root, 'AGENTS.override.md'))
      ? [projectRow('agents-override', 'AGENTS.override.md', override)]
      : []),
    projectRow('claude', 'CLAUDE.md', claude),
  ]
  const globalPath = join(home, '.claude', 'CLAUDE.md')
  if (existsSync(globalPath))
    files.push({
      id: 'claude-global',
      name: '~/.claude/CLAUDE.md',
      exists: true,
      editable: false,
      content: readFileSync(globalPath, 'utf-8'),
      mtimeMs: null,
      readers: instructionReaders('claude-global', has),
      truncatedForApi: false,
    })
  if (existsSync(join(root, 'CONTEXT.md')))
    files.push(projectRow('context', 'CONTEXT.md', readProjectFile(root, 'CONTEXT.md')))
  return files
}
