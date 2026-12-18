# NEXT — Codo a codo: señalar en el navegador e iterar

Este archivo fija el lote y su orden; `PLAN.md` es el catálogo; reglas en `AGENTS.md`; lo cerrado en `docs/done/`
y git. Lo lee el arranque (`bun run next`). ≤ 60 líneas y sin trampas: una que se repite se vuelve check o va a
`docs/reference/gotchas.md` (PROC.1). Antes de editar: `bun run agent:preflight -- --item <ID> --agent <nombre>`.

## Rumbo
**Regla de alcance (Carlos, 12-16): nada nuevo hasta cerrar `PLAN.md`.** Solo entra lo que nace de un ítem en
curso: se corrige dentro de él, se cierra y se poda. Una regresión de algo que ya funcionaba se corrige igual (no es
alcance nuevo). Ideas, UI, seguridad o herramientas nuevas → `IDEAS.md` sin ID; el cerebro lo recuerda si se propone.
**Objetivo (12-15): igualar a Claude Code** — una copia exacta de una web de Awwwards salió en OrchestOS (12-15, Carlos).
Cerrado 12-17 tarde-noche (sesión Opus, Prueba5): VER.7 — el orquestador delega, "full access" es permiso y no
rol (`c28f9d1d`); VER.8 — el juez aprueba imágenes y ve su transparencia (`7edeef0f`, cierre `d0934ded`). Antes
(12-17): VER.5.1 (`9e2c8716`), VER.5.2 (`3e454a1e`), vault INS-2026-042 (sin commitear en el vault).

## Orden — el de `PLAN.md` § Orden, etapa por etapa; todo en `/effort medium`
0. Toda sesión abre su worktree (`claude -w <nombre>`, `codex --worktree`) y corre `bun install`; integra con
   `git pull --rebase origin master` + `git push --no-verify origin HEAD:master`.
1. **Etapa 3:** Prueba5 a medias (copia de deadstockcoffee.com con identidad propia, pedido detallado: imágenes con
   Codex vía `taskAgentRules` en `prueba5/orchestos.config.yaml`, skills parallax + ink). Sesión de chat
   `372bbf7d…`; tarea de imágenes `chat-f13f1d67…` **pausada**: 8 fotos aprobadas, `hero-fg.png` (barista
   recortado) imposible — Codex no tiene segmentación y dejó el PNG opaco. La tarea del sitio (`…-2`, DeepSeek)
   espera detrás. Sigue según la decisión de abajo → **Prueba6**: mismo pedido sin instrucciones ("copia con
   identidad propia"), carpeta vacía, para ver si genera o busca imágenes solo → VER.5.3 → VER.5 (GO 12-17: D1 a,
   D2 a, D3 **b**) → VER.4 → VER.6 + LRN.2. Criterio de Carlos (12-17): revisión sin restricciones de más; un fallo
   del verificador no se cobra al ejecutor ni en tokens (INS-2026-042). VER.5.4 en PLAN.
   **USO.93 sube de prioridad** (Carlos 12-17: "si se crea una tarea ni yo sé si los agentes trabajan"): el chat
   termina en "Run requested…" y no muestra ejecutor trabajando / juez revisando / pausada y por qué. Plan corto y
   GO de Carlos antes de tocarlo.
2. **Etapa 4:** UX.3 (dictado) → USO.107 + USO.66 (GO 12-16).
3. **Etapa 5:** NORTE.2 en vivo con Carlos. **Etapa 6:** los congelados, revisados contra el norte.
4. **Windows** (USO.91 y WIN.*): cuando Carlos tenga la máquina; no bloquea.

## Decisiones pendientes
- Prueba5, portada: (a, recomendada) quitar la capa recortada del barista — portada = `hero-bg.jpg` + titular +
  parallax simple, aceptar las 8 fotos y seguir con la tarea del sitio; (b) instalar `rembg` para Codex.
- Prueba4: ¿restaurar su config (sus ejecutores quedaron en OpenCode/DeepSeek; copia en `/tmp/prueba4-config.bak`)? ¿Borrar
  el "hola" que la sesión 12-17 mandó por error a la sesión de SiteAnalitica?
- GO para pasar "pestañas en el panel derecho" (`IDEAS.md`) a `PLAN.md` etapa 4, junto a USO.107.

## Sin probar en vivo (se abre ítem solo si NORTE.2 lo toca)
- USO.88 (cierre tras `result` con hijo en segundo plano): la corrida 9 murió por cupo antes de probarlo.
- USO.72/73/74, USO.70.5 y LRN.3: cerrados por Sonnet sin agente real; Opus (12-03) los vio "no del todo bien".
- SEC.2: Codex, modo Manual, Linux, Windows; OpenCode y CLI propios sin sandbox de archivos.
- USO.70.3: Codex, OpenCode, motor API; contexto, rondas, 3 intentos y error del juez (cupo de Claude: visto en NORTE 6).
- VER.3.2 con juez Codex leyendo capturas.
- UX.2a con turno real de agente y vista Dev; VER.3.1b Install real y estado Missing; USO.99 con agente real.
- Gate `model-routing` desfasado desde MET.1.3 (12-08): espera 4 tarjetas y su navegación a Settings › Model routing
  quedó vieja (cae en la página del proyecto). No es regresión de producto.
- `requireSpec` del YAML no llega a la config (`src/config/load.ts`): el gate de spec no se activa por config.

## Decisiones vigentes
- Tarea parte de lo visto en Dev (foto del árbol, NORTE.2.8; reemplaza "Árbol sucio = pending + Commit & Run"); nada
  hardcodeado en quién ejecutó; Memory mecánica, sin LLM. Agentes sin tope de reloj: inactividad 90 s aviso / 5 min recupera.

## Entorno
- Dashboard 4242: log en `/tmp/orchestos-dash.log`; Bun no recarga: tras cambios, `bun run build:app` y reiniciar.
- La Cosecha: `~/Projects/projects/la-cosecha-orchestos` (NORTE clona `494caa5` = `04e635b` + config); prompt y build.log en
  `~/.orchestos/e2e/la-cosecha/` (fuera del repo: es público y el prompt es de un cliente).
- `dist` de NORTE 5, 7 y 8 en `~/.orchestos/e2e/norte1/{2026-12-06T00-17,2026-12-07T14-19,2026-12-07T16-49/web}/`.
