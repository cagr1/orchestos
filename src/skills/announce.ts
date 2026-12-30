import { basename, join } from 'node:path'
import {
  getSkillState,
  isSkillActive,
  listSkillFilesWithOrigin,
  loadSkill,
  skillFolder,
} from './registry.ts'

export const CHAT_SKILLS_MAX = 20
export const CHAT_SKILLS_MAX_CHARS = 6_000
const DESCRIPTION_MAX = 300

export interface ChatSkill {
  name: string
  description: string
  /** Absolute path of the file that holds the body. */
  path: string
}

export function chatSkillLine({ name, description, path }: ChatSkill): string {
  return `- ${name}: ${description} → ${path}`
}

/** Enabled library and project skills, announced by name; the chat reads the body from disk. */
export function chatSkills(root: string): ChatSkill[] {
  let files: ReturnType<typeof listSkillFilesWithOrigin>
  try {
    files = listSkillFilesWithOrigin(root)
  } catch {
    return []
  }
  const state = getSkillState(root)
  const skills: ChatSkill[] = []
  let chars = 0
  // Library first: the user turned those on by hand, so the cap drops them last.
  for (const origin of ['user-library', 'project'] as const) {
    for (const file of files) {
      if (file.origin !== origin) continue
      if (!isSkillActive(basename(file.path).replace(/\.ya?ml$/, ''), origin, state)) continue
      try {
        const skill = loadSkill(file.path)
        const folder = skillFolder(file.path, root)
        const entry = {
          name: skill.name.replace(/\s+/g, ' ').trim(),
          description: skill.description.replace(/\s+/g, ' ').trim().slice(0, DESCRIPTION_MAX),
          path: folder ? join(folder, 'SKILL.md') : file.path,
        }
        chars += chatSkillLine(entry).length + 1
        if (skills.length >= CHAT_SKILLS_MAX || chars > CHAT_SKILLS_MAX_CHARS) return skills
        skills.push(entry)
      } catch {}
    }
  }
  return skills
}
