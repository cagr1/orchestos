import { renderSkillClaude } from '../../prompts/gen-text.ts'
import type { SkillDef } from '../registry.ts'
import { buildSections } from './_shared.ts'

// Output: SKILL.md — Claude Code reads these from ~/.claude/skills/
export function compileClaude(skill: SkillDef, detectedLanguage?: string): string {
  return renderSkillClaude({
    name: skill.name,
    description: skill.description,
    version: skill.version,
    body: buildSections(skill, detectedLanguage).join('\n\n'),
  })
}
