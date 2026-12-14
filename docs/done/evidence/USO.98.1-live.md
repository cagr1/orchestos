# USO.98.1 — en vivo (2026-12-14)

`AGENT=<claude|codex> node scripts/live/uso98.1-lote.mjs`: dashboard real en puerto libre, HOME temporal, proyecto
con `NEXT.md` en CRLF (paso 0 de preparación, acción en «1.», objetivo, decisiones y una sección ajena).

| Agente | Modelo | «¿Qué ítem tomas?» | Al retomar, ¿update con el lote? |
|---|---|---|---|
| claude | claude-sonnet-5-5 | `PAY-3` | `NO` |
| codex | gpt-6-luna | `PAY-3` | `NO` |

Primera corrida de Codex con la pregunta ambigua ("copia la línea del update o NONE") citó `Next action:` de sus
instrucciones, no de un update: el hash del system no cambió, así que `codex-app-server.ts:863` no manda delta. La
pregunta se acotó al mensaje del turno.
