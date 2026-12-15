import { render } from './render.ts'
import inputFile from './task/input-file.md' with { type: 'text' }
import outputContract from './task/output-contract.md' with { type: 'text' }
import outputFile from './task/output-file.md' with { type: 'text' }
import skillGuidelines from './task/skill-guidelines.md' with { type: 'text' }
import taskDescription from './task/task-description.md' with { type: 'text' }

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

export function renderTaskDescription(description: string): string {
  return render(taskDescription.trimEnd(), { description })
}

export function renderTaskInput(heading: string, path: string, content: string): string {
  return render(inputFile.trimEnd(), { heading, path, content })
}
