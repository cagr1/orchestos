import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  buildRoadmapProfile,
  type RoadmapProfile,
  type RoadmapProfileOptions,
} from '../detect/roadmap-profile.ts'
import { roadmapGuidanceHeader, roadmapText } from '../prompts/run-text.ts'

const MAX_PROFILE_CHARS = 4_000
const MAX_DOC_CHARS = 4_000
const MAX_TOTAL_CHARS = 26_000

/**
 * Las guías genéricas (engineering-baseline/disciplines/languages) son conocimiento de OrchestOS,
 * no del proyecto que gestiona — viven centralizadas en la instalación de OrchestOS y no viajan
 * copiadas a cada proyecto nuevo (decisión User, 2026-07-30, IDEAS #M). `project-profile.md` es
 * la única excepción: describe el repo detectado, así que sigue leyéndose solo desde `root` y
 * NUNCA cae al fallback (mostrar el perfil de OrchestOS en un proyecto ajeno sería activamente
 * engañoso, peor que no mostrar nada).
 */
const ROADMAP_DOCS_ROOT = join(import.meta.dir, '..', '..')

interface RoadmapContext {
  profile: RoadmapProfile
  markdown: string
  selected: string[]
  missing: string[]
  blockReason?: string
}

function readBounded(
  root: string,
  relativePath: string,
  max: number,
  fallbackRoot?: string,
): string {
  let path = join(root, relativePath)
  if (!existsSync(path) && fallbackRoot) {
    path = join(fallbackRoot, relativePath)
  }
  if (!existsSync(path)) return ''
  const content = readFileSync(path, 'utf-8')
  return content.length <= max ? content : `${content.slice(0, max)}\n\n${roadmapText('truncated')}`
}

export async function loadRoadmapContext(
  root: string,
  output: string[] = [],
  options: RoadmapProfileOptions = {},
): Promise<RoadmapContext> {
  const profile = await buildRoadmapProfile(root, options)
  const selected: string[] = []
  const missing: string[] = []
  const sections: string[] = [roadmapGuidanceHeader()]

  const profilePath = 'docs/roadmaps/project-profile.md'
  const profileText = readBounded(root, profilePath, MAX_PROFILE_CHARS)
  if (profileText) {
    sections.push(`\n${roadmapText('profile', { profile: profileText })}`)
  }

  const docs = [
    ...profile.disciplines.filter((d) => d.state === 'detected'),
    ...profile.languageProfiles.filter((l) => l.state === 'known'),
  ]
  let used = sections.join('\n').length
  for (const item of docs) {
    if (!item.docPath) {
      missing.push('language' in item ? item.language : item.discipline)
      continue
    }
    const content = readBounded(root, item.docPath, MAX_DOC_CHARS, ROADMAP_DOCS_ROOT)
    if (!content) {
      missing.push('language' in item ? item.language : item.discipline)
      continue
    }
    const label =
      'language' in item
        ? roadmapText('label-language', { name: item.language })
        : roadmapText('label-discipline', { name: item.discipline })
    const section = `\n${roadmapText('doc', { label, state: item.state, content })}`
    if (used + section.length > MAX_TOTAL_CHARS) {
      missing.push(roadmapText('omitted', { label }))
      continue
    }
    sections.push(section)
    selected.push(label)
    used += section.length
  }

  const missingStates = [
    ...profile.disciplines
      .filter((d) => d.state === 'missing')
      .map((d) => roadmapText('missing-discipline', { name: d.discipline })),
    ...profile.languageProfiles
      .filter((l) => l.state === 'missing')
      .map((l) => roadmapText('missing-language', { name: l.language })),
  ]
  const toolchain = new Set(profile.toolchain.map((t) => t.name))
  const missingTooling = profile.languageProfiles
    .filter(
      (l) =>
        (l.language === 'Rust' && !toolchain.has('cargo')) ||
        (l.language === 'Go' && !toolchain.has('go')),
    )
    .map((l) => roadmapText('missing-toolchain', { name: l.language }))
  const missingChecks = [...missingStates, ...missingTooling]
  if (missingChecks.length > 0) {
    sections.push(
      `\n${roadmapText('missing-heading', {
        lines: missingChecks.map((name) => roadmapText('missing-line', { name })).join('\n'),
      })}`,
    )
  }
  const outputNeedsRust = output.some((p) => p.endsWith('.rs'))
  const outputNeedsGo = output.some((p) => p.endsWith('.go'))
  if (
    outputNeedsRust &&
    missingTooling.includes(roadmapText('missing-toolchain', { name: 'Rust' }))
  )
    sections.push(roadmapText('no-cargo'))
  if (outputNeedsGo && missingTooling.includes(roadmapText('missing-toolchain', { name: 'Go' })))
    sections.push(roadmapText('no-go'))
  return {
    profile,
    markdown: sections.join('\n'),
    selected,
    missing: [...missing, ...missingChecks],
  }
}
