/**
 * Preload de `bun test`. Hace dos cosas, en este orden estricto:
 *   1. Aísla la DB de la suite en un home temporal propio.
 *   2. Garantiza el esquema antes del primer test.
 *
 * ── 1. AISLAMIENTO (2026-09-11) ────────────────────────────────────────────
 * Sin esto, `bun test` escribe en la MISMA `~/.orchestos/db.sqlite` que lee el
 * dashboard real: cualquier test que inserta filas sin limpiarlas en `afterAll`
 * las deja ahí para siempre, visibles en la UI de Carlos. Medido el 2026-09-11:
 * una corrida completa genera 262KB de DB.
 *
 * Es un patrón RECURRENTE, no un bug cerrado. Se "resolvió" en docs/done/ideas-2026-07.md #20
 * (2026-07-05, 8 archivos, 1800 filas purgadas) mirando solo la tabla `runs`, y
 * volvió en Mes 18/I.6 sobre `memory_entries` — el síntoma fue que las memory
 * cards del dashboard mostraban "Alpha"/"topic-a"/"Entry A content" y CERO
 * entradas reales. Auditar test por test no es garantía: cada tabla nueva es un
 * candidato nuevo a la misma fuga, y depende de que alguien se acuerde.
 *
 * El aislamiento se arregla UNA VEZ en la infraestructura, como el problema de
 * migraciones de abajo. El mecanismo ya existía (`ORCHESTOS_HOME`, honrado por
 * `src/db/sqlite.ts`, `settings-store.ts`, `router/model-catalog.ts`); lo único
 * que faltaba era que la suite lo usara.
 *
 * Un `ORCHESTOS_HOME` ya presente NO se pisa: `gate:evidence` y
 * `run-evidence-gate.ts` declaran el suyo a propósito y deben mandar ellos.
 *
 * El home lleva el PID porque Stryker corre 4 shards en procesos paralelos
 * sobre la misma máquina; compartir un único directorio los haría pelear por el
 * lock de SQLite.
 *
 * ── 2. MIGRACIONES ─────────────────────────────────────────────────────────
 * (incidente Mutation Shards, rojo del 2026-08-27 al 2026-08-31)
 * `src/db/sqlite.ts` congela `ORCHESTOS_HOME` en su primer import (es un `const`
 * de módulo), pero NADIE corría `runMigrations()` en el camino de test: solo lo
 * hace `cli.ts` en top-level y un puñado de archivos sueltos.
 *
 * O sea que un test que usa la DB pasaba únicamente si:
 *   a) la DB del host ya tenía las tablas —el caso del Mac de Carlos, que usa el
 *      dashboard a diario y por eso NUNCA vio el fallo—, o
 *   b) otro archivo que sí llama `runMigrations()` corría antes en el proceso.
 * (b) depende del ORDEN de archivos, y el orden depende del conjunto ejecutado:
 *   · `bun run test:coverage` → repo entero ✅
 *   · Stryker → `bun test src/__tests__` (subconjunto) ❌ `no such table: runs`
 * Stryker lee eso como "failed tests in the initial test run" y aborta los 4
 * shards en ~35s sin mutar una línea.
 *
 * Mismo patrón de fondo que `reference-ci-host-environment-drift`: el test no
 * afirmaba sobre su propio estado sino sobre el del host.
 */
import { afterAll } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// Git for Windows turns LF into CRLF by default; fixtures compare bytes, so the host's setting must not decide.
if (process.platform === 'win32' && !process.env.GIT_CONFIG_COUNT)
  Object.assign(process.env, {
    GIT_CONFIG_COUNT: '1',
    GIT_CONFIG_KEY_0: 'core.autocrlf',
    GIT_CONFIG_VALUE_0: 'false',
  })

if (!process.env.ORCHESTOS_HOME) {
  const home = mkdtempSync(join(tmpdir(), `orchestos-test-home-${process.pid}-`))
  process.env.ORCHESTOS_HOME = home
  // bun test does not fire process 'exit' listeners from a preload; afterAll in a preload is global.
  afterAll(() => {
    try {
      rmSync(home, { recursive: true, force: true })
    } catch (error) {
      // Windows will not delete the database while this same process has it open.
      const code = (error as NodeJS.ErrnoException).code
      if (process.platform !== 'win32' || code !== 'EBUSY') throw error
    }
  })
}

// Load after setting ORCHESTOS_HOME. Bun 1.3.14's parallel runner skips the
// continuation of a preload's top-level await.
const { runMigrations } = require('../src/db/migrate.ts') as typeof import('../src/db/migrate.ts')
runMigrations()
