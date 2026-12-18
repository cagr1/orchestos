# USO.93.3 — Un fallo del verificador no se cobra al ejecutor

Criterio: hay que separar "el código del ejecutor no cumple" de "el verificador no pudo verificar" en las ramas de
checks y outputs del harness sin abrir un hueco por el que un fallo real pase como no verificado.

Plan madre: `docs/specs/USO.93-orquestacion-visible.md` § Cambio 3 (INS-2026-042). Antes: 93.2 entrega al
orquestador todo `paused`/`failed`/`blocked` (`src/dashboard/chat-followups.ts`).

## Hoy (verificado 12-18)

- Juez LLM caído: ya pausa sin cobrar intento (`src/run/harness.ts:1620-1672`, `failureStatus('paused')`,
  `preserveAttempt`, texto `qa-unavailable` en `src/prompts/run/harness.md:35`). Referencia de cómo debe quedar.
- Checks: un comando rechazado se registra `failure_kind: 'check'` y entra a la cuenta `retry_count + 1 >=
  MAX_RETRIES` → `retry`/`paused` (`harness.ts:1420-1431`, `1487-1505`). No distingue si el comando falló porque el
  código está mal o porque el verificador no pudo correrlo.
- `runVerification` lanza `VerificationDenied` (sin sandbox, proyecto contiene el home, falta el script, no se
  rastrean procesos — `src/run/verification.ts:292-307`, `333-350`) y devuelve `exitCode`/`timedOut`/`cancelled`.
- Outputs ausentes (`harness.ts:1112-1137`) son culpa del ejecutor: no se tocan.

## Cambio

1. **Clasificar el fallo del check.** Es del verificador si: `VerificationDenied`; el comando no existe (exit 127,
   `command not found`, `not found in PATH`, `ENOENT` al hacer spawn); la ruta del comando o del criterio queda fuera
   de donde el verificador puede correr; el binario del juez/herramienta no está; `timedOut` del verificador por
   causa propia (no por el código del proyecto colgado — si no se puede distinguir, cuenta como del ejecutor).
   Todo lo demás (exit ≠ 0 del comando con el binario presente, assert que falla) sigue siendo del ejecutor.
   Una función pura `classifyCheckFailure(result | error) → 'executor' | { verifier: reason }` con tests de tabla.
2. **Fallo del verificador → `paused`, sin cobrar.** Igual que la rama del juez caído: `failureStatus('paused')`,
   `preserveAttempt(reason, true)`, sin `retry_count + 1`, `failure_kind: 'verifier'` (añadir al tipo/CHECK si lo
   hay), motivo `no pude verificar: <motivo>` (texto nuevo `verifier-unavailable` en `harness.md`, junto a
   `qa-unavailable`). El run queda registrado con el comando y la salida.
3. **El orquestador lo recibe.** El evento de 93.2 ya lleva `reason`; comprobar que el `reason` del followup es el
   `no pude verificar: …` (no un genérico) para que el orquestador pueda reparar el comando o preguntar.

## No tocar

Outputs ausentes, veredicto `fail` del juez, integridad (tamper), `MAX_RETRIES`, umbrales de cobertura, 93.2.

## Verificación

- Tests de tabla de `classifyCheckFailure` (exit 127, ENOENT, `VerificationDenied`, exit 1 con binario presente →
  ejecutor).
- Test de harness: un check con comando inexistente deja la tarea `paused`, `retry_count` sin cambiar, run con
  `failure_kind: 'verifier'` y motivo `no pude verificar: …`; un check que falla por assert sigue cobrando intento.
  Probado en rojo con el código actual.
- `bun run typecheck`, `bun run lint`, `bun run test:coverage`.
- El ejecutor no commitea. El cerebro hace el en vivo (tarea con un criterio cuyo comando no existe → pausa sin
  cobrar → el orquestador vuelve y lo explica).
