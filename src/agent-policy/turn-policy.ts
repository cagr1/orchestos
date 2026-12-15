export type TurnSurface = 'chat' | 'dev' | 'general' | 'cut'
export type DevApprovalMode = 'supervised' | 'auto-edit' | 'full'
type ProjectPermissionMode = 'manual' | 'yolo'

export interface TurnPolicy {
  editFiles: boolean
  shell: 'none' | 'readonly' | 'own'
  commandNetwork: boolean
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
  const editFiles = (claude || codex) && (cut || general || writableDev)
  const claudeFull = claude && writableDev && devApprovalMode === 'full'
  const bash = claude && (cut || claudeFull)
  const webTools = (claude && (general || writableDev)) || (codex && general)
  const claudeTools = claude ? [...claudeReadTools] : []
  const claudeAllowedTools: string[] = []
  if (claude && editFiles) claudeTools.push(...(general ? ['Write', 'Edit'] : ['Edit', 'Write']))
  if (bash) claudeTools.push('Bash')
  if (claude && webTools) {
    claudeTools.push(...claudeWebTools)
    if (claudeFull) claudeAllowedTools.push('Bash')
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

  const codexSandbox = codex && editFiles ? 'workspace-write' : 'read-only'
  return {
    editFiles,
    shell: bash || codexSandbox === 'workspace-write' ? 'own' : codex ? 'readonly' : 'none',
    // /cut already allows git push. Dev Codex and general Codex keep command networking disabled.
    commandNetwork: (cut && (claude || codex)) || claudeFull,
    webTools,
    previewExternal: !general,
    taskApproval: taskApprovalFor(input.permissionMode),
    claudeTools,
    claudeAllowedTools,
    codexSandbox,
  }
}
