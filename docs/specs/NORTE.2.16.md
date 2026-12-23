# NORTE.2.16 — Señalar algo y verlo cambiado en menos de 2 minutos

Criterio: contrato de herramientas nuevas del navegador del agente, con seguridad y límites de tiempo.

Medido el 12-21 en `prueba6b` (tarea `chat-b41519b8…`): tres retoques marcados tardaron 21 min. El código quedó escrito
a los 75 s; el resto fue delegar, esperar una imagen, comprobar con un navegador casero y dos rechazos de detalle.

## Causas verificadas
1. El ejecutor recibe `preview_*` (`src/mcp/adapters.ts:121`) pero no las puede usar: `preview_navigate` exige la URL de un
   servidor ya arrancado (`src/mcp/preview.ts`, `navigate`) y en el worktree nadie lo arranca.
2. No hay scroll, evaluación ni ancho móvil; `verify_web` recorre de 0,85 en 0,85 pantallas y no llega a un punto
   concreto de una escena con `pin`. El agente escribió su navegador y el sandbox le bloqueó el CDN (407).
3. `src/prompts/chat/dev-orchestrator.md` manda delegar todo cambio "across several files", aunque sea un retoque.

Referencia externa (12-21): Playwright MCP da `browser_evaluate`, `browser_mouse_wheel` y captura; Cursor Design Mode y
Lovable pasan lo señalado al mismo agente del chat. GSAP: con `scrub` hay que esperar a que se asiente antes de capturar.

## Cambio
1. **`preview_navigate` abre el sitio propio.** Sin `url`, o con una ruta (`/menu`): si hay URL guardada del usuario, la
   de siempre; si no, sirve el sitio de `root` con `serveStatic` (`src/verify/web.ts:120`) en un puerto propio y lo abre.
   Proyecto con build: usa la misma construcción que `verifyWeb` (extraerla, no copiarla), una vez por sesión, y otra si
   cambió algún archivo fuente. En el worktree de una tarea nunca se usa la URL guardada del usuario. El servidor se
   cierra con la sesión. Sin sitio web: error claro. Parámetro opcional `width` (320–1920; por defecto 1280, alto 800;
   ≤ 480 usa alto 844).
2. **`preview_scroll`** `{ selector?, progress: number[] }` (0–1, de 1 a 6 puntos). Rango: la página entera o, con
   `selector`, el recorrido del elemento; si está dentro de un `.pin-spacer` o es su padre, el recorrido de ese espaciador.
   Baja con rueda real (`page.mouse.wheel`), no con `scrollTo`; espera a que se asiente (posición y transformaciones
   iguales en varias lecturas, máximo 3 s: Lenis no llega en 2); avisa si no alcanzó el punto, y devuelve una captura por punto con su progreso real. Una llamada, una escena.
3. **`preview_evaluate`** `{ expression }`: solo en páginas locales, máximo 10 s, resultado JSON recortado a 8 000
   caracteres. Mismas reglas de URL permitida que el resto.
4. Toda operación del navegador tiene límite; ninguna puede dejar la herramienta colgada.
5. **Prompts.** `src/prompts/tools/*.md` para las nuevas; en el prompt web de la tarea y del chat: para un estado
   intermedio se usan estas herramientas, no un navegador propio; `verify_web` queda como comprobación final.
6. **`dev-orchestrator*.md`:** el orquestador hace él mismo los retoques de algo que ya existe, aunque toquen varios
   archivos; en especial los que traen `## Design feedback`. Delega una página o función nueva, o lo que pide una
   capacidad que no tiene (generar una imagen). Si un pedido mezcla ambos: primero edita lo que no depende de la imagen,
   y crea una tarea solo para ella. Tras editar, mira el resultado con Preview y responde.

Las herramientas nuevas se ofrecen donde hoy se ofrecen las `preview_*` (chat y tareas, todos los CLI).

## No tocar
Orden serial de tareas, revisor, permisos, sandbox del shell, `PLAN.md`, `NEXT.md`. Sin commits. No usar el puerto 4242.

## Verificación
Pruebas: sitio estático en worktree sin URL; la URL guardada del usuario no se usa en una tarea; ruta y ancho; escena con
`.pin-spacer` en 0, 0.5 y 1; página que nunca se asienta; evaluate con bucle infinito, en sitio público (rechazado) y
con salida larga; cierre del servidor. Rojo antes, verde después. `bunx tsc --noEmit`, Biome, `bun test ./src/mcp
./src/verify ./src/chat ./src/run/run-prompt-equivalence.test.ts`. Si el sandbox impide abrir Chromium, dilo: el cerebro
corre esa parte.

## Pista del cuelgue (12-23, visto en VER.4.2)
`recovered: 390px / stuck at close` reapareció al llamar `verifyWeb` muchas veces en un mismo proceso Bun (11 pasadas, en serie y de tres en tres): el
navegador ya no existe y el proceso espera sin CPU. No probado aún: que sea la misma causa en el servidor MCP, que también es un proceso largo.
Con un proceso por pasada (`scripts/verify-web.ts`) no apareció.
