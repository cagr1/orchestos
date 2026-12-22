import { KNOWN_CLIS } from '../run/executors/cli-registry.ts'

export type TurnSurface = 'chat' | 'dev' | 'general' | 'cut'
export type DevApprovalMode = 'supervised' | 'auto-edit' | 'full'
type ProjectPermissionMode = 'manual' | 'yolo'

export interface TurnPolicy {
  editFiles: boolean
  shell: 'none' | 'readonly' | 'own'
  commandNetwork: boolean
  /** The shell runs unprompted except what a task in this approval mode would ask about. */
  commandApproval?: 'auto-edit'
  webTools: boolean
  previewExternal: boolean
  taskApproval: 'user' | 'auto'
  claudeTools: string[]
  claudeAllowedTools: string[]
  codexSandbox: 'read-only' | 'workspace-write'
}

const claudeReadTools = ['Read', 'Glob', 'Grep']
const claudeWebTools = ['WebSearch', 'WebFetch']
const cutGitCommands = ['status', 'diff', 'log', 'rev-parse', 'add', 'commit', 'push']

/** What a delegated task may do, per engine. Prompts and executor flags both read these fields. */
export interface TaskPolicy {
  /** Where edits land: the isolated worktree, an in-memory buffer, or the output contract only. */
  write: 'worktree' | 'buffer' | 'contract'
  /** `own`: the engine runs any command; `checks`: only the task's declared checks; `none`: no commands. */
  shell: 'own' | 'checks' | 'none'
  commandNetwork: boolean
  codexSandbox: TurnPolicy['codexSandbox']
  claudeTools: readonly string[]
  /** Auto-approved Claude tools; outside full approval only the read tools stay approved. */
  claudeAllowedTools: readonly string[]
  /** Empty when the engine has no auto-approve flag. */
  opencodeAutoFlag: string
}

const claudeTaskTools = ['Edit', 'MultiEdit', 'Write', ...claudeReadTools, 'Bash']

// `generic` and unknown CLIs get the permissive worktree contract their prompt always described.
export function resolveTaskPolicy(input: {
  engine: string
  approvalMode?: DevApprovalMode
}): TaskPolicy {
  const { engine, approvalMode = 'full' } = input
  const cli: TaskPolicy = {
    write: 'worktree',
    shell: 'own',
    commandNetwork: true,
    codexSandbox: 'read-only',
    claudeTools: [],
    claudeAllowedTools: [],
    opencodeAutoFlag: '',
  }
  switch (engine) {
    case 'external':
      return {
        ...cli,
        claudeTools: claudeTaskTools,
        claudeAllowedTools: approvalMode === 'full' ? claudeTaskTools : claudeReadTools,
      }
    case 'codex':
      return { ...cli, codexSandbox: 'workspace-write' }
    case 'opencode':
      return { ...cli, opencodeAutoFlag: '--auto' }
    case 'agentic':
      return { ...cli, write: 'buffer', shell: 'checks', commandNetwork: false }
    case 'single-shot':
      return { ...cli, write: 'contract', shell: 'none', commandNetwork: false }
    default:
      return cli
  }
}

// The create_task launch branch in src/dashboard/handlers/chat.ts:1625 holds tasks in Manual.
export function taskApprovalFor(
  permissionMode?: ProjectPermissionMode,
): TurnPolicy['taskApproval'] {
  return permissionMode === 'manual' ? 'user' : 'auto'
}

export function resolveTurnPolicy(input: {
  agent: string
  surface: TurnSurface
  devApprovalMode?: DevApprovalMode
  permissionMode?: ProjectPermissionMode
}): TurnPolicy {
  const { agent, surface, devApprovalMode } = input
  const claude = agent === 'claude'
  const codex = agent === 'codex'
  const cut = surface === 'cut'
  const general = surface === 'general'
  const writableDev =
    surface === 'dev' && devApprovalMode !== undefined && devApprovalMode !== 'supervised'
  const cli = KNOWN_CLIS.find((definition) => definition.id === agent)
  const editFiles = Boolean(cli && cli.mcp.kind !== 'none') && (cut || general || writableDev)
  const fullDev = writableDev && devApprovalMode === 'full'
  const webTools = editFiles && Boolean(cli?.supportsWebTools) && (general || writableDev)
  const claudeTools = claude ? [...claudeReadTools] : []
  const claudeAllowedTools: string[] = []
  if (claude && editFiles) claudeTools.push(...(general ? ['Write', 'Edit'] : ['Edit', 'Write']))
  // Codex keeps its own offline sandbox in Auto-edit; Claude has no shell unless it is granted here.
  const guardedShell = claude && editFiles && writableDev && devApprovalMode === 'auto-edit'
  const commandNetwork = editFiles && (cut || fullDev || guardedShell)
  if (claude && commandNetwork) claudeTools.push('Bash')
  if (claude && webTools) {
    claudeTools.push(...claudeWebTools)
    if (fullDev) claudeAllowedTools.push('Bash')
    claudeAllowedTools.push(...claudeWebTools)
  }
  if (claude && cut) {
    // Git commands and NEXT.md are the only approvals granted by /cut.
    claudeAllowedTools.push(
      ...cutGitCommands.map((command) => `Bash(git ${command}:*)`),
      'Edit(NEXT.md)',
      'Write(NEXT.md)',
    )
  }

  const codexSandbox = editFiles ? 'workspace-write' : 'read-only'
  return {
    editFiles,
    shell: commandNetwork || (codex && editFiles) ? 'own' : codex ? 'readonly' : 'none',
    commandNetwork,
    ...(guardedShell ? { commandApproval: 'auto-edit' as const } : {}),
    webTools,
    previewExternal: !general,
    taskApproval: taskApprovalFor(input.permissionMode),
    claudeTools,
    claudeAllowedTools,
    codexSandbox,
  }
}
