# PROC.3.1 — `brain-no-code.js` avisa, no bloquea

Rol: `mecanico`. GO de Carlos (2026-12-07): "si el edit es corto el cerebro puede escribir el código; se pierde más
tiempo escribiendo un spec". Ese mismo día el hook negó un Edit de 1 línea en `.claude/hooks/startup-guard.js` y
costó una delegación entera (PROC.4).

## Qué cambiar — `.claude/hooks/brain-no-code.js`

1. `main()` (líneas 188-204) deja de emitir `permissionDecision: 'deny'`. Cuando `shouldDeny` devuelve algo, imprime:

       {"systemMessage": "<aviso>", "hookSpecificOutput": {"hookEventName": "PreToolUse", "additionalContext": "<aviso>"}}

   sin `permissionDecision` (la herramienta sigue su curso normal de permisos). `<aviso>`:
   - Edit/MultiEdit > 20 líneas, `Write` de código o escritura por Bash: `Aviso: el cerebro escribe código en <ruta>
     (<N> líneas). Lo grande se delega con un spec (AGENTS.md § Protocolo de delegación).`
   - Más de 40 líneas en la sesión (`countSmallFix`, línea 41): `Aviso: <total> líneas de código del cerebro en esta
     sesión.` y el contador sigue sumando (hoy deja de sumar al pasar el tope).
2. Quitar la regla de la línea 162 (`.claude/hooks/` siempre negado): un Edit chico ahí cuenta como cualquier otro.
3. Renombrar `shouldDeny` → `codeWriteWarning` y `MESSAGE_PREFIX`/`FIX_LIMIT_MESSAGE` a los textos del punto 1.
4. El comentario de cabecera dice que el hook avisa y mide, no bloquea.

## Qué no tocar

`.claude/settings.json`, `scripts/writer-lock.mjs`, `subagent-budget.js` (son PROC.3.2 y PROC.3.3), la detección de
rutas y de escrituras por Bash, `ORCHESTOS_ROLE=executor` (sin aviso), el reinicio del contador al delegar.

## Verificación

- `tests/hooks/brain-no-code.test.ts`: los casos que esperaban `deny` esperan ahora el aviso y ningún
  `permissionDecision`; caso nuevo: Edit de 1 línea en `.claude/hooks/x.js` → sin salida.
  `bun test tests/hooks/brain-no-code.test.ts` 0 fail.
- `bunx biome check .claude/hooks/brain-no-code.js tests/hooks/brain-no-code.test.ts` sin errores.
- A mano: `echo '{"tool_name":"Write","tool_input":{"file_path":"src/x.ts","content":"a"},"session_id":"t"}' | BRAIN_FIXES_ROOT=/tmp/bf node .claude/hooks/brain-no-code.js`
  → JSON con `systemMessage` y sin `permissionDecision`.
