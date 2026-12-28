import { render } from './render.ts'
import checks from './run/checks.md' with { type: 'text' }
import continueTurn from './run/continue.md' with { type: 'text' }
import continueAfterDenial from './run/continue-after-denial.md' with { type: 'text' }
import diagnoseCheck from './run/diagnose-check.md' with { type: 'text' }
import diagnosePrompt from './run/diagnose-prompt.md' with { type: 'text' }
import diagnoseRun from './run/diagnose-run.md' with { type: 'text' }
import diagnoseSystem from './run/diagnose-system.md' with { type: 'text' }
import harness from './run/harness.md' with { type: 'text' }
import instincts from './run/instincts.md' with { type: 'text' }
import judgePrompt from './run/judge-prompt.md' with { type: 'text' }
import judgeSystem from './run/judge-system.md' with { type: 'text' }
import qa from './run/qa.md' with { type: 'text' }
import qaCriteria from './run/qa-criteria.md' with { type: 'text' }
import qaGate from './run/qa-gate.md' with { type: 'text' }
import qaScope from './run/qa-scope.md' with { type: 'text' }
import qaScopeHeader from './run/qa-scope-header.md' with { type: 'text' }
import qaSystemCriteria from './run/qa-system-criteria.md' with { type: 'text' }
import qaSystemPlain from './run/qa-system-plain.md' with { type: 'text' }
import qaUser from './run/qa-user.md' with { type: 'text' }
import roadmap from './run/roadmap.md' with { type: 'text' }
import roadmapGuidance from './run/roadmap-guidance.md' with { type: 'text' }
import scenariosSystem from './run/scenarios-system.md' with { type: 'text' }
import scenariosUser from './run/scenarios-user.md' with { type: 'text' }
import toolCall from './run/tool-call.md' with { type: 'text' }
import web from './run/web.md' with { type: 'text' }
import { toolText } from './tool-text.ts'

type Vars = Record<string, string>

const file = (template: string, vars: Vars = {}): string => render(template.trimEnd(), vars)

// Recuperación tras inactividad (NORTE.2.6b)
export const continueTurnPrompt = (): string => file(continueTurn)
export const continueAfterDenialPrompt = (request: string): string =>
  file(continueAfterDenial, { request: JSON.stringify(request) })

// QA
export const qaScopeHeaderText = (): string => file(qaScopeHeader)
export const qaSystem = (hasCriteria: boolean, scopeFile: string): string =>
  hasCriteria
    ? file(qaSystemCriteria, { scopeTitle: qaScopeHeaderText().slice(3), scopeFile })
    : file(qaSystemPlain)
export const qaGateBlock = (name: string, sections: string): string =>
  `\n${file(qaGate, { name, sections })}`
export const qaCriteriaBlock = (criteria: string): string => `\n${file(qaCriteria, { criteria })}\n`
export const qaScopeBlock = (paths: string): string =>
  `${file(qaScope, { header: qaScopeHeaderText(), paths })}\n\n`
export const qaUntouched = (paths: string): string => `${toolText(qa, 'untouched', { paths })}\n\n`
export const qaDeleted = (paths: string): string => `${toolText(qa, 'deleted', { paths })}\n\n`
/** Indented so nothing inside can pose as a section of the prompt. */
const quoted = (text: string): string => text.replace(/^/gm, '    ')
export const qaCheckLine = (cmd: string, exitCode: number, output = '', expectExit = 0): string =>
  [
    toolText(qa, 'check-line', { cmd, exitCode: String(exitCode) }),
    expectExit ? `  ${toolText(qa, 'check-expected', { expectExit: String(expectExit) })}` : '',
    output ? quoted(output) : '',
  ]
    .filter(Boolean)
    .join('\n')
export const qaReport = (report: string): string =>
  `## ${toolText(qa, 'report-label')}\n${quoted(report)}\n\n`
export const qaChecksNone = (): string => toolText(qa, 'checks-none')
export const qaFile = (
  path: string,
  content: string,
  binary: boolean,
  image?: { preview?: string },
): string =>
  image
    ? toolText(qa, 'file-image', {
        path,
        open: image.preview
          ? `${image.preview} (${toolText(qa, 'image-preview', { path })})`
          : path,
      })
    : binary
      ? toolText(qa, 'file-binary', { path })
      : toolText(qa, 'file', { path, content, newline: content.endsWith('\n') ? '' : '\n' })
export const qaUserContent = (vars: {
  description: string
  criteria: string
  output: string
  untouched: string
  checks: string
  report: string
  scope: string
  deleted: string
  files: string
}): string => file(qaUser, vars)

// Escenarios ocultos (VER.4.2)
export const scenariosSystemText = (): string => file(scenariosSystem)
export const scenariosUserText = (request: string, files: string): string =>
  file(scenariosUser, { request, files })

// Memory judge
export const judgeSystemText = (): string => file(judgeSystem)
export const judgePromptText = (
  a: { topicKey: string; content: string },
  b: { topicKey: string; content: string },
): string =>
  file(judgePrompt, {
    topicA: a.topicKey,
    contentA: a.content,
    topicB: b.topicKey,
    contentB: b.content,
  })

// Diagnose
export const diagnoseSystemText = (): string => file(diagnoseSystem)
export const diagnoseCheckLine = (vars: Vars): string => file(diagnoseCheck, vars)
export const diagnoseRunBlock = (vars: Vars): string => `${file(diagnoseRun, vars)}\n`
export const diagnosePromptText = (vars: Vars): string => file(diagnosePrompt, vars)

// Harness
export const harnessText = (section: string, vars: Vars = {}): string =>
  toolText(harness, section, vars)
const fileList = (files: string[]): Vars => ({
  files: files.slice(0, 40).join(', '),
  more: files.length > 40 ? ` (+${files.length - 40})` : '',
})
export const resumeNote = (
  files: string[] = [],
  accepted: string[] = [],
  project: { changed: string[]; conflicts: string[] } | null = null,
): string =>
  [
    `\n${harnessText('resume')}`,
    files.length ? harnessText('resume-files', fileList(files)) : '',
    project?.changed.length ? harnessText('resume-project-changed', fileList(project.changed)) : '',
    project?.conflicts.length
      ? harnessText('resume-conflicts', { files: project.conflicts.join(', ') })
      : '',
    accepted.length
      ? harnessText('resume-accepted', { accepted: accepted.map((item) => `- ${item}`).join('\n') })
      : '',
  ]
    .filter(Boolean)
    .join('\n')
export const savedAttemptNote = (path: string, reason: string): string =>
  `\n${harnessText('saved-attempt', { path, reason })}`

// Checks and contract
export const checkText = (section: string, vars: Vars = {}): string =>
  toolText(checks, section, vars)
export const checkStreamHeader = (name: string): string =>
  `\n${checkText('stream-header', { name })}\n`

// verify-web
export const webText = (section: string, vars: Vars = {}): string => toolText(web, section, vars)

// Instincts and roadmaps
export const instinctBlockText = (actions: string): string => `\n${file(instincts, { actions })}`
export const roadmapGuidanceHeader = (): string => file(roadmapGuidance)
export const roadmapText = (section: string, vars: Vars = {}): string =>
  toolText(roadmap, section, vars)

// Provider tool loop
export const toolCallText = (section: string, vars: Vars = {}): string =>
  toolText(toolCall, section, vars)
