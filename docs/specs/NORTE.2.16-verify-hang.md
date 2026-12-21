# NORTE.2.16 — `verify_web`: un cuelgue del navegador se nombra y se recupera en un minuto

Criterio: límites y reintento sin convertir un cuelgue en aprobado ni un fallo de la página en "navegador no disponible".

Evidencia (12-21, tarea `chat-d2b5307f…`): `verify-web: SKIPPED — browser unavailable: no response in 300 s`; repetido, PASS en
22 s. Hubo otro cuelgue el mismo día en Prueba6. No se reproduce en 4 corridas simultáneas (~24 s). La causa no se
conoce: `within()` (`src/verify/web.ts:564`) corta todo a los 300 s y no dice qué operación quedó esperando.

## Cambio (`src/verify/web.ts`)
1. Cada inspección (una página en un ancho) tiene 60 s. El error nombra el paso en curso: `newPage`, `goto`, `idle`,
   `screenshot N`, `scroll N`, `measure`, `GET /ruta`, `close`.
2. Si vence: cerrar ese navegador (máximo 5 s), lanzar otro y repetir solo esa inspección, una vez, descartando sus
   hallazgos y capturas parciales. Si vence de nuevo: SKIPPED como hoy, con el paso.
3. Un cuelgue recuperado se dice en una línea del resultado (`recovered: 390px / stuck at screenshot 4`) y en la salida
   de error del proceso. No cambia el veredicto.
4. Las operaciones sin límite propio (`newPage`, `evaluate`, `page.close`) quedan cubiertas. El tope total sigue en 300 s.

No tocar: criterios juzgados, formato PASS/FAIL, `PLAN.md`, `NEXT.md`. Sin commits. No usar el puerto 4242.

Preflight: `bun run agent:preflight -- --item NORTE.2.16 --agent codex`.

## Verificación
Navegador simulado: se cuelga una vez en `screenshot` → PASS con línea `recovered`; se cuelga siempre → SKIPPED con el paso;
error real de la página → sigue siendo FAIL, sin reintento; sin capturas duplicadas. Límites inyectables: cada prueba
en menos de 1 s. Rojo antes, verde después. `bunx tsc --noEmit`, `bun run lint`, `bun test ./src/verify ./src/mcp`.
