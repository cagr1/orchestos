# Bloque NAT — Harness nativo (cerrados)

- [x] **NAT.1 — Hilo de tarea de Codex no efímero** (2026-12-18). Con `ephemeral: true`
  (`src/run/executors/codex-app-server.ts`, `taskTurn`) Codex no le decía al modelo dónde guardó la imagen generada:
  en Prueba6 ninguna llegó al worktree; en modo Manual la reescribía en 48 trozos base64. Con el hilo normal hace
  `cp` directo, como el nativo. Gate: test `VER.1.2 taskTurn` (rojo→verde) + reproducción en vivo con el lanzador
  real. Evidencia: `docs/done/evidence/NAT.1-imagen-live.json`.
- [x] **Reparto por capacidad** (2026-12-18, lote 1.2 de NEXT). Prueba6 mandó dos veces a Claude una tarea que pedía
  imágenes. `create_task` declara `needs: [image_generation]`; cada CLI declara sus capacidades
  (`task-engines.ts`, hoy solo Codex); al crear, si el elegido no puede, la tarea va a un CLI instalado que sí, con el
  modelo de un rol de ese CLI o el primero de su catálogo; si ninguno, 400 y el chat lo dice. El harness rechaza antes
  de lanzar un motor sin la capacidad. Gate: tests de registro, creación, MCP y harness (rojo→verde) + en vivo con
  Executor Claude: la tarea corrió en Codex, que usó `image_gen` y dejó `logo.png` con commit. Evidencia:
  `docs/done/evidence/NAT-reparto-capacidad-live.json`. Ejecutado por: Codex (criterio) + Claude Opus 5.5.
