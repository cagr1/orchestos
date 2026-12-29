# NEXT — Cerrar el núcleo en Mac; Windows al final

Este archivo fija el lote y su orden; `PLAN.md` es el catálogo; reglas en `AGENTS.md`; lo cerrado en `docs/done/`
y git. El arranque (`bun run next`) carga solo Rumbo, Orden y Decisiones, hasta 4.000 caracteres: no se añade historia aquí.
Antes de editar: `bun run agent:preflight -- --item <ID> --agent <nombre>`. Versión anterior: `docs/done/next-hasta-2026-12-28.md`.

## Rumbo
**SIGUE: WIN.1 en Windows y luego el piloto en el ERP** (Carlos, 12-29: "ya no quiero hacer páginas web"; el módulo del ERP es la prueba real: back, base de datos, seguridad, principios). Sustituye el orden del 12-28. El juez ya da hallazgos y no suspende; falta verlo en trabajo real de Carlos. Intención: `PRODUCT.md`.
Cerrado 12-28: CUPO.1.2 (`c901f414`), 1.3 y 1.5 (`41b476e9`), 1.9.9 (`4e65bda2`, `9c8b1115`), 1.8 (`f934ca9c`, `1549b713`), 1.6 (`f4799291`), 1.9.2 (`a2e18696`), 1.9.4 (`1414862d`), 1.9.1 (`c134ea1d`), 1.9.5 y 1.9.6 (`8d3ef550`). 12-29: 1.9.8.
- Nada nuevo hasta cerrar `PLAN.md` (12-16): solo entra lo que nace de un ítem en curso o una regresión; lo demás, a `IDEAS.md`.
- Debe servir para cualquier lenguaje, no solo .NET.
- Sin límite de cupo por tarea: se evita gastar en repetir. Antes de algo caro (corridas largas, imágenes, portfolios, Astra), decir el gasto y esperar el sí.
- Antes de cada punto, consultar documentación primaria vigente y anotar fuente, decisión y contraprueba en el spec.
- Bajar tiempos sigue aparcado hasta que él lo pida.

## Orden del lote
1. **WIN.1, en el PC Windows de Carlos:** un turno con Claude y otro con Codex, un cambio en el chat y una tarea. Instalar, dashboard, tipos y `ui:gate smoke` ya pasan en `windows-latest` (12-29).
   La suite da 185 fallos de 4491: `docs/done/evidence/WIN.1/suite-2026-12-29.md`. La mayoría son fixtures POSIX; señalar en el Browser estaba roto y se corrigió (`src/preview/proxy.ts`).
   Antes, instalar allí el método de Carlos: `method/WINDOWS.md` del vault, sección «Nativo» (sin probar aún en un Windows real).
2. **WIN.6d:** solo afecta a CLIs instalados por npm (`.cmd`). Rodeo: instaladores propios, que dejan un `.exe` (`irm https://claude.ai/install.ps1 | iex`; Codex, `https://chatgpt.com/codex/install.ps1`). El resto de WIN, solo si estorba al ERP.
3. **Con Carlos, CUPO.1.9.7:** una parte real de un módulo del ERP, en una copia. Cada fallo se anota al ocurrir (CUPO.1.9.3). Cierra CUPO.1.
4. **Aparcado hasta el ERP:** NORTE.2.21, NORTE.2, NORTE.2.16, USO.79, USO.77, USO.69, LRN.1 y LRN.3.2; se revisan con lo que enseñe el ERP.

**Con fecha:** 2026-12-30, PROC.7.1 (`bun run method:report`; dos falsas alarmas anotadas: el candado frenó un script que solo escribía en `/tmp`, y `plan-gate` pide borrar un spec que nunca se commiteó o no existió, CUPO.1.8 y 1.6).
2027-01-03, fin de la promo 2x: avisar a Carlos y revertir `~/.agent-method/roster.conf`.

## Decisiones pendientes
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
