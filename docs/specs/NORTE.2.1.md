# NORTE.2.1 — Ensayo automático de NORTE.2 (sin Carlos)

Objetivo: correr el recorrido de NORTE.2 con un agente real antes de hacerlo con Carlos, medir tiempos y dejar cada
fallo con evidencia. **No se arregla nada del producto en este ítem**: el script mide y reporta.

## Qué crear

Un solo archivo nuevo: `scripts/live/norte2-ensayo.mjs`. Uso: `node scripts/live/norte2-ensayo.mjs <out> [--smoke]`.
Base a copiar (patrón probado): `/tmp/vis3-live/run.mjs` (HOME temporal, puerto libre, token, dashboard en subproceso
`detached`, Playwright vía `createRequire(<repo>/package.json)`, `result.json` en `finally`, matar el grupo al final).

No tocar ningún otro archivo (ni `src/`, ni `package.json`, ni tests).

## Diferencias obligatorias con run.mjs

1. **Proyecto vacío de verdad**: carpeta nueva `<tmp>/cafe-alto` sin archivos y **sin `git init`**. Registrarla como
   la registra el producto (`ensureProject`, igual que run.mjs) y no escribir más archivos a mano salvo
   `orchestos.config.yaml`.
2. **Sin modelos de Claude** (suben el cupo de Claude): `orchestos.config.yaml` con los 4 roles en
   `agent: codex`; `orchestrator` y `executor` `model: gpt-6-luna`, `reviewer` y `auxiliary` `model: gpt-6.1-sol`;
   `effort: medium` en todos. La sesión de Dev se crea con `agent: 'codex'`.
3. **Enviar siempre con Enter** en el composer (`press('Enter')`), nunca con el botón: mide USO.82. Si tras Enter no
   sale `POST /api/chat` en 5 s, anotar `enterFailed: true` en la fase y enviar con el botón para seguir.

## Fases (cada una anota `ms`, `ok`, `error` y capturas en `<out>/`)

- **A — Primera versión** (meta < 15 min, se corta a los 20). Mensaje: `Crea desde cero una landing para "Café Alto",
  cafetería de especialidad: hero con título, menú con 6 cafés y precios, y contacto. Vite + React. Déjala corriendo
  para verla en el Browser.` Abrir el panel Browser (como run.mjs) y esperar que el iframe `Preview` muestre el texto
  `Café Alto`. Anotar además: si apareció una tarjeta de tarea en vez de ediciones (`proposedTaskInsteadOfEdit`), qué
  URL cargó el Browser y si en el árbol del proyecto existe `.git` al terminar.
- **B — Vuelta señalar → cambio** (meta < 2 min, se corta a los 6). Requiere A ok. `Select element` → clic en el primer
  `h1` del iframe → `Feedback 1`: `Cambia este título exactamente a: Café Alto, tostado en casa` → `Add to chat` →
  Enter. Esperar ese texto en el iframe. Medir desde el Enter.
- **C — Primera tarea en proyecto nuevo** (USO.59 y USO.60; se corta a los 25 min). Mensaje en la misma sesión:
  `Crea una tarea para agregar una sección de testimonios con 3 testimonios.` Esperar la tarjeta de tarea; lanzarla con
  el control que ofrece la tarjeta (buscar su etiqueta en `src/dashboard/app/src/components/`; si pide "Initialize
  git", anotarlo como fallo de USO.59 y pulsarlo para seguir). Sondear `GET /api/tasks` (con el header de proyecto)
  hasta estado terminal; anotar estado, intentos y veredicto del QA.

Si una fase falla, anotar y pasar a la siguiente que no dependa de ella (C no depende de B). `result.json` final:
`{ phases: { A, B, C }, totalMs }`. Guardar también `dashboard.log`.

`--smoke`: solo arranque + proyecto + sesión + composer visible + Browser abierto, sin enviar mensajes (cero cupo).

## Verificación del ejecutor

- `node scripts/live/norte2-ensayo.mjs /tmp/norte2-smoke --smoke` termina con exit 0 y `result.json` sin `error`.
- `bunx biome check scripts/live/norte2-ensayo.mjs` limpio.
- No correr el modo completo (dura > 10 min y gasta cupo): lo corre el cerebro.
