import type { GitChange } from '../../api/git'

export type GitTone = 'modified' | 'added' | 'deleted'

const TONE: Record<GitChange['status'], GitTone> = {
  M: 'modified',
  R: 'modified',
  A: 'added',
  U: 'added',
  D: 'deleted',
}
const RANK: Record<GitTone, number> = { deleted: 1, added: 2, modified: 3 }

/**
 * Like the VS Code explorer: each changed file gets its tone and badge letter, and every folder that
 * contains changes takes the strongest tone among them (modified over added over deleted).
 */
export function gitDecorations(files: GitChange[]) {
  const byPath = new Map<string, { tone: GitTone; badge?: string }>()
  for (const file of files) {
    const tone = TONE[file.status]
    byPath.set(file.path, { tone, badge: file.status })
    const parts = file.path.split('/')
    for (let depth = parts.length - 1; depth > 0; depth--) {
      const folder = parts.slice(0, depth).join('/')
      const current = byPath.get(folder)
      if (!current || RANK[tone] > RANK[current.tone]) byPath.set(folder, { tone })
    }
  }
  return byPath
}

export const GIT_TONE_TEXT: Record<GitTone, string> = {
  modified: 'text-app-warning',
  added: 'text-emerald-400 [[data-diff-palette=colorblind]_&]:text-sky-400',
  deleted: 'text-app-error [[data-diff-palette=colorblind]_&]:text-orange-400',
}
