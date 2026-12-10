import { getProject, type ProjectRow, upsertProject } from '../db/projects.ts'
import { buildProfile } from '../detect/profile.ts'
import { generateAgentsMd } from '../generators/agents-md.ts'
import { ensureGitForEmptyProject } from '../run/auto-git-init.ts'

/**
 * Registers a project in the local database. Both the CLI index command and the
 * dashboard folder picker share this boundary. A folder with only OrchestOS files
 * gets git here so Dev edits are versioned from the first turn (NORTE.2.4); a
 * folder with user files is never initialized without the user's click.
 */
export async function ensureProject(root: string): Promise<ProjectRow> {
  const existing = getProject(root)
  if (existing) return existing

  ensureGitForEmptyProject(root)
  const profile = await buildProfile(root)
  const agentsMd = generateAgentsMd(profile)
  upsertProject(root, profile, agentsMd)

  const created = getProject(root)
  if (!created) throw new Error(`[project] failed to save project context for ${root}`)
  return created
}
