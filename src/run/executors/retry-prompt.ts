import { render } from '../../prompts/render.ts'
import correction from '../../prompts/task/correction.md' with { type: 'text' }
import defaultReason from '../../prompts/task/correction-default-reason.md' with { type: 'text' }
import type { Task } from '../../tasks/schema.ts'

export function correctionPrompt(task: Task): string {
  const reason = task.retry_reason ?? defaultReason.trimEnd()
  return render(correction.trimEnd(), { reason: reason.slice(0, 12_000) })
}
