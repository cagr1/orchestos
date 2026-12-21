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

type Role = 'goal' | 'order' | 'decisions'
const ROLES: Record<(typeof BATCH_SECTIONS)[number], Role> = {
  Rumbo: 'goal',
  Status: 'goal',
  Orden: 'order',
  Next: 'order',
  'Decisiones pendientes': 'decisions',
  'Pending decisions': 'decisions',
}

interface Line {
  text: string
  /** Dentro de una cerca (o la cerca misma): nunca es encabezado ni paso de la lista. */
  fenced: boolean
}
interface Section {
  title: string
  role: Role
  lines: Line[]
}

function batchSections(markdown: string): Section[] {
  const sections: Section[] = []
  let current: Section | null = null
  let fence: string | null = null
  for (const text of markdown.replace(/\r\n?/g, '\n').split('\n')) {
    const [, marker, rest = ''] = text.match(/^ {0,3}(`{3,}|~{3,})(.*)$/) ?? []
    const wasFenced = !!fence
    // Cierra solo una cerca del mismo carácter, al menos igual de larga y sin texto detrás (CommonMark).
    if (marker && !fence) fence = marker
    else if (
      marker &&
      fence &&
      marker[0] === fence[0] &&
      marker.length >= fence.length &&
      !rest.trim()
    )
      fence = null
    const fenced = wasFenced || !!marker
    const title = fenced ? undefined : text.match(/^## (.*)$/)?.[1]
    if (title !== undefined) {
      const name = BATCH_SECTIONS.find((n) => title.startsWith(n))
      current = name ? { title, role: ROLES[name], lines: [] } : null
      if (current) sections.push(current)
    } else current?.lines.push({ text, fenced })
  }
  return sections
}

const body = (lines: Line[]) =>
  lines
    .map((l) => l.text)
    .join('\n')
    .trim()

/** Extrae de `NEXT.md` las secciones cuyo título empieza por un nombre de `BATCH_SECTIONS`. */
export function batchFromNext(markdown: string): string | null {
  const text = batchSections(markdown)
    .map((s) => [`## ${s.title}`, ...s.lines.map((l) => l.text)].join('\n').trim())
    .join('\n\n')
  return text || null
}

type Entry = { step: number | null; lines: Line[]; contentIndent: number }

/** Parte una sección de orden en pasos de lista de primer nivel; lo demás (texto, `###`) queda como entrada sin paso. */
function orderEntries(lines: Line[]): Entry[] {
  const entries: Entry[] = []
  let current: Entry | null = null
  let afterBlank = false
  for (const line of lines) {
    const step: number | null = (current as Entry | null)?.step ?? null
    const contentIndent: number = (current as Entry | null)?.contentIndent ?? 0
    const match = line.fenced
      ? null
      : line.text.match(/^( {0,3})(?:(\d+)[.)]|[-*+])(?:(\s+)\S|\s*$)/)
    const lineIndent = line.text.match(/^ */)?.[0].length ?? 0
    // Lo sangrado hasta el contenido del paso actual (sublista, párrafo) es de ese paso; lo de menos sangría
    // tras una línea en blanco, o un `###`, lo cierra (CommonMark).
    const inside: boolean = step !== null && lineIndent >= contentIndent
    const item: RegExpMatchArray | null = match && !inside ? match : null
    const heading = !line.fenced && /^ {0,3}#{3,6}\s/.test(line.text)
    const blank = !line.text.trim()
    const ends = step !== null && afterBlank && !blank && !inside && !line.fenced
    if (item || heading || ends || !current) {
      current = {
        step: item ? Number(item[2] ?? -1) : null,
        lines: [],
        // Paso sin texto en su primera línea: el contenido empieza un espacio tras el marcador.
        contentIndent: item ? (item[3] ? item[0].length - 1 : item[0].trimEnd().length + 1) : 0,
      }
      entries.push(current)
    }
    current.lines.push(line)
    if (heading) current = null
    afterBlank = blank
  }
  return entries.filter((e) => body(e.lines))
}

const indent = (text: string) => text.replace(/^/gm, '  ')

/**
 * Lote para el agente: la siguiente acción primero y sin ambigüedad, luego la preparación (paso 0), el resto del
 * orden, el objetivo y las decisiones del usuario aparte. Sin secciones conocidas va el archivo entero. Siempre con tope.
 */
export function chatBatch(markdown: string, canReadNext = false): string | null {
  const sections = batchSections(markdown)
  const text = (
    sections.length ? brief(sections, canReadNext) : markdown.replace(/\r\n?/g, '\n')
  ).trim()
  if (!text) return null
  return text.length > MAX_BATCH_CHARS
    ? `${text.slice(0, MAX_BATCH_CHARS)}\n… (NEXT.md continues)`
    : text
}

function brief(sections: Section[], canReadNext: boolean): string {
  const of = (role: Role) => sections.filter((s) => s.role === role)
  const entries = of('order').flatMap((s) => orderEntries(s.lines))
  const actionAt = entries.findIndex((e) => e.step !== null && e.step !== 0)
  const action = entries[actionAt]
  const compact = canReadNext && !!action
  const before = actionAt < 0 ? entries : entries.slice(0, actionAt)
  const preparation = entries.filter((e) => e.step === 0)
  const notes = [
    ...of('order')
      .map((s) => s.title.replace(/^\S+\s*[—–:-]?\s*/, '').trim())
      .filter(Boolean),
    ...before.filter((e) => e.step !== 0).map((e) => body(e.lines)),
  ]
  const after = actionAt < 0 ? [] : entries.slice(actionAt + 1).filter((e) => e.step !== 0)
  const out: string[] = []
  if (action) out.push(`Next action:\n${indent(body(action.lines))}`)
  if (preparation.length)
    out.push(
      `Preparation (setup before the action, not the action itself):\n${indent(preparation.map((e) => body(e.lines)).join('\n'))}`,
    )
  if (!compact) {
    if (after.length)
      out.push(`Then, in order:\n${indent(after.map((e) => body(e.lines)).join('\n'))}`)
    if (notes.length) out.push(`${action ? 'Order notes' : 'Order'}:\n${indent(notes.join('\n'))}`)
    const goal = of('goal')
      .map((s) => body(s.lines))
      .filter(Boolean)
    if (goal.length) out.push(`Goal:\n${indent(goal.join('\n'))}`)
  }
  const decisions = of('decisions')
    .map((s) => body(s.lines))
    .filter(Boolean)
  if (decisions.length)
    out.push(
      `Pending decisions (the user's call; do not decide or act on them):\n${indent(decisions.join('\n'))}`,
    )
  if (compact) out.push('Read NEXT.md for the rest of the batch.')
  return out.join('\n\n')
}
