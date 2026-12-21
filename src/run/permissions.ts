import type { OrcheConfig } from '../config/schema.ts'
import { CODEX_TASK_SANDBOX } from './executors/codex.ts'
import { OPENCODE_TASK_AUTO_FLAG } from './executors/opencode.ts'

export interface PermissionsDescription {
  mode: 'yolo' | 'manual'
  chat: string
  tasks: string
}

export function describePermissions(cfg: OrcheConfig): PermissionsDescription {
  const agent = cfg.roles.executor?.agent
  let tasks = 'isolated worktree'
  if (agent === 'claude')
    tasks = 'isolated worktree · native tools in Full access · approval by task mode'
  else if (agent === 'codex') tasks = `isolated worktree · sandbox ${CODEX_TASK_SANDBOX}`
  else if (agent === 'opencode')
    tasks = `isolated worktree · all tools auto-approved (${OPENCODE_TASK_AUTO_FLAG})`
  return { mode: cfg.permissionMode === 'manual' ? 'manual' : 'yolo', chat: 'read-only', tasks }
}
