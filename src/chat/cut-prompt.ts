import { renderCutSession } from '../prompts/gen-text.ts'

export function cutPrompt({ hasNextMd }: { hasNextMd: boolean }): string {
  return renderCutSession(hasNextMd)
}
