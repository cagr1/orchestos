#!/usr/bin/env node
/**
 * Hook `SessionStart`: inyecta `bun run next` (lote de NEXT.md + ítems listos de PLAN.md).
 *
 * El hook debe costar poco contexto y nunca impedir un arranque. `bun run next`
 * consulta `plan_items` y acota su salida; si Bun, la DB o el comando fallan,
 * este proceso sale en silencio.
 */
import { execFileSync } from 'node:child_process'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..')

function nextContext() {
  try {
    const output = execFileSync('bun', ['run', '--silent', 'next'], {
      cwd: ROOT,
      encoding: 'utf8',
      timeout: 4_000,
    }).trim()
    return output || null
  } catch {
    return null
  }
}

function main() {
  const context = nextContext()
  if (!context) return
  console.log(
    JSON.stringify({
      hookSpecificOutput: {
        hookEventName: 'SessionStart',
        additionalContext:
          'Arranque (`bun run next`): lote de NEXT.md y luego los ítems listos de PLAN.md. Se trabaja el lote en su orden.\n\n' +
          context,
      },
    }),
  )
}

try {
  main()
} catch {
  // Fallar abierto: un hook no puede romper el inicio de una sesión.
}
