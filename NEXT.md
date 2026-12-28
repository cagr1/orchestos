# NEXT — Cerrar el núcleo en Mac; Windows al final

Este archivo fija el lote y su orden; `PLAN.md` es el catálogo; reglas en `AGENTS.md`; lo cerrado en `docs/done/`
y git. El arranque (`bun run next`) carga solo Rumbo, Orden y Decisiones, hasta 4.000 caracteres: no se añade historia aquí.
Antes de editar: `bun run agent:preflight -- --item <ID> --agent <nombre>`. Versión anterior: `docs/done/next-hasta-2026-12-28.md`.

## Rumbo
**SIGUE: CUPO.1.9.9.** Primero se cierra todo el núcleo en Mac; Windows y el ERP van al final (Carlos, 12-28). Intención: `PRODUCT.md`.
Cerrado 12-28: CUPO.1.2 (`c901f414`), CUPO.1.3 y 1.5 (`41b476e9`), poda de documentos (`dc94e40d`).
- Nada nuevo hasta cerrar `PLAN.md` (12-16): solo entra lo que nace de un ítem en curso o una regresión; lo demás, a `IDEAS.md`.
- Debe servir para cualquier lenguaje, no solo .NET.
- Sin límite de cupo por tarea: se evita gastar en repetir. Antes de algo caro (corridas largas, imágenes, portfolios, Astra), decir el gasto y esperar el sí.
- Antes de cada punto, consultar documentación primaria vigente y anotar fuente, decisión y contraprueba en el spec.
- Las webs de prueba las hace Carlos. Bajar tiempos sigue aparcado hasta que él lo pida.

## Orden del lote
1. **CUPO.1.9.9:** Resume recoge lo que cambió en el proyecto.
2. **CUPO.1.8:** pruebas de proyecto nuevo y web que se abre sola. Falta revisar roles vacíos, cambios sin guardar, `.orchestos` ignorado y servidor más Browser.
3. **CUPO.1.6:** un error repetido sin check pone en rojo el método.
4. **CUPO.1.9.2 y 1.9.4:** en qué paso fallan las tareas y cuántos criterios objetivos llegan al juez.
5. **Con Carlos, CUPO.1.9.1 y 1.9.3:** marcar 10 juicios y revisar fallos reales (9 de 30). Después, 1.9.5 y 1.9.6 según los números.
6. **CUPO.1.9.8:** aviso si dos chats editan a la vez (0 casos observados; el último del bloque).
7. **Con Carlos, NORTE.2.21 y NORTE.2:** dirección visual y la web desde cero. Después se remide VER.6.2.
8. **Tras NORTE.2:** NORTE.2.16, USO.79, USO.77, USO.69, LRN.1 y LRN.3.2; cada uno se revisa contra el rumbo antes de tomarlo.
9. **Al final, Windows:** WIN.6d, WIN.1 y el resto de WIN; luego el piloto del ERP (CUPO.1.9.7), que cierra CUPO.1.

**Con fecha:** 2026-12-30, PROC.7.1 (`bun run method:report`; hay una falsa alarma anotada: el candado frenó un script que solo escribía en `/tmp`).
2027-01-03, fin de la promo 2x: avisar a Carlos y revertir `~/.agent-method/roster.conf`.

## Decisiones pendientes
- **CUPO.1.9.1:** faltan las marcas de Carlos en los juicios 1, 5, 6, 7, 9, 10, 11, 12, 15 y 20.
- **Pantalla cuando el chat trabaja sin tarea:** se le enseña a Carlos antes de tocarla.
- **Aviso "OrchestOS … available":** tapa controles del Browser; propuesto abajo a la izquierda. Falta su sí.
- **`delegate` exige `Referencias:`** (investigar afuera primero): falta su sí.
- **App de escritorio:** la quiere; propuesto Electron solo en su Mac tras NORTE.2. Falta levantar la exclusión de `PLAN.md`.
- **Mateo Rivas** (segundo portfolio): parado; no relanzar sin su sí.

## Abierto sin ítem
- Gates rojos sin causa mirada (12-28): `runs-graph` (no muestra README.md en el detalle) y `project-tabs` (su selector `textarea` encuentra dos).
  `chat-followup-task` falla a veces: el modelo clasifica la tarea como `doc` (1 de 2 el 12-28).
- 4242 en reposo (12-28): ráfagas de CPU y hasta 945 MB, sin causa; `/api/projects` tarda 350 ms con unos 25 proyectos temporales.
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
