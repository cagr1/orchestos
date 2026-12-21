# NORTE.2.18 — Inspección profunda: cinco pedidos reales, OrchestOS frente a Claude Code solo

Criterio: define una medición justa y qué se borra o corrige según el resultado.

GO de Carlos 2026-12-21: "arreglemos esto que es importante". Motivo: medir pedidos reales destapó en un día navegador
inservible, esperas de 60 s y cuelgues de 5 min, con todas las pruebas en verde.

## Los cinco pedidos (texto fijo, escrito como lo haría un usuario; sin pistas)
Base: clon limpio de `~/.orchestos/e2e/compare/base-prueba6b.bundle` en `c1e8d3b`, uno por corrida.
1. **Retoque**: "el numero grande de cada paso casi no se ve porque solo tiene borde, ponlo relleno con el mismo dorado de la
   linea y un poco mas grande".
2. **Página nueva, con captura**: "crea una pagina nueva historia.html que cuente la historia del local en tres parrafos cortos
   con el mismo estilo de esta captura, y que se llegue desde el pie de pagina. que el titulo diga exactamente DE LA
   VENTANA AL PLATO".
3. **Error**: se siembra un fallo real en el clon (el menú deja de responder en 390 px) y se pide: "en el celular el menu no
   hace nada cuando lo toco, arreglalo".
4. **Imagen**: "la foto del local se ve muy oscura, hazme una version mas clara y usala en la pagina".
5. **Pregunta**: "que pasa si alguien entra con el internet muy lento, se ve algo o queda en blanco?" (no debe editar nada).

## Dos lados, mismo modelo y esfuerzo
- **A, OrchestOS**: dashboard con home temporal y puerto propio, configuración de roles de Carlos, conversación nueva.
- **B, Claude Code solo**: `claude -p` con el modelo del orquestador, en su clon, con los permisos equivalentes.
Dos corridas por pedido y lado; una tercera si difieren más del 50 % en tiempo. En serie, nunca A y B a la vez.

## Instrumento: `scripts/norte/compare.mjs`
Reutiliza `scripts/norte/run.mjs` y `scripts/ui-gate/lib.mjs` (home temporal, roles, cuota). `--only 1,3 --side A|B --runs N`.
Por corrida guarda en `~/.orchestos/e2e/compare/<fecha>/<pedido>-<lado>-<n>/`:
- `result.json`: primer cambio, fin, tokens (entrada, caché leída, caché escrita, salida) y costo por agente, turnos,
  intervenciones, diff y archivos tocados; un dato que no se pueda leer es `null`, nunca 0;
- `steps.json`: cada paso con inicio, duración, agente, herramienta, tamaño de entrada y de salida, error;
- capturas a 390 y 1280 y el diff. Huecos de más de 20 s sin actividad se marcan solos.
Se detiene si la cuota de 5 h baja del 30 % y sigue después desde donde quedó. Limpia sus procesos y clones; nada en 4242.

## Lectura (la hace el cerebro, no el script)
Calidad a ciegas: `qa` puntúa las capturas y el diff sin saber el lado. Una ficha por paso de A: qué recibió, cuánto tardó,
cuánto gastó, qué aportó que B no tenga. Cada paso termina en: se queda (con evidencia), se corrige o se borra.
Informe: `docs/done/evidence/NORTE.2.18-inspeccion.md`. Cada fallo → su causa, su arreglo y una prueba que lo detecte.

## Umbrales
A es aceptable si: calidad ≥ B; tiempo ≤ 1,5 × B en 1, 3 y 5; sin huecos ni intervenciones. En 2 y 4 puede costar más solo
si el revisor encontró algo que B entregó mal.

## Verificación del instrumento
Pruebas con agentes simulados: tiempos, dato ausente = `null`, hueco marcado, reanudación, corte por cuota, limpieza. Una
corrida real del pedido 5 en cada lado la hace el cerebro. `bunx tsc --noEmit`, `bun run lint`, `bun test ./scripts/norte`.
Sin commits. No tocar `PLAN.md`, `NEXT.md` ni `src/`.
