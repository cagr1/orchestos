# NEXT — Lo general en la Mac; Windows cerrado

Este archivo fija el lote y su orden; `PLAN.md` es el catálogo; reglas en `AGENTS.md`; lo cerrado en `docs/done/`
y git. El arranque (`bun run next`) carga solo Rumbo, Orden y Decisiones, hasta 4.000 caracteres: no se añade historia aquí.
Antes de editar: `bun run agent:preflight -- --item <ID> --agent <nombre>`. Versión anterior: `docs/done/next-hasta-2026-12-28.md`.

## Rumbo
**SIGUE: PUL.10, a medio cerrar.** Código hecho por Sonnet, sin revisar, en la rama local `worktree-pul-10` (`5aecf4ea`, worktree `.claude/worktrees/pul-6`), con su spec `docs/specs/PUL.10.md`. Falta: rebase sobre master,
leer el diff (sobre todo `src/instincts/relevance.ts` y `usage.ts`), `delegate qa`, pruebas nuevas en rojo sin el cambio, flujos `lessons`, `project-tabs`, `aud25-ui` y `project-isolation`, y captura de Lessons en oscuro y claro.
A decidir en la revisión: el contador de Health (`setup.ts`) cuenta propuestas ya retiradas.
Cerrado 12-30: PUL.6 (`b2f5ad26`), PUL.5 (`6869f0bb`, `80e8f2dc`: Work fija como primera pestaña de Dev) y antes PUL.1-4, 7 y 9. Carlos da su veredicto visual al final y traerá detalles de Settings; "deja todo pulido".
**Obligatorio en todo cambio de interfaz, sin que Carlos lo repita: `docs/reference/ui-criterios.md`**; cada spec de UI lo enlaza y se captura cada vista en oscuro y claro.
En el ERP trabajan otros agentes: desde OrchestOS no se toca. Intención: `PRODUCT.md`. WIN.31 y 32 (Undo, `src/chat/turn-checkpoints.ts`), sin probar en vivo en la Mac.
- Nada nuevo hasta cerrar `PLAN.md` (12-16): solo entra lo que nace de un ítem en curso o una regresión; lo demás, a `IDEAS.md`.
- Debe servir para cualquier lenguaje, no solo .NET.
- Sin límite de cupo por tarea: se evita gastar en repetir. Antes de algo caro (corridas largas, imágenes, portfolios, Astra), decir el gasto y esperar el sí.
- Antes de cada punto, consultar documentación primaria vigente y anotar fuente, decisión y contraprueba en el spec.
- Bajar tiempos sigue aparcado hasta que él lo pida.

## Orden del lote
0. **PUL.10 → PUL.8 → PUL.11 a PUL.15** (revisión de Carlos, 12-30; informe en `docs/specs/PUL-informe-ui.md`).
1. **CUPO.1.9.10 (GO de Carlos, 12-30):** el juez pausa solo lo grave que introduce el diff; lo anterior sale como nota.
2. **CUPO.1.9.11:** no cobrarle al agente un check que ya fallaba antes de la tarea. Datos del piloto: 5 intentos, 14 min, 2,99 USD; 2 los perdió el entorno (WIN.24) y 3 el juez.
3. **Con Carlos, CUPO.1.9.7:** una parte real de un módulo del ERP, en una copia. Cada fallo se anota al ocurrir (CUPO.1.9.3). Cierra CUPO.1.
4. **Aparcado hasta el ERP:** NORTE.2.21, NORTE.2, NORTE.2.16, USO.79, USO.77, USO.69, LRN.1 y LRN.3.2; se revisan con lo que enseñe el ERP.

**Con fecha:** PROC.7.1, medido el 12-30: 38 cierres y a lo sumo 3 falsas alarmas (8 %, bajo el límite de 10 %): propuesto dejar el bloqueo; falta cerrarlo en `PLAN.md`.
2027-01-03, fin de la promo 2x: avisar a Carlos y revertir `~/.agent-method/roster.conf`.

