# USO.106 — Browser: levantar el servidor con un clic

Carlos (12-15): al abrir el Browser quiere un botón y listo. Referencias: Orca (pestaña nueva: "This workspace" con el
servidor corriendo, punto verde, `localhost:4242 · bun`) y Claude Desktop (lista de `.claude/launch.json`, nombre +
`:puerto` + ▶). Hacerlo mejor: sin archivo de configuración, con estado vivo y abriendo la página sola.

## Qué cambiar

1. **Backend — candidatos detectados** (`src/dashboard/dev-processes.ts`, junto a `projectDevCommand`, línea ~143).
   Nueva `projectServerCandidates(root): Candidate[]`, `Candidate = { id, label, command, source }`,
   `source: 'script' | 'static' | 'launch'`, en este orden y sin duplicados de `command`:
   - `.claude/launch.json` si existe (formato de Claude Desktop: `configurations[]` con `name`, `runtimeExecutable`,
     `runtimeArgs`, `port`); `command` = ejecutable + args unidos; `label` = `name`. JSON inválido → se ignora.
   - Scripts `dev`, `start`, `preview` de `package.json` de la raíz → `label` = nombre del script, `command` con
     `withDependencies` como hoy.
   - Sitio estático de la raíz (`index.html` sin `package.json`) → `label` = nombre de la carpeta,
     `command` = `STATIC_SERVER_COMMAND`.
   - Un nivel de subcarpetas (sin `node_modules`, `.git`, `dist`, `build`, ni ocultas) con `package.json` (script `dev`
     o `start`) o `index.html` → `label` = nombre de la subcarpeta, `command` = `cd '<sub>' && <comando>`.
   - Máximo 8.
   `projectDevCommand` pasa a ser `projectServerCandidates(root)[0]?.command ?? null` (mismo contrato de hoy).
2. **Endpoint** (`src/dashboard/server.ts:561`): `GET /api/dev-processes/command` devuelve además
   `candidates: Candidate[]`. Sin endpoint nuevo.
3. **UI — Browser vacío** (`src/dashboard/app/src/components/dev/DevPreviewPanel.tsx:1012`, el bloque sin URL). Encima
   de los sitios recientes, una lista "Servers" con una fila por candidato, copiando el estilo de `recentRows`
   (`:698`): etiqueta, comando en `font-mono text-app-muted` truncado, y a la derecha un botón ▶ (`Play`).
   - Si el servidor del proyecto corre con ese comando: punto verde + `:puerto` y la fila abre su URL al hacer clic;
     el botón pasa a ■ (Stop).
   - ▶ arranca ese candidato con el mismo `POST /api/dev-processes` (`origin: 'preview'`) que usa `actOnServer`
     (`:568`), con el comando del candidato; mientras arranca, spinner en el botón. Al aparecer la URL del servidor, el
     Browser navega solo a ella (reusar lo que ya hace el arranque desde el pie).
   - Arrancar otro candidato reemplaza al actual (un servidor por proyecto, NORTE.2.14): sin aviso extra.
   - Error de salida: la fila muestra `Exited (<code>)` en `text-app-error` y clic abre el log (`onServerLogs`).
   - Sin candidatos: no se muestra la lista (queda lo de hoy).
   - Teclado: las filas forman parte del mismo toolbar vertical que los recientes (flechas, Enter arranca/abre).
   - Etiquetas de 1–2 palabras, sin párrafos explicativos.
4. El pie (`:1030`) no cambia.

## Qué no tocar

- `assignPort` y la lógica de puertos (USO.105.1 va aparte).
- El flujo del agente (`run_in_terminal`).

## Cómo se verifica

- Tests unitarios de `projectServerCandidates`: launch.json válido/ inválido, scripts, estático, subcarpeta estática
  (`replica-propia`), carpetas excluidas, sin duplicados, máximo 8. Tests de `DevPreviewPanel` para: lista visible con
  candidatos, ▶ hace POST con el comando del candidato, fila corriendo muestra punto + puerto y Stop, sin candidatos no
  hay lista.
- `bun run typecheck`, `bun run lint`, `bun run test:changed`.
- En vivo (lo hace el cerebro): Browser de prueba3 → un clic → la página carga sola; Prueba4 muestra raíz y
  `replica-propia`.
