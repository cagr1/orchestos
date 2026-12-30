# Cerrados de PUL

- [x] **PUL.1 — Las vistas dicen la verdad.** (Carlos, 2026-12-30, GO del bloque PUL como excepción al alcance: "dejemos de verdad pulido") Health cuenta las tareas
  fallidas; Runs muestra la duración real y no "1m"; el título de una tarea no se corta a 80 caracteres; los textos de Runs salen en un solo idioma.
  Gate en vivo: navegador real (Playwright) sobre copia de la DB: Health '1 paused or failed', Runs 15 s y 1 m 09 s,
  títulos completos; ui:gate settings-shell 35/35 y tasks 43/43. custom-cli falla igual en 2253fe9e, se corrige en PUL.3
  — `docs/done/evidence/PUL.1-live.json`
  Sin delegación: fix chico del cerebro, sin revisor de otro proveedor

- [x] **PUL.2 — Base visual: superficies, botones y controles propios.** Tarjeta distinguible del fondo en los 4 temas, un solo azul, un botón primario, y un `Select` propio
  en lugar de los nativos, en Chat, Dev y Settings. Spec: `docs/specs/PUL.2.md`. Carlos elige sobre capturas de antes y después.
  Gate en vivo: navegador real (Playwright) en los 4 temas; menú pegado a su botón a 80, 100, 125 y 150 %; 13 flujos
  ui:gate en verde. usage-bar, dev-tab-close-running y keybindings ya fallaban o fallan por la misma limpieza que en
  ad6fda67: PUL.3 — `docs/done/evidence/PUL.2-live.json`
  Ejecutado por: claude-sonnet-5-6 · Spec: docs/specs/PUL.2.md

- [x] **PUL.3 — Settings, pestaña por pestaña.** Las 15 de la app, con el inventario de `docs/specs/PUL.3.md`. Requiere PUL.2.
  Gate en vivo: navegador real (Playwright): 15 pestañas en oscuro y claro, título en la misma x (328) en 6 medidas; 14
  flujos ui:gate en verde, entre ellos custom-cli, keybindings y dev-tab-close-running que estaban rotos;
  chat-permissions, model-routing y usage-bar fallan igual en master: PUL.8 — `docs/done/evidence/PUL.3-live.json`
  Ejecutado por: claude-sonnet-5-6 y gpt-6-luna · Spec: docs/specs/PUL.3.md
