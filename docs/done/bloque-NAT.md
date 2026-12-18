# Bloque NAT — Harness nativo (cerrados)

- [x] **NAT.1 — Hilo de tarea de Codex no efímero** (2026-12-18). Con `ephemeral: true`
  (`src/run/executors/codex-app-server.ts`, `taskTurn`) Codex no le decía al modelo dónde guardó la imagen generada:
  en Prueba6 ninguna llegó al worktree; en modo Manual la reescribía en 48 trozos base64. Con el hilo normal hace
  `cp` directo, como el nativo. Gate: test `VER.1.2 taskTurn` (rojo→verde) + reproducción en vivo con el lanzador
  real. Evidencia: `docs/done/evidence/NAT.1-imagen-live.json`.
