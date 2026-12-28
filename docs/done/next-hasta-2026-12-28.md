# NEXT.md hasta el 2026-12-28 (histórico)

Copia íntegra antes de la poda pedida por Carlos. El lote vigente está en `NEXT.md`.

## NEXT — Codo a codo: señalar en el navegador e iterar

Este archivo fija el lote y su orden; `PLAN.md` es el catálogo; reglas en `AGENTS.md`; lo cerrado en `docs/done/`
y git. Lo lee el arranque (`bun run next`). Sin trampas: una que se repite se vuelve check o va a
`docs/reference/gotchas.md` (PROC.1). Antes de editar: `bun run agent:preflight -- --item <ID> --agent <nombre>`.

## Rumbo
**CUPO.1.9 · GO de Carlos, 12-28**

**SIGUE: Windows (WIN.6d, WIN.1).** Cerrados 12-28 CUPO.1.2 (reintento en hilo limpio), 1.3 (gasto por intento en la tarjeta) y 1.5 (Stop no abre otro turno). Sin límite de cupo por tarea (Carlos, 12-28): lo que se evita es gastar en repetir, y que se vea en qué se fue.
Hecho 12-28: los 8 gates rojos en master (`760c4a31`). Tres fallos de producto: Resume daba por terminado un trabajo cortado a mitad; borrar un proyecto con un
turno vivo tumbaba el servidor; Enviar no hacía nada si la lista de sesiones aún cargaba. El resto, pruebas atrasadas. Además, la fecha del mensaje al pasar por su hora.
De ahí sale CUPO.1.9.9 (Resume no ve lo arreglado en el proyecto mientras tanto).
Hecho 12-28: `check_result` (CUPO.1.9.4, `3f102a58`), el chat dice si comprobó su trabajo en cualquier lenguaje.
**Carlos, 12-28:** debe servir para cualquier lenguaje, no solo .NET; primero se quita lo que estorba en OrchestOS y después se prueba en el ERP (está en
su Windows). Orden (GO de Carlos, 12-28): evidencia en el chat (hecho) → gates rojos en master (hecho) → CUPO.1.2, 1.3 y 1.5 (hecho) → Windows (WIN.6d, WIN.1) → CUPO.1.9.7. Leer [la intención](../../PRODUCT.md#rumbo-acordado-con-carlos--28-de-diciembre-de-2026) y
[el piloto](../specs/CUPO.1.9.md#piloto-de-entrega-en-erp-net). En CUPO.1.9.7, comparar un cambio real con Tasks y el CLI directo.
Antes de cada punto consultar documentación primaria vigente y registrar fuente, decisión y contraprueba en el spec.
Quedan en pausa la optimización del juez, el aviso de simultaneidad (0 solapados observados) y los portfolios.
Se conserva la revisión pendiente del PDF y los casos de Carlos. No retirar rutas activas ni borrar historial en este lote.

**Alcance (Carlos, 12-16): nada nuevo hasta cerrar `PLAN.md`.** Solo entra lo que nace de un ítem en curso o una regresión;
lo demás → `IDEAS.md` sin ID. **Objetivo:** entrega comprobable en un módulo real.
Cerrado 12-23: PROC.7 (`58dbd8ef`), bloqueo de cierre activo (`74929231`), los tres fallos de NORTE.2.16 (`12b6490b`), VER.5.5 (`aa6fa801`,
`30aa2146`), USO.107 (`2057afc2`), USO.111 (`0178aacd`), USO.112 (`03f65cf8`), VER.5.4 (`3d2d5b7e`), USO.93 (`164ed967`), VER.5 (`79f7de15`), VER.5.6 (`07a972a3`), VER.5.7 (`9f8dd352`, `e0cec4b6`), USO.66 (`913e81e1`).
Cerrado 12-24: VER.4.3 y VER.4 (`1724d902`), fallos anotados en VER.4–VER.6 (`6c11e2b3`, `2a0099bb`, `6674285f`, `2952329e`), USO.113 (`a93c4232`) y su
rediseño con Carlos: una sola fila arriba a la derecha (`b8e1cc60`, `a0cb3d67`, `784bd583`), ancho mínimo de Files (`aacaf809`), Terminal sin pestaña
central (`558baf1c`, CI verde). El 4242 toma lo nuevo con Update; refrescar no basta. Investigación de verificación: `docs/specs/VER-rumbo.md` § 6.
La web de prueba buena es `prueba6c`, ya registrada; `historia.html` y su enlace siguen sin commit allí. Al llegar a
la etapa 3, proponerle a Carlos qué ítems borrar o pasar a `IDEAS.md`, con motivo.
**Tiempos aparcados (Carlos, 12-23):** no se abre trabajo para bajar tiempos hasta que él lo pida; tampoco reescribir en Rust o Go.
**Principio NAT (12-18):** guiar con meta verificable, no apretar (`docs/done/evidence/DIAG-harness-macro-astra.md`).
Cerrado 12-24: USO.114, inicio del Browser como el de Orca (`8894951f`); USO.115, terminal fija abajo (`69c9ca02`); USO.116, ventana real del anillo de
contexto (`603333dc`); USO.117, chat con menos texto y más vida (`a43bc2e3`; Carlos aún no lo ha visto con un turno suyo en vivo). USO.118, el mensaje del Browser se lee
sin selectores ni HTML en el hilo y en el título; el agente recibe todo (gate: `ui:gate browser-draw`). USO.119, Select y Draw
abren un editor con forma de chat que se cierra al guardar; fichas numeradas y un solo envío. Abierto: Edit de un mensaje enviado aún muestra el
bloque; números sobre la propia página, solo si hacen falta. NORTE.2 corrido 12-26 con el
portfolio de Noa Vidal: 14 min 17 s, 0 intervenciones, retoque en 49 s; falla el punto 8 (deshacer un cambio del chat) y el 3 a medias; a Carlos no le
gusta: no comunica (punto 9, no) (`docs/done/evidence/NORTE.2/resultado-portfolio.md`). **Parado por Carlos 12-26 por el cupo:** segundo portfolio, Mateo Rivas; no
relanzar sin su sí (`docs/done/evidence/NORTE.2/estado-mateo.md`).
Reportes de Carlos, corregidos 12-24: con el Browser ampliado, el dibujo y los elementos señalados se envían juntos (`dd719ebf`); beevrac.fr y otros
sitios que escriben su dirección completa ya cargan (`38970720`). El 4242 se cayó una vez tras un reinicio hecho por un agente: causa probable, no
probada, heredar su sesión; se levanta con entorno limpio.

Cerrado 12-26: PODA.2 (GO de Carlos), −4.282 líneas de tests que no protegían y vista de demostración; detalle en `docs/done/bloque-PODA.md`. Para PROC.7.1: el
candado del árbol principal frenó un script que solo escribía en `/tmp` (falsa alarma, 12-26).

Cerrado 12-27: CUPO.1.7 (`c950064d`), leer el veredicto del juez con una frase delante. Carlos juzgó 9 trabajos reales: el fallo abierto es que el agente
repite el mismo arreglo; lo demás está corregido o explicado. CUPO.1.8 empezado sin conclusión: hay tests de git automático; falta revisar roles vacíos,
cambios sin guardar, `.orchestos` ignorado, y servidor más Browser.

Cerrado 12-27: CUPO.1.1 (`4902ab1c`, `ui:gate task-repeated`), una tarea se para al segundo rechazo igual; frena el gasto, no quita la causa. CUPO.1.9 paso 1
(`bbb8166a`), banco de 60 rechazos reales. PDF de evals leído entero: nuestro diseño lo contradice en cinco puntos (tabla en el spec).

Cerrado 12-28: USO.120, permiso elegido y Settings (`docs/done/bloque-USO.md`). GO de Carlos ese día para tres cosas, en orden; el chat sigue en la carpeta real:
1. **Una sola forma de delegar: hecho.** El chat hace el trabajo; `create_task` solo si se pide, en paralelo o para generar imágenes; no usa `delegate`. En 17 chats reales
   `delegate` se usó 0 veces, así que el choque era de texto. Claude real: web hecha sin tarea y tarea creada al pedirla (`docs/done/evidence/CUPO.1.9-paso5-live.json`).
   Antes del cambio también hacía ese caso directo: no demuestra una mejora. `detect-language.js` ya no pide inglés.
2. **Deshacer cambios del chat: hecho** (USO.74.2, `2c6afd40`, `eb17be4a`; límites en `docs/done/bloque-USO.md`). CI verde y 4242 actualizado.
Para el piloto: cada respuesta con cambios guarda su árbol git (`chat_turn_checkpoints.tree_after`), que puede servir para atar una prueba a la versión que comprobó; sin
probar para eso. Undo no cubre archivos ignorados, `bin`/`obj` incluidos si lo están, ni datos. `dev-orchestrator.md` aún manda imágenes y paralelo a `create_task`: es
del punto 3 del piloto, no se toca antes.

## Orden del lote

**Cupo (Carlos, 12-26):** sin corridas largas, imágenes, portfolios ni consultas a Astra hasta cerrar CUPO.1; antes de algo caro, decir el gasto y esperar el sí.
0. Worktree propio (`claude -w <nombre>`, `codex --worktree`) y `bun install`; se integra con
   `git pull --rebase origin master` + `git push --no-verify origin HEAD:master`.
NORTE.2 queda como referencia web. El piloto del ERP determina la preparación para colaborar en ese módulo.

1. **2026-12-30, PROC.7.1:** revisar falsas alarmas del bloqueo con `bun run method:report`.
2. **NORTE.2.16, fallos cerrados (12-23)**, vistos en vivo. Sigue abierto y aparcado por ser tiempo: las ~10 pasadas de captura y medir los
   2 minutos. No borrar `base-prueba6b.bundle`: lo usa `scripts/norte/compare.mjs`.
3. **Browser, cerrado 12-23:** USO.107, USO.110, USO.111 y USO.112 (gate: `ui:gate browser-draw`). `vis6-server` al día (UX.6). (Gate de
   USO.110: `ui:gate browser-pick-layers`; con
   `ORCHESTOS_GATE_SITE=<carpeta>` corre sobre una web real).
4. **USO.93 cerrado 12-23** (corrida limpia: `docs/done/evidence/USO.93-corrida-live.json`). Si Carlos repite la web desde cero, primero su
   desglose (`PRUEBA6-pedido.md`; referencia 34 min). Abierto: al recrear una tarea pausada, la vieja y la que dependía de ella quedan en el
   chat; criterio visual sin web "unverified"; `ui-gate ver2-live` sin corrida completa; contexto sin medir en `agentic` y Codex
   app-server; franja vacía si Codex solo edita; sin ver en vivo que una tarea recreada conserva el permiso (solo test).
   NORTE.2 corrido el 12-26 y no aprobado (8 y 9 no, 3 a medias); se repite tras CUPO.1.
5. **2027-01-03, fin de la promo 2x:** avisar a Carlos y revertir el reparto (`~/.agent-method/roster.conf`).
6. **Etapa 3:** VER.5 cerrado 12-23 (recall 4/10: no caza botones muertos ni textos sin criterio) → VER.5.7 cerrado 12-23 (recall 5/16) → VER.4.2 cerrado 12-23 (botones muertos: 4 de 6 y 4 de 12, 0 falsas alarmas) → VER.4.3 y VER.4 cerrados 12-24 (cada fallo con su captura) →
   VER.6.2 (antes LRN.2) medido 12-24: espera datos, sin firmas reales repetidas; se remide tras NORTE.2 (VER.6.1 cerrado 12-23). VER.5.4 y VER.5.6 cerrados 12-23. **Etapa 4:** UX.3 cerrado 12-23 (`654638cd`, `0637fa3a`, `2c1e8959`) → USO.66 cerrado 12-23. **Etapa 5:**
   NORTE.2 en vivo con Carlos. **Etapa 6:** los congelados. **Windows** (USO.91, WIN.*): cuando haya máquina.

## Decisiones pendientes
- **CUPO.1.9, seguridad:** sin excepción por ahora: `security-audit` aparece en 0 de 1.377 corridas. Se reabre con un caso real.
- **CUPO.1.9, juicios de calidad:** página enseñada 12-27; 10 de 20 se pueden juzgar (1, 5, 6, 7, 9, 10, 11, 12, 15, 20). Sin marcas de Carlos todavía.
- **CUPO.1.9, paso 5:** cómo queda la pantalla cuando el chat trabaja sin tarea; se le enseña antes de tocarla.
- **Gates rojos fuera de los 8 (visto 12-28):** `runs-graph` (no muestra README.md en el detalle del run) y `project-tabs` (su selector `textarea` encuentra dos). Sin causa mirada.
- **4242 en reposo (medido 12-28):** 4 min 19 s de CPU en 43 min y hasta 945 MB, en ráfagas; sin causa. `/api/projects` tarda 350 ms con unos 25 proyectos temporales. Tiempos aparcados: decide Carlos.
- **App de escritorio:** Carlos la quiere; propuesto paso 1 (Electron, solo su Mac) después de NORTE.2. Falta su sí para levantar la exclusión de `PLAN.md`.
- **Aviso "OrchestOS … available":** tapa señalar, dibujar y opciones del Browser hasta cerrarlo. Propuesto a Carlos: abajo a la izquierda, sobre la
  barra lateral. Falta su sí.
- **Investigar afuera primero, obligado por `delegate` (propuesto 12-23, falta el go de Carlos):** sin línea `Referencias:` con URLs o archivos leídos (o
  "ninguna" y qué se buscó), `delegate criterio` rechaza el spec, como ya hace con `Criterio:`. Motivo: la regla escrita se incumplió 08-17, 12-10 y 12-23.
- **Pruebas de páginas: las hace Carlos (12-23).** El agente no corre NORTE ni construye webs de prueba por su cuenta; el criterio es de él. El ejecutor de
  NORTE se queda como está (`gpt-6-luna` falló 4 de 4; `gpt-6.2-sol` aprobó a la primera). Que un cambio pedido después tarde es otro problema: NORTE.2.16.
- Visto en VER.4.2 y sin ítem: una portada fijada (`position: fixed`) hace esperar 15 s por carga a `waitForVisibleContent` (tiempo, aparcado).
- (Carlos, 12-23: puede esperar) GO para pasar "notas de versión" (`IDEAS.md`) a `PLAN.md`; recomendación: tras el lote de arreglos.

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
- Dashboard 4242: log en `/tmp/dashboard-4242.log`; Bun no recarga: tras cambios, `bun run build:app` y reiniciar.
- La Cosecha: `~/Projects/projects/la-cosecha-orchestos` (NORTE clona `494caa5` = `04e635b` + config); prompt y build.log en
  `~/.orchestos/e2e/la-cosecha/` (fuera del repo: es público y el prompt es de un cliente).
- `dist` de NORTE 5, 7 y 8 en `~/.orchestos/e2e/norte1/{2026-12-06T00-17,2026-12-07T14-19,2026-12-07T16-49/web}/`.
