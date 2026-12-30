import type { TaskClass } from '../router/classify.ts'

/** What actually makes a run use the skill. */
export type SkillWhen =
  | { kind: 'automatic'; phases: TaskClass[]; triggers: string[] }
  /** `chat` false = the project's default chat agent cannot read the skill (API). */
  | { kind: 'matched'; chat?: boolean }
  | { kind: 'always' }
  | { kind: 'profile' }

export interface SkillRow {
  phases: TaskClass[]
  enabled: boolean
  origin: 'project' | 'user-library' | 'built-in'
  id: string
  name: string
  description: string
  version: string
  targets: string[]
  instructionSummary: string
  when: SkillWhen
  when_to_use: string[]
  usageRuns: number
}
