import type { TaskUserRequest } from '../tasks/schema.ts'
import { render } from './render.ts'
import inputFile from './task/input-file.md' with { type: 'text' }
import newMethod from './task/new-method.md' with { type: 'text' }
import outputContract from './task/output-contract.md' with { type: 'text' }
import outputFile from './task/output-file.md' with { type: 'text' }
import progress from './task/progress.md' with { type: 'text' }
import progressCommits from './task/progress-commits.md' with { type: 'text' }
import progressDependencies from './task/progress-dependencies.md' with { type: 'text' }
import skillFolderNote from './task/skill-folder.md' with { type: 'text' }
import skillGuidelines from './task/skill-guidelines.md' with { type: 'text' }
import skillPointer from './task/skill-pointer.md' with { type: 'text' }
import taskDescription from './task/task-description.md' with { type: 'text' }
import userRequest from './task/user-request.md' with { type: 'text' }
import userRequestImages from './task/user-request-images.md' with { type: 'text' }

export function renderTaskOutputContract(paths: readonly string[]): string {
  const files = paths.map((path) => render(outputFile.trimEnd(), { path }))
  return render(outputContract.trimEnd(), {
    paths: paths.join(', '),
    files: [...files, ''].join('\n'),
  })
}

export function renderSkillGuidelines(name: string, sections: readonly string[]): string {
  return `\n${render(skillGuidelines.trimEnd(), { name, sections: sections.join('\n\n') })}\n`
}

export function renderSkillFolder(folder: string): string {
  return render(skillFolderNote.trimEnd(), { folder })
}

export function renderSkillPointer(path: string): string {
  return render(skillPointer.trimEnd(), { path })
}

export function renderTaskDescription(description: string): string {
  return render(taskDescription.trimEnd(), { description })
}

const MAX_REQUEST_CHARS = 8_000

/** Lo señalado en la página trae HTML: se conservan el principio y el final, donde está lo que pide. */
function boundedRequest(text: string): string {
  if (text.length <= MAX_REQUEST_CHARS) return text
  return `${text.slice(0, 6_000)}\n[…]\n${text.slice(-(MAX_REQUEST_CHARS - 6_000))}`
}

export function renderTaskUserRequest(request?: TaskUserRequest): string {
  if (!request) return ''
  const images = request.images?.length
    ? `\n\n${render(userRequestImages.trimEnd(), { paths: request.images.map((path) => `- ${path}`).join('\n') })}`
    : ''
  return `\n\n${render(userRequest.trimEnd(), { text: boundedRequest(request.text), images })}`
}

export function renderTaskInput(heading: string, path: string, content: string): string {
  return render(inputFile.trimEnd(), { heading, path, content })
}

export function renderTaskProgress(dependencies: readonly string[], commits: readonly string[]) {
  const sections = [
    dependencies.length > 0
      ? render(progressDependencies.trimEnd(), { items: dependencies.join('\n') })
      : '',
    commits.length > 0 ? render(progressCommits.trimEnd(), { commits: commits.join('\n') }) : '',
  ].filter(Boolean)
  return sections.length > 0 ? render(progress.trimEnd(), { body: sections.join('\n') }) : ''
}

export function newMethodText(
  diagnosis: { cause: string; new_method: string },
  accepted: string[],
  failing: string[],
): string {
  return render(newMethod.trimEnd(), {
    cause: diagnosis.cause,
    method: diagnosis.new_method,
    failing: failing.map((item) => `- ${item}`).join('\n') || '- see the cause',
    accepted: accepted.map((item) => `- ${item}`).join('\n') || '- nothing yet',
  })
}
