import { render } from './render.ts'
import agentCheckResult from './task/agent-check-result.md' with { type: 'text' }
import agentChecksDeclared from './task/agent-checks-declared.md' with { type: 'text' }
import agentChecksNone from './task/agent-checks-none.md' with { type: 'text' }
import agentErrorCheckNone from './task/agent-error-check-none.md' with { type: 'text' }
import agentErrorCheckUndeclared from './task/agent-error-check-undeclared.md' with { type: 'text' }
import agentErrorEscapes from './task/agent-error-escapes.md' with { type: 'text' }
import agentErrorInvalidInput from './task/agent-error-invalid-input.md' with { type: 'text' }
import agentErrorList from './task/agent-error-list.md' with { type: 'text' }
import agentErrorNotDir from './task/agent-error-not-dir.md' with { type: 'text' }
import agentErrorNotFound from './task/agent-error-not-found.md' with { type: 'text' }
import agentErrorOutside from './task/agent-error-outside.md' with { type: 'text' }
import agentErrorProtected from './task/agent-error-protected.md' with { type: 'text' }
import agentErrorRead from './task/agent-error-read.md' with { type: 'text' }
import agentErrorSymlink from './task/agent-error-symlink.md' with { type: 'text' }
import agentOkBuffered from './task/agent-ok-buffered.md' with { type: 'text' }
import agentStop from './task/agent-stop.md' with { type: 'text' }
import agentToolListDir from './task/agent-tool-list-dir.md' with { type: 'text' }
import agentToolListDirPath from './task/agent-tool-list-dir-path.md' with { type: 'text' }
import agentToolReadFile from './task/agent-tool-read-file.md' with { type: 'text' }
import agentToolReadFilePath from './task/agent-tool-read-file-path.md' with { type: 'text' }
import agentToolRunCheck from './task/agent-tool-run-check.md' with { type: 'text' }
import agentToolRunCheckCmd from './task/agent-tool-run-check-cmd.md' with { type: 'text' }
import agentToolWriteFile from './task/agent-tool-write-file.md' with { type: 'text' }
import agentToolWriteFileContent from './task/agent-tool-write-file-content.md' with {
  type: 'text',
}
import agentToolWriteFilePath from './task/agent-tool-write-file-path.md' with { type: 'text' }
import agentTools from './task/agent-tools.md' with { type: 'text' }

const text = (template: string) => template.trimEnd()

/** Text the API agent reads: tool descriptions, guidance and tool results. */
export const agentText = {
  checksNone: text(agentChecksNone),
  errorCheckNone: text(agentErrorCheckNone),
  stop: text(agentStop),
  toolListDir: text(agentToolListDir),
  toolListDirPath: text(agentToolListDirPath),
  toolReadFile: text(agentToolReadFile),
  toolReadFilePath: text(agentToolReadFilePath),
  toolRunCheck: text(agentToolRunCheck),
  toolRunCheckCmd: text(agentToolRunCheckCmd),
  toolWriteFile: text(agentToolWriteFile),
  toolWriteFileContent: text(agentToolWriteFileContent),
  toolWriteFilePath: text(agentToolWriteFilePath),
}

type AgentTemplate =
  | 'tools'
  | 'checkResult'
  | 'checksDeclared'
  | 'errorCheckUndeclared'
  | 'errorEscapes'
  | 'errorInvalidInput'
  | 'errorList'
  | 'errorNotDir'
  | 'errorNotFound'
  | 'errorOutside'
  | 'errorProtected'
  | 'errorRead'
  | 'errorSymlink'
  | 'okBuffered'

const templates: Record<AgentTemplate, string> = {
  tools: text(agentTools),
  checkResult: text(agentCheckResult),
  checksDeclared: text(agentChecksDeclared),
  errorCheckUndeclared: text(agentErrorCheckUndeclared),
  errorEscapes: text(agentErrorEscapes),
  errorInvalidInput: text(agentErrorInvalidInput),
  errorList: text(agentErrorList),
  errorNotDir: text(agentErrorNotDir),
  errorNotFound: text(agentErrorNotFound),
  errorOutside: text(agentErrorOutside),
  errorProtected: text(agentErrorProtected),
  errorRead: text(agentErrorRead),
  errorSymlink: text(agentErrorSymlink),
  okBuffered: text(agentOkBuffered),
}

export function renderAgentText(name: AgentTemplate, vars: Record<string, string>): string {
  return render(templates[name], vars)
}
