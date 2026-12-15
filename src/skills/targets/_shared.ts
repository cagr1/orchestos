import {
  renderSkillExample,
  renderSkillRationalization,
  renderSkillVerifier,
  skillHeading,
} from '../../prompts/gen-text.ts'
import type { SkillDef } from '../registry.ts'

export const normalizeLanguageTarget = (language: string): string =>
  language.toLowerCase().replace(/[^a-z0-9]/g, '')

export function buildSections(skill: SkillDef, detectedLanguage?: string): string[] {
  const sections: string[] = []

  if (skill.iron_law) {
    sections.push(skillHeading.ironLaw())
    sections.push(skill.iron_law)
  }

  sections.push(skill.instructions)

  if (skill.when_to_use?.length) {
    sections.push(skillHeading.whenToUse())
    sections.push(...skill.when_to_use.map((w) => `- ${w}`))
  }

  if (skill.inputs_required?.length) {
    sections.push(skillHeading.inputs())
    sections.push(...skill.inputs_required.map((i) => `- ${i}`))
  }

  if (skill.anti_patterns?.length) {
    sections.push(skillHeading.antiPatterns())
    sections.push(...skill.anti_patterns.map((a) => `- ${a}`))
  }

  if (skill.common_rationalizations?.length) {
    sections.push(skillHeading.rationalizations())
    sections.push(
      ...skill.common_rationalizations.map((r) =>
        renderSkillRationalization(r.excuse, r.refutation),
      ),
    )
  }

  if (skill.red_flags?.length) {
    sections.push(skillHeading.redFlags())
    sections.push(...skill.red_flags.map((f) => `- ${f}`))
  }

  if (skill.verifiers?.length) {
    sections.push(skillHeading.verifiers())
    sections.push(...skill.verifiers.map((v) => renderSkillVerifier(v)))
  }

  if (skill.examples?.length) {
    sections.push(skillHeading.examples())
    for (const ex of skill.examples) {
      sections.push(renderSkillExample(ex.title, ex.input, ex.output))
    }
  }

  if (skill.language_targets && detectedLanguage) {
    const langTarget =
      skill.language_targets[detectedLanguage] ??
      skill.language_targets[normalizeLanguageTarget(detectedLanguage)] ??
      skill.language_targets.default
    if (langTarget) {
      sections.push(skillHeading.language())
      if (langTarget.verifiers?.length) {
        sections.push(skillHeading.languageVerifiers())
        sections.push(...langTarget.verifiers.map((v) => renderSkillVerifier(v)))
      }
      if (langTarget.anti_patterns?.length) {
        sections.push(skillHeading.languageAntiPatterns())
        sections.push(...langTarget.anti_patterns.map((a) => `- ${a}`))
      }
    }
  }

  return sections
}