## Decisiones pendientes
- **Dónde se abre Work (PUL.11):** propuesto un botón en la barra de Dev que la abre como pestaña que se cierra; la otra opción es volver a Settings del proyecto.
- **Barra de cupo:** muestra lo usado y Carlos lo leyó como "lo que queda". Propuesto que diga "used", dentro de PUL.8.
- **Pantalla cuando el chat trabaja sin tarea:** se le enseña a Carlos antes de tocarla.
- **`delegate` exige `Referencias:`** (investigar afuera primero): falta su sí.
- **App de escritorio:** la quiere; propuesto Electron solo en su Mac tras NORTE.2. Falta levantar la exclusión de `PLAN.md`.
- **Mateo Rivas** (segundo portfolio): parado; no relanzar sin su sí.

## Abierto sin ítem
- `context-adapters` (cuota que responde tarde) falló una vez en la suite en paralelo, 12-30: pasa sola 3 de 3.
- `chat-followup-task` falla a veces: el modelo clasifica la tarea como `doc` (1 de 2 el 12-28).
- 4242 en reposo (12-28): ráfagas de CPU y hasta 945 MB (12-30: 1.078 MB y 95 % tras abrir la página), sin causa; `/api/projects` tarda 350 ms con unos 25 proyectos temporales.
- Al recrear una tarea pausada, la vieja y la que dependía de ella quedan en el chat. Contexto sin medir en `agentic` y Codex app-server.
- Edit de un mensaje del Browser ya enviado aún muestra el bloque. Una portada `position: fixed` hace esperar 15 s a `waitForVisibleContent`.
- Undo no cubre archivos ignorados ni datos. `chat_turn_checkpoints.tree_after` puede atar una prueba a su versión; sin probar para eso.
- `security-audit` no apareció en 1.377 corridas: sin excepción hasta un caso real.
- No borrar `base-prueba6b.bundle`: lo usa `scripts/norte/compare.mjs`. En `prueba6c`, `historia.html` y su enlace siguen sin commit.

## Sin probar en vivo (se abre ítem solo si NORTE.2 lo toca)
- USO.117: movimiento reducido. USO.115: que la terminal de otro proyecto siga abierta al mover esta (solo test).
- USO.113: servidor real que arranca o se reinicia con varias pestañas, y "Reselect" entre pestañas.
- USO.88 (cierre tras `result` con hijo en segundo plano): la corrida 9 murió por cupo antes de probarlo.
- USO.72/73/74, USO.70.5 y LRN.3: cerrados por Sonnet sin agente real; Opus (12-03) los vio "no del todo bien".
- SEC.2: Codex, modo Manual, Linux, Windows; OpenCode y CLI propios sin sandbox de archivos.
- USO.70.3: Codex, OpenCode, motor API; contexto, rondas, 3 intentos y error del juez (cupo de Claude: visto en NORTE 6).
- VER.3.2 con juez Codex leyendo capturas.
- USO.66 (vista `Live` del Browser) con Codex, OpenCode y motor API; Atrás, Adelante y Recargar actúan sobre la página tapada del usuario.
- UX.2a con turno real de agente y vista Dev; VER.3.1b Install real y estado Missing; USO.99 con agente real.
- Gate `model-routing` desfasado desde MET.1.3 (12-08): espera 4 tarjetas y su navegación a Settings › Model routing
  quedó vieja (cae en la página del proyecto). No es regresión de producto.
- `requireSpec` del YAML no llega a la config (`src/config/load.ts`): el gate de spec no se activa por config.

## Decisiones vigentes
- Tarea parte de lo visto en Dev (foto del árbol, NORTE.2.8; reemplaza "Árbol sucio = pending + Commit & Run"); nada
  hardcodeado en quién ejecutó; Memory mecánica, sin LLM. Agentes sin tope de reloj: inactividad 90 s aviso / 5 min recupera.

## Entorno
- Dashboard 4242: log en `~/.orchestos/dashboard.log`; se levanta con entorno limpio, sin heredar la sesión de un agente; Bun no recarga: tras cambios, `bun run build:app` y reiniciar.
- La Cosecha: `~/Projects/projects/la-cosecha-orchestos` (NORTE clona `494caa5` = `04e635b` + config); prompt y build.log en
  `~/.orchestos/e2e/la-cosecha/` (fuera del repo: es público y el prompt es de un cliente).
- `dist` de NORTE 5, 7 y 8 en `~/.orchestos/e2e/norte1/{2026-12-06T00-17,2026-12-07T14-19,2026-12-07T16-49/web}/`.
