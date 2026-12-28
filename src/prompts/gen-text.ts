import agentsMd from './gen/agents-md.md' with { type: 'text' }
import classifyProposal from './gen/classify-proposal.md' with { type: 'text' }
import curatorRetry from './gen/curator-retry.md' with { type: 'text' }
import curatorSystem from './gen/curator-system.md' with { type: 'text' }
import cutHandoffNext from './gen/cut-handoff-next.md' with { type: 'text' }
import cutHandoffReply from './gen/cut-handoff-reply.md' with { type: 'text' }
import cutSession from './gen/cut-session.md' with { type: 'text' }
import deltaChanged from './gen/delta-changed.md' with { type: 'text' }
import deltaFilesRedone from './gen/delta-files-redone.md' with { type: 'text' }
import deltaFilesUndone from './gen/delta-files-undone.md' with { type: 'text' }
import deltaGitChanges from './gen/delta-git-changes.md' with { type: 'text' }
import deltaGitCommits from './gen/delta-git-commits.md' with { type: 'text' }
import deltaLastTurn from './gen/delta-last-turn.md' with { type: 'text' }
import deltaRemoved from './gen/delta-removed.md' with { type: 'text' }
import devAlreadyRunning from './gen/dev-already-running.md' with { type: 'text' }
import devExited from './gen/dev-exited.md' with { type: 'text' }
import devPortMoved from './gen/dev-port-moved.md' with { type: 'text' }
import devReplaced from './gen/dev-replaced.md' with { type: 'text' }
import devStarted from './gen/dev-started.md' with { type: 'text' }
import draftFollowup from './gen/draft-followup.md' with { type: 'text' }
import draftProject from './gen/draft-project.md' with { type: 'text' }
import draftReply from './gen/draft-reply.md' with { type: 'text' }
import draftSkills from './gen/draft-skills.md' with { type: 'text' }
import draftSystem from './gen/draft-system.md' with { type: 'text' }
import draftTasks from './gen/draft-tasks.md' with { type: 'text' }
import importFixFirst from './gen/import-fix-first.md' with { type: 'text' }
import importFixRetry from './gen/import-fix-retry.md' with { type: 'text' }
import importSystem from './gen/import-system.md' with { type: 'text' }
import jsonOnly from './gen/json-only.md' with { type: 'text' }
import patternsFailNone from './gen/patterns-fail-none.md' with { type: 'text' }
import patternsFailSample from './gen/patterns-fail-sample.md' with { type: 'text' }
import patternsSystem from './gen/patterns-system.md' with { type: 'text' }
import patternsUser from './gen/patterns-user.md' with { type: 'text' }
import providerPing from './gen/provider-ping.md' with { type: 'text' }
import skillClaude from './gen/skill-claude.md' with { type: 'text' }
import skillCoreFields from './gen/skill-core-fields.md' with { type: 'text' }
import skillCursor from './gen/skill-cursor.md' with { type: 'text' }
import skillExample from './gen/skill-example.md' with { type: 'text' }
import skillOpenaiDescription from './gen/skill-openai-description.md' with { type: 'text' }
import skillRationalization from './gen/skill-rationalization.md' with { type: 'text' }
import skillScaffold from './gen/skill-scaffold.md' with { type: 'text' }
import skillSectionAntiPatterns from './gen/skill-section-anti-patterns.md' with { type: 'text' }
import skillSectionExamples from './gen/skill-section-examples.md' with { type: 'text' }
import skillSectionInputs from './gen/skill-section-inputs.md' with { type: 'text' }
import skillSectionIronLaw from './gen/skill-section-iron-law.md' with { type: 'text' }
import skillSectionLanguage from './gen/skill-section-language.md' with { type: 'text' }
import skillSectionLanguageAntiPatterns from './gen/skill-section-language-anti-patterns.md' with {
  type: 'text',
}
import skillSectionLanguageVerifiers from './gen/skill-section-language-verifiers.md' with {
  type: 'text',
}
import skillSectionRationalizations from './gen/skill-section-rationalizations.md' with {
  type: 'text',
}
import skillSectionRedFlags from './gen/skill-section-red-flags.md' with { type: 'text' }
import skillSectionVerifiers from './gen/skill-section-verifiers.md' with { type: 'text' }
import skillSectionWhenToUse from './gen/skill-section-when-to-use.md' with { type: 'text' }
import skillVerifier from './gen/skill-verifier.md' with { type: 'text' }
import specContextFile from './gen/spec-context-file.md' with { type: 'text' }
import specDesign from './gen/spec-design.md' with { type: 'text' }
import specExisting from './gen/spec-existing.md' with { type: 'text' }
import specProjectContext from './gen/spec-project-context.md' with { type: 'text' }
import specSystem from './gen/spec-system.md' with { type: 'text' }
import specUser from './gen/spec-user.md' with { type: 'text' }
import specUserDesign from './gen/spec-user-design.md' with { type: 'text' }
import { render } from './render.ts'

const fill = (template: string, vars: Record<string, string> = {}): string =>
  render(template.trimEnd(), vars)

// Chat /cut
export function renderCutSession(hasNextMd: boolean): string {
  return fill(cutSession, {
    handoff: fill(hasNextMd ? cutHandoffNext : cutHandoffReply),
  })
}

// Delta de contexto entre turnos
export const renderDeltaLastTurn = (elapsed: string) => fill(deltaLastTurn, { elapsed })
export const renderDeltaGitCommits = () => fill(deltaGitCommits)
export const renderDeltaGitChanges = () => fill(deltaGitChanges)
export const renderDeltaChanged = () => fill(deltaChanged)
export const renderDeltaRemoved = (key: string) => fill(deltaRemoved, { key })
export const renderDeltaFilesUndone = (paths: string) => fill(deltaFilesUndone, { paths })
export const renderDeltaFilesRedone = (paths: string) => fill(deltaFilesRedone, { paths })

