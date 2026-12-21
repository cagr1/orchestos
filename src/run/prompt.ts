import { existsSync, readFileSync } from 'node:fs'
import { render } from '../prompts/render.ts'
import acceptanceCriteria from '../prompts/task/acceptance-criteria.md' with { type: 'text' }
import defaultContext from '../prompts/task/default-context.md' with { type: 'text' }
import previousFailureText from '../prompts/task/previous-failure.md' with { type: 'text' }
import unsafeInput from '../prompts/task/unsafe-input.md' with { type: 'text' }
import {
  renderTaskDescription,
  renderTaskInput,
  renderTaskOutputContract,
  renderTaskUserRequest,
} from '../prompts/task-text.ts'
import { classifyTask } from '../router/classify.ts'
import { buildSkillInstructions } from '../skills/catalog.ts'
import { criterionText, type Task } from '../tasks/schema.ts'
import { criterionProof } from './criteria.ts'
import { PathPolicyError, resolveProjectPath } from './path-policy.ts'

export interface BuiltPrompt {
  system: string
  userContent: string
}

/** Selects retry feedback for the next attempt; kept pure for deterministic coverage. */
export function previousFailureForTask(task: Task): string | undefined {
  return task.retry_count > 0 ? task.retry_reason : undefined
}

export function buildPrompt(
  task: Task,
  contextText: string,
  projectRoot: string,
  skillGuidelines?: string,
  instinctBlock?: string,
  previousFailure?: string,
  roadmapInstructions?: string,
  progressBlock?: string,
): BuiltPrompt {
  const guidelines = skillGuidelines ?? loadSkillGuidelines(task, projectRoot)

  const system = [
    contextText || defaultContext.trimEnd(),
    guidelines,
    roadmapInstructions ?? '',
    progressBlock ?? '',
    instinctBlock ?? '',
    `\n${renderTaskOutputContract(task.output)}`,
  ]
    .filter(Boolean)
    .join('\n')

  let userContent = `${renderTaskDescription(task.description)}${renderTaskUserRequest(task.user_request)}\n`
  const criteria = (task.acceptance_criteria ?? [])
    .map((c) => {
      const text = criterionText(c).replace(/\s+/g, ' ').trim()
      const proof = criterionProof(c)
      return proof && text ? `${text} (${proof})` : text
    })
    .filter(Boolean)
  if (criteria.length > 0) {
    const numbered = criteria.map((c, i) => `${i + 1}. ${c}`).join('\n')
    userContent += `\n${render(acceptanceCriteria.trimEnd(), { criteria: numbered })}\n`
  }
  for (const file of task.input) {
    let fullPath: string
    try {
      fullPath = resolveProjectPath(projectRoot, file, 'read')
    } catch (error) {
      if (!(error instanceof PathPolicyError)) throw error
      userContent += `\n${render(unsafeInput.trimEnd(), { path: file })}\n`
      continue
    }
    if (existsSync(fullPath)) {
      userContent += `\n${renderTaskInput('###', file, readFileSync(fullPath, 'utf-8'))}\n`
    }
  }

  if (previousFailure) {
    const head = previousFailure.split('\n', 1)[0]!.slice(0, 300)
    const truncated =
      previousFailure.length <= 2000
        ? previousFailure
        : `${head}\n…\n${previousFailure.slice(-(2000 - head.length - 3))}`
    userContent += `\n${render(previousFailureText.trimEnd(), { reason: truncated })}`
  }

  return { system, userContent }
}

function loadSkillGuidelines(task: Task, root = process.cwd()): string {
  return buildSkillInstructions(task, task.task_class ?? classifyTask(task.description), root).text
}
