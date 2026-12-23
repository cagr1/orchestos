import { existsSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve, sep } from 'node:path'
import { type ApprovalRequest, approvalPathWithin } from '../approvals.ts'

export interface OpencodePermission {
  id: string
  sessionID: string
  action: string
  resources: string[]
  metadata?: Record<string, unknown>
}

const nativeActions = new Set([
  'bash',
  'shell',
  'read',
  'glob',
  'grep',
  'list',
  'edit',
  'write',
  'patch',
  'webfetch',
  'websearch',
  'task',
  'subagent',
  'skill',
  'todowrite',
  'todoread',
  'external_directory',
])

/** OpenCode le dice al modelo que deje aquí sus scripts de prueba: preguntar por cada uno para la tarea. */
function inOpencodeTemp(file: string): boolean {
  try {
    const temp = realpathSync(tmpdir())
    const own = join(temp, 'opencode')
    if (![own, join(tmpdir(), 'opencode')].some((dir) => resolve(file).startsWith(dir + sep)))
      return false
    if (!existsSync(own)) return approvalPathWithin(temp, file)
    // Si la carpeta es un enlace, otro proceso eligió el destino.
    return realpathSync(own) === own && approvalPathWithin(own, file)
  } catch {
    return false
  }
}

/** OpenCode's pattern grants are broader than our exact command grants. */
export function opencodeApprovalRequest(
  input: OpencodePermission,
  projectRoot: string,
): ApprovalRequest {
  const metadata = input.metadata ?? {}
  if (['edit', 'write', 'patch'].includes(input.action)) {
    const entries = Array.isArray(metadata.files) ? metadata.files : []
    const paths = entries
      .map((entry) => entry?.file)
      .filter((file): file is string => typeof file === 'string' && file.trim().length > 0)
    const files = paths.length > 0 ? paths : input.resources
    const patches = entries
      .map((entry) => entry?.patch)
      .filter((patch): patch is string => typeof patch === 'string' && patch.trim().length > 0)
    return {
      kind: 'edit',
      ...(files.length > 0 && files.every(inOpencodeTemp) ? { scratch: true } : {}),
      detail: {
        files,
        diff:
          patches.length > 0
            ? patches.join('\n')
            : 'OpenCode did not provide the content of this change.',
      },
      withinProject:
        entries.every((entry) => typeof entry?.file === 'string' && entry.file.trim().length > 0) &&
        files.length > 0 &&
        files.every((file) => approvalPathWithin(projectRoot, file)),
    }
  }
  if (['shell', 'bash'].includes(input.action) && input.resources.length === 1) {
    return {
      kind: 'command',
      detail: { command: input.resources[0]!, cwd: projectRoot },
      commandKey: input.resources[0]!,
      readOnly: false,
      withinProject: approvalPathWithin(projectRoot, projectRoot),
    }
  }
  const native = nativeActions.has(input.action)
  return {
    kind: 'command',
    detail: {
      command: native
        ? `${input.action} ${input.resources.join(' ')}`
        : `${input.action} ${JSON.stringify({ resources: input.resources, metadata })}`,
      cwd: projectRoot,
    },
    readOnly: false,
    withinProject: native && approvalPathWithin(projectRoot, projectRoot),
  }
}
