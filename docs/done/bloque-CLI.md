# Bloque CLI — actualizaciones de los CLIs

## CLI.2 — Actualizaciones de CLI en la barra inferior (2026-11-22)

- Base: CLI.1 (`dde94d7d`) — Codex/Claude, versión de npm, botón Update solo en Settings › Providers, `<cli> update`.
- Nuevo: entrada "N CLI updates" en la barra inferior con popover (actual → última, Update, Update all); OpenCode con
  la última de GitHub releases; método de instalación detectado por la ruta real (npm, bun, brew, curl, standalone,
  native; desconocido → se niega); negativa si una tarea o turno de chat usa el CLI; `GET /api/cli-updates` en fondo.
- Gates: `bun run typecheck` 0, `bun run lint` 0, 98 tests de los archivos tocados en verde; qa gpt-6.1-sol (r1: 1
  alta + 2 medias corregidas; r2: sin defectos).
- En vivo: OpenCode 2.3.0 → 2.3.2 por el botón Update del popover; `opencode --version` → v2.3.2 —
  `docs/done/evidence/CLI.2-live.json`.
- Sin probar: Windows (los shims `.cmd` de npm quedan como método desconocido y se niegan), brew y bun en vivo.

## Movidos desde `PLAN.md` el 2026-12-04 (norte nuevo)

- [x] **CLI.1 — Aviso de actualización de Codex/Claude y modelo de rol que ya no existe.** (Carlos, 2026-11-21, GO)
  Origen: `delegate criterio` falló con `model_not_found` para gpt-6.1-sol porque corría Codex 0.155.1; con 0.171.0
  funciona. (1) `cli-updates.ts`: última versión en npm (`@openai/codex`, `@anthropic-ai/claude-code`), validada con
  `src/boundary`, caché 24 h (1 h si falla); `ProviderSnapshot.latestVersion/updateAvailable`. (2)
  `POST /api/providers/:id/update` corre `codex update` / `claude update` con el binario que usa OrchestOS e invalida
  salud, providers y catálogo; en Providers, "0.171.0 → 0.172.0" + botón "Update" y punto en la navegación. (3)
  Model routing marca el rol cuyo modelo no está en el catálogo del CLI y ofrece "Use <más nuevo de la familia>"
  (conserva el esfuerzo); el aviso `invalid-model` suma la pista de actualizar o cambiar el modelo. (4) Fuera del
  repo: `method/bin/delegate` sale con 4 y mensaje claro ante `model_not_found` (MemoriesMD 56212e9).
  Gate en vivo: navegador del panel contra el dashboard real (versión publicada simulada para ver el botón) — `docs/done/evidence/CLI.1-live.json`
  Texto visible: "Update", "Update failed", "No está en el catálogo de", "Use" (acción y estado de actualización y de modelo ausente: un ícono no dice qué versión ni qué modelo)
  Ejecutado por: gpt-6.1-sol (criterio) + gpt-6-luna (ajuste boundary) + claude-opus-5-5 (idioma y esfuerzo) · Spec: docs/specs/CLI.1.md
- [x] **CLI.2 — Actualizaciones de CLI en la barra inferior, con OpenCode y método de instalación detectado.** (Carlos, 2026-11-22, GO)
  Como Orca: entrada "N CLI updates" en `ShellStatusBar` → popover con "actual → última", "Update" por CLI y
  "Update all". Sobre CLI.1 (solo Codex/Claude, solo en Settings › Providers, `<cli> update` sin mirar cómo se
  instaló). Suma: OpenCode (curl → última de GitHub releases; npm `latest` es la línea 1.x), detección del método por
  la ruta real del binario (`cli-install-method.ts`; desconocido → 409 sin ejecutar nada), negativa si una tarea o
  turno de chat usa ese CLI (falla cerrado), `GET /api/cli-updates` que nunca espera red (caché, refresco en fondo).
  Rondas: qa r1 (guarda de tareas abierta si `ps` no lee el comando; respuestas viejas del polling) y r2 (en vivo: la
  entrada seguía tras actualizar → el POST espera la instantánea nueva). Sin probar en Windows: los shims `.cmd` de npm
  caen en "método desconocido" (se niega, no rompe). Límite: la guarda de chat ve solo los turnos del mismo proceso
  de dashboard.
  Texto visible: "CLI update", "CLI updates", "Update all", "Updated to", "Update failed" (aviso y resultado de una acción con versión: un ícono no dice cuántos CLIs ni a qué versión quedó)
  Gate en vivo: navegador (Playwright) contra el dashboard real con el home real — Update de OpenCode 2.3.0 → 2.3.2 — `docs/done/evidence/CLI.2-live.json`
  Ejecutado por: gpt-6.1-sol (criterio) + gpt-6-luna (mecanico, r1 y r2) + claude-opus-5-5 (test de ShellStatusBar); qa gpt-6.1-sol sin defectos en r2 · Spec: docs/specs/CLI.2.md
- [x] **CLI.3 — Codex no baja el catálogo de plugins en el home aislado de cada proyecto.** (`IDEAS.md` `#75`, GO de
  Carlos 2026-11-29) `.orchestos/agent-home/codex` pesa 38–137 MB por proyecto (`cache/remote_plugin_catalog` 80 MB,
  `plugins/cache` 36 MB); OrchestOS no lo usa. Medido 2026-11-29 con codex-cli 0.172.0 en homes limpios: con
  `-c features.plugins=false -c features.remote_plugin=false` no se crea `plugins/` ni el catálogo y el turno baja de
  2.201 a 2.010 tokens; `apps` (conectores de la cuenta, 3,9 MB) queda encendido. En vez del botón de la idea: los dos
  flags en cada arranque de Codex y borrado único de esas dos cachés al aprovisionar. Spec: `docs/specs/CLI.3.md`.
  Hecho: `CODEX_LEAN_ARGS` en `codex.ts` (exec de tarea, display y chat), `codex-app-server.ts`, `providers/codex.ts` y
  el sondeo de cuota de `scripts/context-adapters.ts`; `provisionCliConfigHome` borra solo `cache/remote_plugin_catalog`
  y `plugins/cache` del home codex. En vivo con Codex real: caché vieja borrada, tras un turno no hay `plugins/` ni
  catálogo. Revisión qa (Codex): P2 sondeo de cuota sin flags y P3 test que aceptaba una caché sobrante → corregidos.
  `test:coverage` 3290/0 (ejecutor, fuera del sandbox).
  Gate en vivo: Codex real en proyecto temporal con el código de aprovisionamiento y args reales
  — `docs/done/evidence/CLI.3-live.json`
  Ejecutado por: gpt-6-luna (mecanico) + claude-opus-5-5 (fixes qa) · Spec: docs/specs/CLI.3.md
