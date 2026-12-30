# PUL.13 — Context enseña lo que el agente lee

Criterio: decidir qué contexto recibe cada agente sin duplicar lo que su CLI ya lee por sí solo.

GO de Carlos (2026-12-30). Interfaz: `docs/reference/ui-criterios.md`, en inglés. No commitear; no tocar `PLAN.md` ni `NEXT.md`.

Referencias (12-30): code.claude.com/docs/en/memory: Claude lee `CLAUDE.md` y, si no hay ninguno en la carpeta o por encima, `AGENTS.md` (desde la 2.1.277). Codex lee `AGENTS.md`. Confirmado el 12-30 en
developers.openai.com/codex/guides/agents-md: por carpeta, desde la raíz del repo hasta la actual, un solo archivo: `AGENTS.override.md`, si no `AGENTS.md`, si no los de `project_doc_fallback_filenames`; salta los vacíos;
tope 32 KiB en total; más el global `~/.codex/AGENTS.md`. OpenCode (opencode.ai/docs/rules): en cada carpeta `AGENTS.md` y, solo si falta, `CLAUDE.md`; global `~/.config/opencode/AGENTS.md` y, si falta, `~/.claude/CLAUDE.md`. **Contraprueba:** un proyecto con `CONTEXT.md` viejo y `AGENTS.md` nuevo: la tarea sigue recibiendo el resumen del proyecto y las reglas nuevas.

## Hallazgo que corrige el informe
Lo que las tareas reciben como "AGENTS.md" no es el archivo: es un resumen del stack generado y guardado en la DB (`src/context/load.ts`, `projects.agents_md`). `CONTEXT.md`, si existe, sustituye a ese resumen
(`src/run/middlewares/context-inject.ts:9`). Los archivos reales los lee cada CLI por su cuenta; el ejecutor por API no lee ninguno.

## Qué cambia
1. `CONTEXT.md` deja de sustituir nada: se quita `context-inject` y lo que quede sin uso. `context_source` guarda la verdad ("project summary"), sin migrar lo viejo.
2. El ejecutor por API recibe el `AGENTS.md` real del proyecto (o `CLAUDE.md` si no hay), con tope de tamaño y aviso si se recorta. A los CLI no se les repite.
3. Fuera `POST /api/project/context/regenerate` (`src/dashboard/handlers/project.ts:56`): ejecuta `src/cli.ts` del proyecto, que solo existe en este repo; nadie lo llama. `orchestos context compress` y su mención en README, fuera también si nada más los usa.
4. **Pestaña Context → "Instructions"**: una fila por archivo que un agente lee (`AGENTS.md`, `CLAUDE.md`, y el `CLAUDE.md` global como solo lectura), con quién lo lee ("Claude", "Codex", "API"). Abrir una fila muestra el contenido y "Edit" lo edita ahí
   mismo con el `PUT /api/explorer/file` que ya existe, con su control de cambios ajenos. Si no existe, "Create". `CONTEXT.md` sale solo si existe, como documento que ningún agente recibe solo.
   La etiqueta de quién lo lee sale de una función con prueba, no de texto fijo. Enlaces, búsqueda de Settings y flujos (`project-tabs`) al día.

## Aprendido en PUL.12
- Una corrida de pruebas a la vez, solo los archivos tocados; nunca `bun test` sin rutas. Dos `ui:gate` a la vez se pisan el build.
- Captura de cada estado en oscuro y claro (`localStorage['orchestos-theme']`: `orchestos` / `light`), y míralas: fila abierta, editando, archivo que falta, `CONTEXT.md` presente, error al guardar.
- Al final, informe: qué cambió, gates con su salida, supuestos y lo no verificado. Demuestra cada prueba nueva en rojo sin su cambio.

## Pruebas
Rojas contra el código actual: `CONTEXT.md` no sustituye; API recibe `AGENTS.md`; un CLI no lo recibe dos veces; quién lee qué, con y sin `CLAUDE.md`; guardar con el archivo cambiado por fuera no pisa.
`bun run typecheck`, `bun run lint`, pruebas de lo tocado, `node scripts/ui-gate/run.mjs project-tabs`.

## Avance (12-30, parado por Carlos a mitad de la ejecución)

El código está en la rama local `worktree-pul-12` (`.claude/worktrees/pul-12`), en un commit `wip: PUL.13`, sin revisar y sin subir. **No empezar de cero ni relanzar el spec entero: seguir desde ahí.**

Hecho por Sonnet:
- Fuera `context-inject`, `src/context/compress.ts`, `orchestos context compress` y `POST /api/project/context/regenerate`. `context_source` guarda "project summary". `estimateTokens` pasa a `src/context/tokens.ts`.
- `src/context/instructions.ts`: quién lee cada archivo (`instructionReaders`), lista para la pantalla y bloque para la API (tope 32 KiB); entra en `single-shot.ts` y `agentic.ts`, no en los CLI.
- `GET /api/project/context` devuelve los archivos; `POST` crea `AGENTS.md` o `CLAUDE.md` y nunca pisa uno que ya existe.
- Pantalla `InstructionsView.tsx` en lugar de `ContextView.tsx`; paleta, Settings y los flujos `project-tabs` y `keybindings`, cambiados.

Comprobado al parar: `typecheck` verde; `lint` en rojo; 26 pruebas de lo tocado, verdes.

Falta:
1. Pruebas nuevas en rojo sin su cambio, y las vecinas de `src/run` y `chat`.
2. `node scripts/ui-gate/run.mjs project-tabs` y `keybindings`: no se han corrido.
3. Capturas en oscuro y claro: fila abierta, editando, archivo que falta, `CONTEXT.md` presente, error al guardar.
4. Leer el diff, `delegate qa`, y una tarea real por API que reciba `AGENTS.md`.
5. Cierre: recibo con `gate:evidence -- --label pul.13 --out docs/done/evidence/PUL.13-live.json`, `docs/done/bloque-PUL.md`, `PLAN.md`, `NEXT.md` y borrar este spec.
