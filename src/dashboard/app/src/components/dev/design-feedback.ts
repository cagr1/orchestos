import type { ElementPayload } from '../../../../../preview/picker'

export type SelectedElement = { element: ElementPayload; feedback: string; dataUrl?: string }

export function designFeedbackBlock(selections: SelectedElement[]): string {
  const url = selections[0]?.element.url ?? ''
  return `## Design feedback: ${new URL(url).pathname}\n\n**URL:** ${url}\n\n${selections
    .map(
      ({ element, feedback, dataUrl }, index) =>
        `### ${index + 1}. ${element.tag} "${element.text.slice(0, 40)}"\n**Selector:** \`${element.selector}\`\n**Text:** "${element.text}"\n${dataUrl ? `**Screenshot:** element-${index + 1}.png (attached)\n` : ''}**Feedback:** ${feedback.trim() || '(none)'}\n**Styles:** \`${Object.entries(
          element.styles,
        )
          .map(([key, value]) => `${key}: ${value}`)
          .join('; ')}\`\n**HTML:**\n\`\`\`html\n${element.html.slice(0, 600)}\n\`\`\``,
    )
    .join('\n\n')}`
}
