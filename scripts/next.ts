import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { PlanItem } from '../src/db/plan-items.ts'
import { configureWorktreePlanHome } from './plan-worktree-home.ts'

export const MAX_NEXT_ITEMS = 12

/** Secciones de `NEXT.md` que fijan el lote en curso; el resto (trampas, entorno) se lee a pedido. */
export const BATCH_SECTIONS = ['Rumbo', 'Orden', 'Decisiones pendientes'] as const

/** Extrae de `NEXT.md` las secciones cuyo título empieza por un nombre de `BATCH_SECTIONS`. */
export function batchFromNext(markdown: string): string | null {
  const sections: string[][] = []
  let current: string[] | null = null
  let inFence = false
  for (const line of markdown.split('\n')) {
    if (/^(```|~~~)/.test(line)) inFence = !inFence
    const title = inFence ? null : line.match(/^## (.*)$/)?.[1]
    if (title !== undefined && title !== null) {
      current = BATCH_SECTIONS.some((name) => title.startsWith(name)) ? [line] : null
      if (current) sections.push(current)
    } else current?.push(line)
  }
  const text = sections.map((lines) => lines.join('\n').trim()).join('\n\n')
  return text || null
}

/** Lo que imprime `bun run next`: el lote de `<root>/NEXT.md` (si existe) y los ítems dados. */
export function nextOutput(items: PlanItem[], root: string): string {
  const nextPath = resolve(root, 'NEXT.md')
  return renderNext(
    items,
    existsSync(nextPath) ? batchFromNext(readFileSync(nextPath, 'utf8')) : null,
  )
}

/** Render compacto para SessionStart: lote de `NEXT.md` primero, luego los ítems listos de la DB. */
export function renderNext(items: PlanItem[], batch: string | null = null): string {
  const lines: string[] = []
  if (batch)
    lines.push('Lote en curso (NEXT.md) — se trabaja en este orden:', '', batch, '', '---', '')

  if (items.length === 0) {
    lines.push('No hay ítems abiertos con todas sus dependencias cerradas.')
    return lines.join('\n')
  }

  const visible = items.slice(0, MAX_NEXT_ITEMS)
  lines.push(`Ítems listos para tomar (PLAN.md): ${items.length}`)
  for (const item of visible) lines.push(`${item.id} — ${item.title}`)
  if (items.length > visible.length) lines.push(`… ${items.length - visible.length} más.`)
  return lines.join('\n')
}

if (import.meta.main) {
  configureWorktreePlanHome()
  const { runMigrations } = await import('../src/db/migrate.ts')
  const { readyItems } = await import('../src/db/plan-items.ts')
  runMigrations()
  process.stdout.write(`${nextOutput(readyItems(), resolve(import.meta.dir, '..'))}\n`)
}