// Terminal Dev
export const renderDevReplaced = (command: string) => fill(devReplaced, { command })
export const renderDevStarted = (url: string) => fill(devStarted, { url })
export const renderDevPortMoved = (requested: number, port: number) =>
  fill(devPortMoved, { requested: String(requested), port: String(port) })
export const renderDevExited = (code: number, output: string) =>
  fill(devExited, { code: String(code), output })
export const renderDevAlreadyRunning = () => fill(devAlreadyRunning)

// Borrador de tarea en lenguaje natural
export function renderDraftSystem(parts: {
  projectCtx: string
  tasksSummary: string
  skillsSummary: string
  hasContext: boolean
}): string {
  const { projectCtx, tasksSummary, skillsSummary, hasContext } = parts
  return fill(draftSystem, {
    project: projectCtx ? `${fill(draftProject, { context: projectCtx })}\n` : '',
    tasks: tasksSummary ? `${fill(draftTasks, { tasks: tasksSummary })}\n` : '',
    skills: skillsSummary ? `${fill(draftSkills, { skills: skillsSummary })}\n` : '',
    followup: hasContext ? `${fill(draftFollowup)}\n` : '',
  })
}
export const renderClassifyProposal = (ids: string[], skills: string[]) =>
  fill(classifyProposal, { ids: ids.join(', '), skills: skills.join('\n') })
export const renderDraftReply = (input: string, reply: string) => fill(draftReply, { input, reply })

export const renderProviderPing = () => fill(providerPing)

// Curación e importación de skills
const skillFields = () => ({
  skillCore: fill(skillCoreFields),
  jsonOnly: fill(jsonOnly),
})
export const renderCuratorSystem = () => fill(curatorSystem, skillFields())
export const renderImportSystem = () => fill(importSystem, skillFields())
export const renderImportFix = (attempt: number, yaml: string, error: string) =>
  fill(attempt === 0 ? importFixFirst : importFixRetry, { yaml, error })
export const renderCuratorRetry = (attempt: number, text: string, error: string) =>
  attempt === 0 ? text : fill(curatorRetry, { text, error })

// AGENTS.md generado
export const renderAgentsMd = (vars: {
  name: string
  runtime: string
  framework: string
  languages: string
  conventions: string
  commands: string
  dbNote: string
}) => `${fill(agentsMd, vars)}\n`

// Análisis de patrones de runs
export const renderPatternsSystem = () => fill(patternsSystem)
export const renderPatternsFailBlock = (reasons: string | null) =>
  reasons === null ? fill(patternsFailNone) : fill(patternsFailSample, { reasons })
export const renderPatternsUser = (vars: {
  total: string
  runIds: string
  pass: string
  fail: string
  blocked: string
  parseError: string
  avgCost: string
  avgElapsed: string
  failBlock: string
  models: string
}) => fill(patternsUser, vars)

// Skill generada (scaffold) y compilada por destino
export const renderSkillScaffold = (vars: {
  id: string
  lang: string
  verifiers: string
  antiPatterns: string
  testCmd: string
  langKey: string
  langVerifiers: string
  langAntiPatterns: string
}) => `${fill(skillScaffold, vars)}\n`

export const skillHeading = {
  ironLaw: () => fill(skillSectionIronLaw),
  whenToUse: () => fill(skillSectionWhenToUse),
  inputs: () => fill(skillSectionInputs),
  antiPatterns: () => fill(skillSectionAntiPatterns),
  rationalizations: () => fill(skillSectionRationalizations),
  redFlags: () => fill(skillSectionRedFlags),
  verifiers: () => fill(skillSectionVerifiers),
  examples: () => fill(skillSectionExamples),
  language: () => fill(skillSectionLanguage),
  languageVerifiers: () => fill(skillSectionLanguageVerifiers),
  languageAntiPatterns: () => fill(skillSectionLanguageAntiPatterns),
}
export const renderSkillRationalization = (excuse: string, refutation: string) =>
  fill(skillRationalization, { excuse, refutation })
export const renderSkillVerifier = (command: string) => fill(skillVerifier, { command })
export const renderSkillExample = (title: string, input: string, output: string) =>
  fill(skillExample, { title, input, output })
export const renderSkillClaude = (vars: {
  name: string
  description: string
  version: string
  body: string
}) => `${fill(skillClaude, vars)}\n`
export const renderSkillCursor = (vars: { description: string; body: string }) =>
  `${fill(skillCursor, vars)}\n`
export const renderSkillOpenaiDescription = (description: string, body: string) =>
  fill(skillOpenaiDescription, { description, body })

// Spec técnica
export const renderSpecSystem = (design: boolean) =>
  fill(specSystem, {
    designHeading: design ? ', Design' : '',
    design: design ? `\n${fill(specDesign)}\n` : '',
  })
export const renderSpecUser = (vars: {
  context: string
  taskId: string
  description: string
  design: boolean
}) =>
  fill(specUser, {
    context: vars.context,
    taskId: vars.taskId,
    description: vars.description,
    design: vars.design ? `${fill(specUserDesign)}\n\n` : '',
  })
export const renderSpecProjectContext = (parts: string) => fill(specProjectContext, { parts })
export const renderSpecContextFile = (file: string, content: string) =>
  fill(specContextFile, { file, content })
export const renderSpecExisting = (lines: string) => `${fill(specExisting, { lines })}\n`
