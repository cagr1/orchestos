import type { DrawResult } from '../../../../../preview/draw'
import type { ElementPayload } from '../../../../../preview/picker'
import { drawColorNames } from './DrawToolbar'

export type SelectedElement = { element: ElementPayload; feedback: string; dataUrl?: string }

export type BrowserPick = {
  element: ElementPayload
  capture: Promise<string | undefined>
}

export function selectionImage(dataUrl: string, index: number): File {
  const bytes = Uint8Array.from(atob(dataUrl.slice(dataUrl.indexOf(',') + 1)), (char) =>
    char.charCodeAt(0),
  )
  return new File([bytes], `element-${index + 1}.png`, { type: 'image/png' })
}

export type PreviewAfterShot = { selector: string; dataUrl: string | null }

export function feedbackSelectors(content: string): string[] {
  const block = content.match(/^## Design feedback[^\n]*\n([\s\S]*?)(?=^## |$(?![\s\S]))/m)
  if (!block) return []
  return Array.from(block[1].matchAll(/^\*\*Selector:\*\* `([^\n]+)`$/gm), (match) => match[1])
}

export function feedbackAfterTurn(
  wasPending: boolean,
  pending: boolean,
  turnId: string,
  content: string,
  steps: { added: number | null; removed: number | null; tool: string | null }[],
  requested: ReadonlySet<string>,
): string[] {
  if (!wasPending || pending || requested.has(turnId)) return []
  if (
    !steps.some(
      (step) =>
        (step.added ?? 0) > 0 ||
        (step.removed ?? 0) > 0 ||
        /^(?:Edit|Write)$/i.test(step.tool ?? ''),
    )
  )
    return []
  return feedbackSelectors(content)
}

// A Dev turn can hand the change to a task: the element is captured again once the task is integrated.
export function feedbackAfterTask(
  previousStatus: string | undefined,
  status: string,
  key: string,
  content: string,
  requested: ReadonlySet<string>,
): string[] {
  if (status !== 'done' || !previousStatus || previousStatus === 'done' || requested.has(key))
    return []
  return feedbackSelectors(content)
}

export function designFeedbackBlock(selections: SelectedElement[]): string {
  const url = selections[0]?.element.url ?? ''
  return `## Design feedback: ${new URL(url).pathname}\n\n**URL:** ${url}\n\n${selections
    .map(
      ({ element, feedback, dataUrl }, index) =>
        `### ${index + 1}. ${element.tag} "${element.text.slice(0, 40)}"\n**Selector:** \`${element.selector}\`\n**Text:** "${element.text}"\n${dataUrl ? `**Screenshot:** element-${index + 1}.png (attached)\n` : ''}**Feedback:** ${feedback.trim() || '(none)'}\n**HTML:**\n\`\`\`html\n${element.html.slice(0, 600)}\n\`\`\``,
    )
    .join('\n\n')}`
}

/** `url` is the real address of the page, not the proxy's. */
export function drawingBlock({
  url,
  snapshot,
  marks,
  feedback,
  image,
}: {
  url: string
  snapshot: DrawResult['snapshot']
  marks: DrawResult['marks']
  feedback: string
  image: boolean
}): string {
  const head = [
    `## Design feedback: ${new URL(url).pathname}\n`,
    `**URL:** ${url}`,
    `**Viewport:** ${snapshot.width}×${snapshot.height} · scroll ${Math.round(snapshot.scroll.y)}`,
    ...(image ? ['**Screenshot:** drawing.png (attached)'] : []),
    `**Feedback:** ${feedback.trim() || '(none)'}`,
  ].join('\n')
  const strokes = marks.map(({ tool, color, text, elements }, index) =>
    [
      `### ${index + 1}. ${tool} · ${drawColorNames[color]}`,
      ...(text ? [`**Text:** "${text}"`] : []),
      ...elements.map(
        ({ selector, html }) =>
          `**Selector:** \`${selector}\`\n**HTML:**\n\`\`\`html\n${html.slice(0, 600)}\n\`\`\``,
      ),
    ].join('\n'),
  )
  return [head, ...strokes].join('\n\n')
}
