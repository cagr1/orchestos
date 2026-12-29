# NEXT — Lo general en la Mac; Windows cerrado salvo pruebas

Este archivo fija el lote y su orden; `PLAN.md` es el catálogo; reglas en `AGENTS.md`; lo cerrado en `docs/done/`
y git. El arranque (`bun run next`) carga solo Rumbo, Orden y Decisiones, hasta 4.000 caracteres: no se añade historia aquí.
Antes de editar: `bun run agent:preflight -- --item <ID> --agent <nombre>`. Versión anterior: `docs/done/next-hasta-2026-12-28.md`.

## Rumbo
**SIGUE, en la Mac: CUPO.1.9.10 y CUPO.1.9.11**, lo que enseñó la primera tarea del ERP (Carlos, 12-29: lo general se resuelve allí; "ya no quiero hacer páginas web"). En el ERP trabajan otros agentes: desde OrchestOS no se toca. Intención: `PRODUCT.md`.
Cerrado 12-28: CUPO.1.2 (`c901f414`), 1.3 y 1.5 (`41b476e9`), 1.9.9 (`4e65bda2`, `9c8b1115`), 1.8 (`f934ca9c`, `1549b713`), 1.6 (`f4799291`), 1.9.2 (`a2e18696`), 1.9.4 (`1414862d`), 1.9.1 (`c134ea1d`), 1.9.5 y 1.9.6 (`8d3ef550`). 12-29: 1.9.8.
Cerrado 12-29 en el PC Windows de Carlos: WIN.1, 6, 6d, 20, 22, 23 (`608f4d4a`), 24 (`7e288b98`), 25 y 26 (`cfb2af9f`), 11 y 28 (`6654235b`), 29 (servidores de desarrollo), 30 (Ollama en Providers) y 31 (Deshacer con enlaces). Chat, edición, tareas y Undo funcionan.
- Nada nuevo hasta cerrar `PLAN.md` (12-16): solo entra lo que nace de un ítem en curso o una regresión; lo demás, a `IDEAS.md`.
- Debe servir para cualquier lenguaje, no solo .NET.
- Sin límite de cupo por tarea: se evita gastar en repetir. Antes de algo caro (corridas largas, imágenes, portfolios, Astra), decir el gasto y esperar el sí.
- Antes de cada punto, consultar documentación primaria vigente y anotar fuente, decisión y contraprueba en el spec.
- Bajar tiempos sigue aparcado hasta que él lo pida.

## Orden del lote
1. **CUPO.1.9.10 (falta su GO):** el juez pausó una tarea buena por fallas que ya existían. Propuesta: pausa solo lo grave que introduce el diff.
2. **CUPO.1.9.11:** no cobrarle al agente un check que ya fallaba antes de la tarea. Datos del piloto: 5 intentos, 14 min, 2,99 USD; 2 los perdió el entorno (WIN.24) y 3 el juez.
3. **WIN.27, en Windows y sin urgencia:** 7 archivos de prueba rojos (`docs/specs/WIN.27-B.md`). Los dos que se colgaban ya pasan; era Bun, no el producto.
4. **Con Carlos, CUPO.1.9.7:** una parte real de un módulo del ERP, en una copia. Cada fallo se anota al ocurrir (CUPO.1.9.3). Cierra CUPO.1.
5. **Aparcado hasta el ERP:** NORTE.2.21, NORTE.2, NORTE.2.16, USO.79, USO.77, USO.69, LRN.1 y LRN.3.2; se revisan con lo que enseñe el ERP.

**Con fecha:** 2026-12-30, PROC.7.1 (`bun run method:report`; dos falsas alarmas anotadas: el candado frenó un script que solo escribía en `/tmp`, y `plan-gate` pide borrar un spec que nunca se commiteó o no existió, CUPO.1.8 y 1.6).
2027-01-03, fin de la promo 2x: avisar a Carlos y revertir `~/.agent-method/roster.conf`.

## Decisiones pendientes
- **Codex en Windows** escribe solo en el proyecto y en temporales, no en todo el home como en Mac: con el home se cuelga. Carlos dijo sí el 12-29: se queda así.
- **Permisos en su PC Windows:** quitados el 12-29 en `Documents`, `Desktop` y `.claude`, con su sí. El mismo permiso de modificar sigue en casi todo el resto del perfil (`AppData`, `Downloads`, `.gitconfig`…). Quitarlo ahí: falta su sí.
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
