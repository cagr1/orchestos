import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { parseJson, z } from '../../boundary/index.ts'

const costStateSchema = z.object({ type: z.literal('cost-state'), totalCostUSD: z.number() })

/** Lo que una sesión de Claude lleva gastado, según el último `cost-state` de su transcript; 0 si no lo guardó. */
export function claudeSessionCost(
  env: Record<string, string | undefined>,
  sessionId: string | undefined,
): number {
  if (!sessionId) return 0
  const projects = join(env.CLAUDE_CONFIG_DIR || join(env.HOME || homedir(), '.claude'), 'projects')
  try {
    for (const project of readdirSync(projects)) {
      const path = join(projects, project, `${sessionId}.jsonl`)
      if (!existsSync(path)) continue
      for (const line of readFileSync(path, 'utf8').split('\n').reverse()) {
        if (!line.includes('"cost-state"')) continue
        const state = parseJson(costStateSchema, line)
        if (state.ok) return state.data.totalCostUSD
      }
    }
  } catch {}
  return 0
}

/** `claude --resume` informa el acumulado de la sesión. Un total menor que lo previo no lo incluye. */
export function claudeCostSince(total: number, before: number): number {
  return total < before ? total : total - before
}
