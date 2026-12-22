# NORTE.2.20 — La comprobación visual baja de 9 a ≤ 5 s

Criterio: concurrencia y estado compartido en `PreviewSession`; un error aquí da capturas falsas.
Evidencia: `docs/done/evidence/NORTE.2.20-causa.md`.

## Cambios
1. `src/mcp/preview.ts`, `screenshot()` (bucle `for (const width of widths ?? [390, 1280])`): cargar los anchos a la vez, una página por
   ancho en el mismo navegador. `errors`, `blocked`, `navigated` y `connectionRefused` pasan a ser de cada página. Al terminar, la sesión se
   queda en la página del último ancho, como hoy. Orden del resultado, contenido y aislamiento de fallos por ancho: iguales.
2. `src/mcp/preview-scroll.ts`, `settleWheel`: quieto = `|Δy| ≤ 1` y rectángulo, opacidad y transform casi iguales entre lecturas, no
   idénticos. Se mantienen `reached`, `ready`, las 2 lecturas y el límite de 3 s.
3. Primero diagnosticar la corrida paralela de 15,9 s; sin causa, no se integra el punto 1.

## No tocar
Rueda real del ratón (una escena fija no responde a `scrollTo`), bloqueo de URLs, recarga por ancho, `fullPage`, `verify_web`.

## Verificación
Los números de abajo los puso un agente sin base externa (Carlos, 12-22). La meta es igualar a Claude Code solo.
- 10 llamadas en el sitio de `base-prueba6b.bundle` (`c1e8d3b`), selector `.step__num`: mediana ≤ 5 s, ninguna > 8 s, capturas con el
  elemento visible y sin recortar en los dos anchos.
- Tests: errores de un ancho no aparecen en el otro; un ancho que falla no tumba al otro; URL prohibida sigue bloqueada en ambos.
- `bun scripts/norte/compare.mjs --side A --only 1,4 --date <libre>`: pedido 1 ≤ 24 s y pedido 4 ≤ 41 s de mediana.
