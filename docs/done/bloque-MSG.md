# Cerrados de MSG

Movidos desde `PLAN.md` el 2026-12-04 (norte nuevo).

- [x] **MSG.1 — Una sesión propone un mensaje a otra del mismo proyecto.** (GO de Carlos 2026-11-13; venía como tarea
  del chat, sacada de `tasks.yaml`) Hecho: herramienta `message_session` (MCP y API), lista de sesiones del proyecto en
  el contexto, tabla `session_messages` (migración 43), tarjeta Approve/Discard en el origen, "Message from «…»" en el
  destino sin lanzar turno; al siguiente turno del destino entra antepuesto en `<untrusted-data>` y se marca
  consumido. Fuera de `chat_messages` para no romper la reanudación de Claude. qa (gpt-6.1-sol): escape de
  `<untrusted-data>` (arreglado en `untrustedContent` para todos sus usos) y origen archivado; corregidos por el cerebro.
  Gate en vivo: navegador (Claude y Codex reales en Dev) y Playwright (`session-message`) — `docs/done/evidence/MSG.1-live.json`.
  Texto visible: "Message to «…»", "Message from «…»", "Approve", "Discard", "Sent", "Discarded", "Show more" (la tarjeta pide una decisión explícita y nombra la sesión; un ícono no lo dice)
  Ejecutado por: gpt-6.1-sol · Spec: docs/specs/MSG.1.md
