# Cerrados de ACT

Movidos desde `PLAN.md` el 2026-12-04 (norte nuevo).

- [x] **ACT.1 — Vista de actividad del turno, como Claude Code, en Chat y Dev.** Gate en vivo: navegador contra el dashboard real con turnos reales de Codex y Claude, `docs/done/evidence/ACT.1-live.json`. (GO de Carlos 2026-11-13)
  `components/thread/activity.ts` (+ test) agrupa herramientas consecutivas ("Ran 3 commands, edited 2 files · +9 −2"),
  intercala el texto intermedio y separa la respuesta (`answerText`); `TurnActivity.tsx` lo pinta, en vivo con el paso
  en curso, "Thinking…"/"Writing…" y tiempo. Reemplaza `ThreadThinking`/`ThreadTools` del Chat y las filas planas de
  Dev (−370 líneas). Fuera: miniaturas de imágenes.
  Texto visible: "Failed" (tooltip y aria-label del ícono de fallo: el ícono solo no se anuncia al lector de pantalla)
  Ejecutado por: gpt-6.1-sol (criterio) + claude-opus-5-5 (ajustes tras gate y qa) · revisión qa: 4 P2 corregidos
