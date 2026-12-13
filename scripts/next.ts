import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { batchFromNext } from '../src/chat/next-batch.ts'
import type { PlanItem } from '../src/db/plan-items.ts'
import { configureWorktreePlanHome } from './plan-worktree-home.ts'

export const MAX_NEXT_ITEMS = 12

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
