# VIS.1 — El Preview se abre solo

Rol: `criterio`. Escrito con `/effort medium` (2026-12-08). GO de Carlos el mismo día (rumbo "codo a codo",
`PLAN.md` § Rumbo; referencias en `docs/specs/VIS-referencias.md`, Claude desktop `launch.json` + `autoPort`).

## Por qué

Hoy Preview (`src/dashboard/app/src/components/dev/DevPreviewPanel.tsx`) es un iframe al que el usuario le pega la
URL; sin URL dice "Run your dev server in the terminal and enter its URL above" (`:113`). Ya existe todo lo de
abajo: procesos de Dev con detección de URL en la salida (`src/dashboard/dev-processes.ts:48-80`, sin duplicar el
mismo comando `:52-53`, tope 3 por proyecto), su API `GET/POST /api/dev-processes` (`src/dashboard/server.ts:537-569`),
la lista con Stop/Logs en la barra de estado (`DevServersEntry.tsx`) y el sondeo de procesos en `App.tsx:734-765`.
Falta unirlo: que Preview sepa qué comando correr, lo arranque y use su URL.

## Diseño

### 1. Comando del proyecto — `src/dashboard/dev-processes.ts`

- `projectDevCommand(root): string | null`, pura salvo lectura de disco:
  - `package.json` con `scripts.dev` no vacío → `<pm> run dev`; si no, `scripts.start` → `<pm> run start`; si no,
    `null`.
  - `pm`: extraer la elección de `projectScriptChecksFor` (`src/run/checks.ts:68-75`) a una función exportada
    `packageManagerFor(root)` en `checks.ts` y usarla en ambos lados (no copiarla).
  - Si no existe `node_modules` en `root`: `<pm> install && <comando>`.
- Ruta nueva `GET /api/dev-processes/command` (mismo bloque de `server.ts:537`, mismo `requestScope`) →
  `{ command: string | null }`.

### 2. Origen del proceso

- `POST /api/dev-processes` acepta `origin?: 'preview'` (el `z.object(...).strict()` de `server.ts:547` lo suma);
  `Managed` y `devProcessInfo` lo guardan y devuelven. `startDevProcess` lo recibe; `parseTerminalCommand` no cambia
  (el MCP `run_in_terminal` no lo manda).
- `App.tsx:752-763`: un proceso nuevo con `origin === 'preview'` agrega su pestaña pero **no** cambia `activeId`
  (si no, arrancar desde Preview le quita el foco a Preview).

### 3. Preview — `DevPreviewPanel.tsx`

Al activarse (`active` true) y sin URL elegida a mano en esta pestaña:
1. `GET /api/dev-processes`: si hay un proceso vivo (`code === null`) con `url` → usar esa URL (y guardarla con
   `savePreviewUrl`, para que `preview_*` del agente abra la misma).
2. Si no hay, `GET /api/dev-processes/command`: con comando → `POST /api/dev-processes { command, origin: 'preview' }`
   y sondear `GET /api/dev-processes` cada 1 s hasta que ese comando tenga `url` (tope 90 s, por la instalación).
   Sin comando → el texto vacío de hoy, sin cambios.
3. Estado en una línea bajo el input, mismo estilo que el aviso actual (`text-app-muted`, `:73`):
   - arrancando: `Starting <comando>…`
   - el proceso salió (`code !== null`) antes de dar URL: `Dev server exited (<code>)` en `text-app-error`.
   - 90 s sin URL: `No URL from <comando>`.
   Con la URL, la línea desaparece.
- Una URL guardada que no responde no se reemplaza sola: si `localStorage`/`getPreviewUrl` traen URL y no hay
  proceso vivo con esa URL, se intenta igual el paso 2 y, si da URL, la nueva gana. Una URL escrita a mano (Enter en
  el input) gana siempre en esa pestaña.
- El input y los botones Reload/Open quedan igual. No agregar Stop aquí: ya está en la barra (`DevServersEntry`).
- Ningún texto explicativo nuevo; etiquetas de 1–2 palabras.

## Qué no tocar

- `run_in_terminal`, `preview_*` del agente, `DevServersEntry`, el proxy y la selección (VIS.2), sitios estáticos sin
  `package.json` (VIS.2 los sirve por el proxy).
- Umbrales de cobertura; `styles.css` (solo clases existentes).

## Tests (rojos antes del cambio)

- `projectDevCommand`: `dev` gana a `start`; solo `start`; sin scripts → `null`; sin `package.json` → `null`;
  `bun.lock` → `bun run dev`; sin `node_modules` → `<pm> install && …`.
- Ruta `GET /api/dev-processes/command` con y sin proyecto.
- `POST` con `origin: 'preview'` lo devuelve en el `GET`; con un campo desconocido sigue 400.
- `DevPreviewPanel` (patrón de tests de componentes del app): proceso vivo con URL → iframe con esa URL sin POST;
  sin proceso y con comando → POST con `origin` y luego iframe; proceso que sale → `Dev server exited (1)`; sin
  comando → texto vacío actual.

## Verificación

1. `bunx tsc --noEmit`, `bun run lint`, `bun run test:coverage` en verde.
2. En vivo (lo corre el cerebro): HOME temporal, proyecto Vite mínimo sin `node_modules`; abrir Dev → Preview: sin
   escribir nada, arranca `install && run dev`, Preview sigue activo y muestra la página; la pestaña del proceso
   existe; recargar el dashboard reusa el proceso vivo (sin segundo POST). Captura en
   `docs/done/evidence/VIS.1/`.
