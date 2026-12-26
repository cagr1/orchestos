import type { DrawResult } from '../../../../../preview/draw'
import type { ElementPayload } from '../../../../../preview/picker'
import { drawColorNames } from './DrawToolbar'

export type SelectedElement = { element: ElementPayload; feedback: string; dataUrl?: string }

export type Drawing = {
  url: string
  snapshot: Pick<DrawResult['snapshot'], 'width' | 'height' | 'scroll'>
  marks: DrawResult['marks']
}

export type BrowserPick = {
  id: string
  tabId?: string
  capture: Promise<string | undefined>
} & ({ kind: 'element'; element: ElementPayload } | { kind: 'drawing'; drawing: Drawing })

export function selectionImage(dataUrl: string, name: string): File {
  const bytes = Uint8Array.from(atob(dataUrl.slice(dataUrl.indexOf(',') + 1)), (char) =>
    char.charCodeAt(0),
  )
  return new File([bytes], name, { type: 'image/png' })
}

export type PreviewAfterShot = { selector: string; dataUrl: string | null }

/** `image` is the name of the screenshot sent with the selector. */
export type FeedbackTarget = { selector: string; url: string; image?: string }

export function samePage(a: string, b: string): boolean {
  try {
    const [first, second] = [new URL(a), new URL(b)]
    return first.origin === second.origin && first.pathname === second.pathname
  } catch {
    return false
  }
}

export function siteCount(urls: string[]): number {
  return new Set(urls.map((url) => new URL(url).host)).size
}

export function feedbackSelectors(content: string): FeedbackTarget[] {
  const targets: FeedbackTarget[] = []
  for (const [, block] of content.matchAll(
    /^## Design feedback[^\n]*\n([\s\S]*?)(?=^## |$(?![\s\S]))/gm,
  )) {
    let url = ''
    let last: FeedbackTarget | undefined
    for (const [, field, value] of block.matchAll(/^\*\*(URL|Selector|Screenshot):\*\* (.+)$/gm)) {
      if (field === 'URL') url = value
      else if (field === 'Screenshot') {
        const image = value.match(/^(element-\d+\.png) /)?.[1]
        if (last && image) last.image = image
      } else if (/^`.+`$/.test(value)) {
        last = { selector: value.slice(1, -1), url }
        targets.push(last)
      }
    }
  }
  return targets
}

/** What the user reads of a message: the agent still receives the page, selectors and HTML. */
export function visibleFeedback(content: string): string {
  if (!/^## Design feedback: /m.test(content)) return content
  const labels: string[] = []
  const text = content
    .replace(/^\*\*HTML:\*\*\n```html\n[\s\S]*?\n```$/gm, '')
    .replace(/^### \d+\. text · \w+\n\*\*Text:\*\* "([\s\S]*?)"$/gm, '$1')
    .replace(/^### \d+\. (.+)$/gm, (_, label: string) => {
      labels.push(label)
      return / · \w+$/.test(label) ? '' : label
    })
    .replace(/^\*\*Text:\*\* "[\s\S]*?"$/gm, '')
    .replace(/^(?:## Design feedback: |\*\*(?:URL|Viewport|Screenshot|Selector):\*\* ).*$/gm, '')
    .replace(/^\*\*Feedback:\*\* (?:\(none\)$)?/gm, '')
    .replace(/\n{2,}/g, '\n\n')
    .trim()
  return text || labels.join('\n')
}

export function feedbackAfterTurn(
  wasPending: boolean,
  pending: boolean,
  turnId: string,
  content: string,
  steps: { added: number | null; removed: number | null; tool: string | null }[],
  requested: ReadonlySet<string>,
): FeedbackTarget[] {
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
): FeedbackTarget[] {
  if (status !== 'done' || !previousStatus || previousStatus === 'done' || requested.has(key))
    return []
  return feedbackSelectors(content)
}

export function designFeedbackBlock(selections: (SelectedElement & { file?: string })[]): string {
  const url = selections[0]?.element.url ?? ''
  const pages = new Set(selections.map(({ element }) => element.url)).size
  const head =
    pages > 1
      ? `## Design feedback: ${pages} pages`
      : `## Design feedback: ${new URL(url).pathname}\n\n**URL:** ${url}`
  return `${head}\n\n${selections
    .map(
      ({ element, feedback, dataUrl, file }, index) =>
        `### ${index + 1}. ${element.tag} "${element.text.slice(0, 40)}"\n${pages > 1 ? `**URL:** ${element.url}\n` : ''}**Selector:** \`${element.selector}\`\n**Text:** "${element.text}"\n${dataUrl ? `**Screenshot:** ${file ?? `element-${index + 1}.png`} (attached)\n` : ''}**Feedback:** ${feedback.trim() || '(none)'}\n**HTML:**\n\`\`\`html\n${element.html.slice(0, 600)}\n\`\`\``,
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
  snapshot: Drawing['snapshot']
  marks: DrawResult['marks']
  feedback: string
  image?: string
}): string {
  const head = [
    `## Design feedback: ${new URL(url).pathname}\n`,
    `**URL:** ${url}`,
    `**Viewport:** ${snapshot.width}×${snapshot.height} · scroll ${Math.round(snapshot.scroll.y)}`,
    ...(image ? [`**Screenshot:** ${image} (attached)`] : []),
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
