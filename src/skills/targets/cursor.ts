import { renderSkillCursor } from '../../prompts/gen-text.ts'
import type { SkillDef } from '../registry.ts'
import { buildSections } from './_shared.ts'

// Output: .mdc — Cursor reads these from .cursor/rules/
export function compileCursor(skill: SkillDef, detectedLanguage?: string): string {
  return renderSkillCursor({
    description: skill.description,
    body: buildSections(skill, detectedLanguage).join('\n\n'),
  })
}
