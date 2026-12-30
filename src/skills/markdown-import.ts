import { parse } from 'yaml'
import { type SkillDef, validateSkill } from './registry.ts'

export function readSkillFrontmatter(markdown: string) {
  const match = markdown
    .replace(/^\uFEFF/, '')
    .match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)([\s\S]*)$/)
  if (!match) throw new Error('SKILL.md must contain YAML frontmatter and a Markdown body')
  const frontmatter = parse(match[1]!)
  if (!frontmatter || typeof frontmatter !== 'object' || Array.isArray(frontmatter))
    throw new Error('Invalid SKILL.md frontmatter')
  if (typeof frontmatter.name !== 'string') throw new Error('SKILL.md requires a name')
  return {
    name: frontmatter.name as string,
    description:
      typeof frontmatter.description === 'string' ? (frontmatter.description as string) : '',
    body: match[2]!,
    frontmatter,
  }
}

export function skillId(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
}

export function convertSkillMarkdown(
  markdown: string,
  sourceUrl: string,
  /** Files copied next to SKILL.md: links to them need no warning. */
  copied: ReadonlySet<string> = new Set(),
): { skill: SkillDef; warnings: string[] } {
  const { name, body, frontmatter } = readSkillFrontmatter(markdown)
  const id = skillId(name)
  const instructions = body.trim()
  const skill = validateSkill(
    {
      id,
      version: '1.0.0',
      name,
      description: frontmatter.description,
      instructions,
      targets: ['claude', 'openai'],
      source: { url: sourceUrl, fetchedAt: new Date().toISOString() },
    },
    'SKILL.md',
  )
  // Links stay literal in the instructions.
  const links = new Set<string>()
  for (const link of instructions.matchAll(
    /\[[^\]]*\]\(([^\s)]+)(?:\s+[^)]*)?\)|^\[[^\]]+\]:\s*(\S+)/gm,
  )) {
    const target = link[1] ?? link[2]!
    if (/^(?:mailto:|#)/.test(target)) continue
    if (/^(?:https?:|\/\/)/.test(target)) {
      const linked = new URL(target, sourceUrl)
      const source = new URL(sourceUrl)
      const repo = source.pathname.split('/').filter(Boolean).slice(0, 2).join('/')
      if (linked.hostname !== source.hostname || !linked.pathname.startsWith(`/${repo}/`)) continue
    } else if (copied.has(target.replace(/[?#].*$/, '').replace(/^(?:\.\/)+/, ''))) continue
    // `[title](URL)` is a placeholder, not a file.
    else if (!/[./]/.test(target)) continue
    links.add(target)
  }
  return { skill, warnings: [...links].map((link) => `Auxiliary file was not imported: ${link}`) }
}
