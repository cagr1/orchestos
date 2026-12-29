# CUPO.1.9.4 — Cuántos criterios objetivos llegan al juez en Tasks (2026-12-28)
Fuente: `runs.qa_criteria_json`, mismas tareas que `donde-fallan-2026-12-28.md`. Lo objetivo/opinable lo clasificó el agente leyendo cada texto.

| | Criterios | Al juez | De ellos: objetivos | mixtos | de opinión |
|---|---|---|---|---|---|
| Antes de los criterios tipados (12-16) | 29 | 29 | 20 | 8 | 1 |
| Después | 69 | 22 | 2 | 11 | 9 |

De las 30 objeciones del juez después del 12-16: 8 en criterios objetivos (todas el recorte del barista), 10 en mixtos y 12 en opinión.

## Probado: qué texto de `create_task` lo mejora
Pedidos reales guardados, Opus 5.6 en `medium`, sin herramientas; se cuentan los criterios `visual` y `judgment`.

| Texto | Resultado |
|---|---|
| Actual | 44 de 79 al juez (4 pedidos). El recorte del barista ya sale como comando que compara píxeles |
| «Un hecho por criterio, lo medible aparte» | **Refutado:** 63 de 116 al juez, y hasta 18 comandos de regex por tarea, frágiles y que bloquean |
| «La consola y el desborde ya los comprueba el código» (3 pedidos web, 2 veces) | Esos criterios: de 3/3 pedidos a 0/6. Al juez: de 7, 16 y 16 a 7/7, 9/11 y 13/15 |

Se aplicó el último (`src/mcp/server.ts`). Consola y desborde a 390 y 1280 px ya bloquean en `src/verify/web.ts`, con prueba en `web.test.ts`.

- Fuente: https://www.anthropic.com/engineering/demystifying-evals-for-ai-agents, "deterministic graders where possible, LLM graders where necessary".
- Límites: 1 muestra por pedido del texto actual y 2 del nuevo. Siguen llegando al juez «solo cambiaron estos archivos», `prefers-reduced-motion` y lo que
  pide un clic: hoy no hay un criterio de código para eso. No se añade sin ver que el juez falle ahí (CUPO.1.9.1).
