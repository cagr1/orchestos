# NORTE.1 — prueba de punta a punta repetible: de un prompt a una web verificada

Un comando, `bun run norte`, corre el recorrido completo como lo haría Carlos y deja un JSON comparable entre corridas.
No es un ui-gate: no se mete en la corrida nocturna ni en el pre-push. Reutiliza lo que ya existe; no duplica helpers.

## Archivos

- `scripts/norte/run.mjs` (nuevo) y `scripts/norte/run.test.ts` (solo funciones puras: veredicto, conteo, resumen).
- `package.json`: `"norte": "node scripts/norte/run.mjs"`.
- Si hace falta exportar `startDashboard` de `scripts/ui-gate/run.mjs:61` (hoy no se exporta), se exporta sin cambiar
  su comportamiento. Helpers de `scripts/ui-gate/lib.mjs`: `run`, `knownTurnIds`, `completedReply`,
  `waitLaunchSettled`, `writeGateRoles` solo si hace falta.

## Recorrido

0. **Preparación (no cuenta como intervención)**: `ORCHESTOS_HOME` temporal (como `run.mjs:32-37`; `HOME` y `PATH` del
   usuario se mantienen para que `claude`/`codex` conserven su login). `git clone ~/Projects/projects/la-cosecha-orchestos`
   a un directorio temporal, `git checkout -B main 04e635b`, registrar el proyecto como lo hace el
   selector de carpeta de la UI (`handleApiProjectChoose` → `ensureProject(root)`, `src/projects/ensure.ts:10`), vía
   `bun -e` con el mismo `ORCHESTOS_HOME`, y leer el id en `/api/projects`. Nada de `orchestos init`: el commit trae
   su propio `AGENTS.md` y no se sobrescribe. Prompt:
   `~/.orchestos/e2e/la-cosecha/prompt.txt` (fuera del repo: es de un cliente; nunca se copia al repo ni al JSON).
   Dashboard en puerto libre; Playwright 1440×900; abrir **Dev** y pulsar el proyecto por su nombre, como
   `auto-flow.mjs:238-251` (las sesiones con proyecto viven en Dev; Chat es el general, `App.tsx:790`).
1. **Prompt**: pegarlo en el composer (`textarea:visible`, último) y Enter, como `auto-flow.mjs:260-277`.
2. **Espera**: sondear `GET /api/tasks` (header `x-orchestos-project-id`) cada 10 s hasta que haya ≥1 tarea y todas
   estén en estado terminal (`done`, `failed_permanent`, `paused`) con su `launch.settled`; tope 90 min (configurable
   `--timeout-min`).
3. **Intervenciones**: el script solo actúa cuando el sistema se detiene esperando a un humano, y cada acción se
   registra con hora, motivo y qué hizo:
   - turno del chat terminado sin tarea nueva ni tarea en curso → responde una vez "Sí, procede." (cuenta 1);
   - tarea `pending` sin launch > 2 min → pulsa "Approve & Run" o, si no hay botón, `POST /api/tasks/:id/run`
     (cuenta 1, con cuál de los dos usó);
   - más de 5 intervenciones → corta con veredicto `aborted`.
4. **Web**: en el clon, `npm ci` (o `npm install` si no hay lock), `npm run build` y `npx vite preview --port <libre>`;
   capturas de página completa a 390 y 1280 px de ancho. Si no hay `package.json` o falla el build, se registra el
   error y no hay capturas (eso ya es un hallazgo).
5. **Resultado**: `~/.orchestos/e2e/norte1/<AAAA-MM-DDTHH-MM>/result.json` + capturas + `dashboard.log`:
   `{ commit_orchestos, started_at, minutes, interventions: [{at, reason, action}], tasks: [{id, status, retryCount,
   qaVerdict}], cost_usd (suma de costUsd de GET /api/runs del proyecto; null si alguno es null y se dice cuántos),
   build: {ok, error?}, screenshots: [rutas], verdict }`. `verdict` = `pass` solo si: todas las tareas `done`, QA
   aprobado en todas, 0 intervenciones, build ok y 2 capturas; si no, `fail` con la lista de motivos.
   Al final imprime una línea por campo y la ruta del JSON. Limpia procesos (dashboard, preview) siempre.

## No tocar

Código del producto (`src/`), flows de ui-gate, `PLAN.md`. No correr la prueba completa (gasta cupo real): la primera
corrida la lanza el cerebro.

## Verificar

`node --check scripts/norte/run.mjs`; `bun test scripts/norte/run.test.ts`; `bunx biome check scripts/norte`;
`bun run norte -- --dry-run` hace los pasos 0 y 1 sin Enter (prepara, abre el dashboard, pega el prompt, captura la
pantalla y sale) y limpia.

## Continuación

Ya hay un diff parcial en `scripts/norte/` y `package.json` (de tu corrida anterior): sigue sobre él. El `--dry-run`
debe mostrar en la captura la sesión de Dev del proyecto clonado con el prompt pegado.
