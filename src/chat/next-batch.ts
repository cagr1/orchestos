/** Encabezados de `NEXT.md` que fijan el lote en curso (los que escribe `/cut`); el resto se lee a pedido. */
export const BATCH_SECTIONS = [
  'Rumbo',
  'Orden',
  'Decisiones pendientes',
  'Status',
  'Next',
  'Pending decisions',
] as const

/** Tope del lote en contexto: un `NEXT.md` sin podar no puede inflar cada turno. */
export const MAX_BATCH_CHARS = 4000

/** Extrae de `NEXT.md` las secciones cuyo título empieza por un nombre de `BATCH_SECTIONS`. */
export function batchFromNext(markdown: string): string | null {
  const sections: string[][] = []
  let current: string[] | null = null
  let inFence = false
  for (const line of markdown.split('\n')) {
    if (/^(```|~~~)/.test(line)) inFence = !inFence
    const title = inFence ? undefined : line.match(/^## (.*)$/)?.[1]
    if (title !== undefined) {
      current = BATCH_SECTIONS.some((name) => title.startsWith(name)) ? [line] : null
      if (current) sections.push(current)
    } else current?.push(line)
  }
  const text = sections.map((lines) => lines.join('\n').trim()).join('\n\n')
  return text || null
}

/** Lote para el contexto del chat: las secciones conocidas o, si no hay, el archivo; siempre con tope. */
export function chatBatch(markdown: string): string | null {
  const text = (batchFromNext(markdown) ?? markdown).trim()
  if (!text) return null
  return text.length > MAX_BATCH_CHARS
    ? `${text.slice(0, MAX_BATCH_CHARS)}\n… (NEXT.md continues)`
    : text
}
