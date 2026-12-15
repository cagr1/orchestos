import { render } from './render.ts'

export function toolText(
  template: string,
  section: string,
  vars: Record<string, string> = {},
): string {
  const heading = `## ${section}\n`
  const start = template.indexOf(heading)
  if (start === -1) throw new Error(`Missing tool prompt section: ${section}`)
  const [body] = template.slice(start + heading.length).split('\n## ', 1)
  if (!body?.trim()) throw new Error(`Empty tool prompt section: ${section}`)
  return render(body.trim(), vars)
}
