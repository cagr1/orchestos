---
type: execution-plan
project: orchestos
created: 2026-05-26
owner: Carlos Gallardo
status: etapa-2--uso-real
---

# OrchestOS — Plan activo

Historial completado → ver [DONE.md](DONE.md).
Ideas pendientes → ver [IDEAS.md](IDEAS.md).

## Regla de alcance — Carlos, 2026-12-16

Nada nuevo entra al plan (interfaz, seguridad, herramientas, ideas) hasta cerrar lo que está aquí. Única entrada:
un fallo que nace al trabajar un ítem del plan; se corrige dentro de ese ítem, se cierra y se poda. Lo demás va a
`IDEAS.md` sin ID y sin orden. También fuera: Electron, Rust y lo que haya en `IDEAS.md`. Restricciones de producto
(harness liviano, libertad con verificación): `PRODUCT.md`.

## Orden — de fácil a difícil; dentro de cada etapa, de arriba abajo

### 0. Primero que nada (Carlos, 2026-12-26, excepción al alcance)

- [ ] **PUL.10 — Las lecciones aprenden de verdad.** El 60 % es un valor inicial fijo (`src/instincts/schema.ts:225`), no una medida; de 12 lecciones se han usado 2. GO de Carlos
  (12-30): fuera el porcentaje, estado Proposed / In use / Off; inyectar solo las que vienen al caso y con su disparador; medir si el fallo que describe se repite.
- [ ] **PUL.8 — Cuatro flujos viejos en rojo desde antes de PUL.** `chat-permissions` (espera de modo), `model-routing` (exige error sin roles, que ya son opcionales) y `usage-bar`
  (cupo de Claude, intermitente): fallan en `ba1a3e7a`. Poner al día el flujo o arreglar el producto si es él.
  También `qa-negative`: pide escribir ROJO con un criterio que exige AZUL, y el agente ya detecta la contradicción (falla igual en `87b4eb68`); necesita otra forma de provocar el rechazo.
  Vistos al cerrar PUL.5: `auto-flow` exige una tarea para escribir un archivo y el chat ya lo hace él mismo (CUPO.1.9, paso 5); `ver32-live` exige que el juez cite la captura y citó `index.html`.

  PUL.11 a PUL.15 nacen de la revisión de Carlos del 12-30. Informe con evidencia: `docs/specs/PUL-informe-ui.md`.
- [ ] **PUL.11 — Work deja de ser una pestaña fija de Dev.** (Carlos, 12-30: ocupa espacio de trabajo sin sentido) Decidido por Carlos: Tasks, Runs y `PLAN.md` vuelven a Settings de cada proyecto;
  los enlaces a un run o tarea desde Chat, Dev, Health y la paleta abren ahí.
- [ ] **PUL.12 — Una skill se añade con su enlace y de verdad actúa.** Aceptar el enlace del repo y elegir cuál; traer sus `references/`; admitir las largas; que lleguen también al chat.
  Cierra con los tres enlaces de Carlos añadidos desde la pantalla y una de ellas usada en un chat real.
- [ ] **PUL.13 — Context enseña lo que el agente lee.** Los archivos de instrucciones del proyecto, cuáles se usan, y editarlos ahí. `CONTEXT.md` deja de sustituir a `AGENTS.md` en las tareas.
- [ ] **PUL.14 — Los ajustes que ya hay dicen lo que hacen.** Base branch explica su efecto; Language traduce toda la interfaz o se quita; revisar cada control contra su código.
- [ ] **PUL.15 — Ajustes que faltan frente a Orca y T3.** Por secciones según la tabla del informe, empezando por General. Ninguno entra sin efecto comprobado.

- [ ] **CUPO.1 — Una tarea no gasta el cupo en repetir lo mismo.** ("no puede volver a pasar nunca más") Una tarea de fotos gastó 64 puntos de Codex en 7 intentos;
  desde octubre hubo otras con 18, 13 y 6. Spec: `docs/specs/CUPO.1.md`. Cierra con la repetición de ese caso detenida a tiempo, en rojo antes y verde después.
  - [ ] **CUPO.1.9 — El trabajo bueno pasa: quien decide ve la prueba, y el juez deja de bloquear.** (GO de Carlos, 12-27; va antes que el resto de CUPO.1)
    La causa de fondo de los reintentos. Spec: `docs/specs/CUPO.1.9.md`. El banco de 60 rechazos protege decisiones. El cierre requiere además resultados reales de entrega según el spec.
    Referencia: PDF de evals de Hamel Husain (Carlos, 12-27); la tabla punto por punto está en el spec.
    **Hecho:** pasos 1–4, banco de 60 rechazos, el juez recibe evidencia y aún puede devolver trabajo (59/60, agente y juez simulados).
    **Hecho:** paso 5, texto: el chat hace el trabajo; la tarea es la excepción (`279c02f4`).
    Orden (Carlos, 12-29): Windows y el piloto en el ERP (CUPO.1.9.7) van ahora. Detalle en `NEXT.md`.
    - [ ] **CUPO.1.9.3 — Fallos reales, anotados cuando ocurren.** (PDF p. 8-9) Lleva 9 revisados. Carlos, 12-29: los viejos no se rescatan (muchos textos eran pruebas del agente);
      el resto sale del piloto del ERP, con el primer fallo de cada caso, no la causa que suponga el agente.
    - [ ] **CUPO.1.9.10 — El juez pausa una tarea buena por algo que ya estaba antes.** (piloto ERP, 2026-12-29) Tarea 1: checks en verde y criterios cumplidos,
      y aun así 3 rechazos y pausa. Motivos: un `console.error`, HTTPS y límite de intentos, todo anterior a la tarea y fuera de sus criterios. Propuesta: solo
      pausa lo grave que introduce el diff; lo anterior sale como nota. GO de Carlos (12-30; toca CUPO.1.9.6).
    - [ ] **CUPO.1.9.11 — Un check que ya fallaba antes de la tarea se le cobra al agente.** (piloto ERP, 2026-12-29) `dotnet test` de la solución entera no podía
      compilar desde antes; el agente tuvo que cambiar la solución para pasarlo y el juez se lo reprochó. Correr los checks inferidos sobre la base y no exigir los que ya fallan.
    - [ ] **CUPO.1.9.7 — Tareas reales de Carlos contra la línea base.** 5 de 19 a la primera, 78 % del tiempo en intentos fallidos. Con esto se cierra CUPO.1.9.

### Método — antes de NORTE.2.16 (Carlos, 2026-12-23, excepción al alcance)

- [ ] **PROC.7.1 — Revisar si el bloqueo de cierre sirve.** (hijo de PROC.7; bloquea desde el 12-23, pedido de Carlos: sin semana de aviso) El
  2026-12-30, `bun run method:report`: si 1 de cada 10 cierres o más fue falsa alarma, se corrige o vuelve a `warn` (`scripts/closure-gate.ts`).
  El 2027-01-20 se revisa la cifra de fallos escapados: si no baja, el bloqueo se quita.

### 3. Tarea y verificador

- [ ] **VER.6 — Un fallo que se escapó lo caza una prueba la próxima vez.** (`VER-rumbo.md` §3, patrón 9; Carlos 12-23: fusionado con LRN.2 y
  empezar ya, sin esperar a VER.4.2) VER.6.1 (la queja se vuelve escenario) cerrado 12-23. Hoy un fallo repetido solo deja una línea de texto en `AGENTS.md`, que el agente puede ignorar.
  - [ ] **VER.6.2 — La lección repetida se vuelve test o lint (antes LRN.2).** (Carlos, 2026-11-17) Si la firma del fallo se detecta en el diff o en un
    test, la graduación (`src/instincts/graduate.ts`) propone un test o regla de lint en el repo del usuario, con su aprobación. Guía, no veta: el
    fallo vuelve al agente en sesión, se puede desactivar y lleva su origen. La línea en texto queda para lo que no se puede ejecutar. Condición:
    suficientes firmas reales repetidas (LRN.1 F2). Spec antes de código.
    **Medido 12-24, condición sin cumplir:** desde octubre, 1.051 corridas; en proyectos registrados, ningún check falló con la misma firma en 2
    tareas (las repeticiones son de los gates propios), `escapes` está vacía y de 12 lecciones una sola cabe en un lint (`InventarioError`).
    Se vuelve a medir tras NORTE.2.

### 5. En vivo con Carlos

- [ ] **NORTE.2 — Una web desde cero, codo a codo.** (Aparcado, Carlos 12-29: la prueba real es el ERP.) Sesión real con Carlos, proyecto nuevo (no copia): primera
  versión en < 15 min; cada vuelta señalar → cambio visible en < 2 min. Se mide en vivo; NORTE.1 queda retirado.
  **Es la prueba final del plan, no lo reemplaza (Carlos 12-22):** antes se cierra todo lo de arriba, en su orden. Se aprueba con esta lista
  (propuesta, falta el sí de Carlos), los nueve en la misma corrida: (1) tras el pedido y las preguntas iniciales, Carlos no interviene;
  (2) abre a la primera desde el dashboard; (3) está todo lo pedido, dividido en puntos antes de empezar y con evidencia; (4) sin fallos de
  consola, imágenes, enlaces ni texto cortado a 390 y 1280 px; (5) alguien distinto del autor recorre menú, botones y animaciones; (6) el
  mensaje final dice qué se comprobó y qué no; (7) un retoque señalado funciona sin romper lo demás; (8) ese retoque se deshace desde
  el dashboard; (9) a Carlos le gusta. Máximo tres rondas de corrección del agente. Si un punto falla: se arregla la causa y se corre de
  cero, sin añadir puntos. El tiempo se anota. Referencia: 34 min y tres intervenciones (`docs/done/evidence/PRUEBA6-resultado.md`).
  Hijos NORTE.2.1–2.15, 2.17, 2.18 y 2.20 cerrados: [docs/done/bloque-NORTE.md](docs/done/bloque-NORTE.md) (movidos 12-16).
  - [ ] **NORTE.2.21 — Enseñar la dirección visual antes de construir una web.** (GO de Carlos, 12-27, excepción al alcance) Primero 2–3 propuestas de
    portada a elegir; el resto se construye con la elegida. Motivo: Noa Vidal se rechazó con todo hecho. Va tras CUPO.1. Spec antes de código.
  - [ ] **NORTE.2.16 — Señalar algo y verlo cambiado en menos de 2 minutos.** (Carlos, 12-21: "mucho tiempo para
    cambios pequeños") Tres retoques marcados tardaron 21 min; el código estaba a los 75 s. El orquestador hace los
    retoques él mismo y el agente recibe un navegador que puede usar (sitio propio, scroll a un punto, evaluar). Spec:
    `docs/specs/NORTE.2.16.md`. Cierra con la misma petición medida en vivo.
    Hecho 12-21 (`6748e3ec`): navegador del agente y retoques directos. En vivo (franja de `prueba6b`, rediseño de una
    escena, sin tareas ni pistas): 7 min 21 s frente a 21 min; primera edición a 2 min 13 s; ~1 min perdido por el candado
    de la sesión supervisora. No cumple aún: recortar las ~10 pasadas de captura.
    Retoques pequeños (`b7723bd4`): 37 s y 48 s en total, misma conversación; antes, 7 min por la URL guardada muerta.
    `verify_web`: un cuelgue se corta a los 60 s por inspección, dice el paso y se reintenta solo (causa aún desconocida:
    buscar `recovered:` en los resultados).
    Hecho 12-23: tras Update los servidores vuelven solos al mismo puerto; el agente no abre el sitio de otro proyecto por un puerto
    guardado (si el servidor lo lanzó OrchestOS); las notas entre herramientas van en el idioma del usuario. En vivo, con un Update real:
    `docs/done/evidence/NORTE.2.16-fallos-live.json`. `recovered:` no ha vuelto a aparecer. Queda solo el tiempo, aparcado.

### 6. Después de NORTE.2 (congelados hasta entonces)

Al descongelar, cada uno se revisa contra el norte antes de tomarse (Carlos, 2026-12-04).

- [ ] **USO.79 — El usuario aprende a repartir roles por evidencia, no por texto.** (Carlos, 2026-12-04: "como
  transmito este conocimiento que incluso a devs nos ha costado saber") Tras USO.78. La tarjeta de la tarea muestra
  lo que aportó cada rol: hallazgos del Revisor ("Codex found 2 issues") y costo por rol ("Opus $0.31 · Codex $0.04").
  Avisos solo en el momento útil: en modo Solo, si una revisión del mismo modelo aprobó algo que después falló
  ("Reviewed by the same model · Try Codex"); con cupo al 80 % ("Codex can execute · Switch"). Nunca tutorial.
  Requiere medir hallazgos y costo por rol por run. Spec con evidencia y GO.
- [ ] **USO.77 — Cambiar de CLI dentro de un chat.** (Carlos, 2026-12-03: "que no me suceda a mí no quiere decir que a
  otra persona no le pueda pasar"; antes el mismo día: idea `#79`) Caso: quedarse sin cupo a mitad del hilo (T3 issue 3797,
  varios usuarios). Hoy el modelo cambia solo dentro del mismo CLI (`AgentComposer.tsx:1532` apagado, `lockedCli` en
  `OrchestDevWorkspace.tsx:977`). T3 v2 lo hace con sesión nueva en el otro CLI (PR 12184, fusionado; 3799 y 14197, no);
  Orca: "Hand off to agent" en el historial, leído poco. Alcance: Chat y Dev; desde el siguiente mensaje; el contexto sale
  del historial de OrchestOS, nunca se le pide al CLI sin cupo, y más que los 10 mensajes de `chat.ts:1384`; al volver a un
  CLI recibe lo que no vio (Codex no guarda cuántos mensajes vio); una línea `Claude → Codex` en el hilo; el selector nunca
  cambia solo (T3 issue 21139). Fuera: OpenCode (terminal) y cambiar a mitad de respuesta. Al cerrar reemplaza la regla
  "una sesión = un CLI" (2026-09-22). Spec antes de delegar.
- [ ] **USO.69 — Ninguna skill activa por defecto; el usuario elige por proyecto.** (Carlos, 2026-12-01: "en todo ADE
  no trae ninguna skill por default, solo deben estar disponibles") Hoy las de la biblioteca del usuario vienen apagadas
  (`src/skills/registry.ts:349`, `.orchestos/skills.json`), pero las 17 de `skills/` y las 9 de `skills/pro/` están
  siempre activas y `pickAutoSkill` (`src/dashboard/handlers/chat.ts:~900`) las elige solo (Demo Agro:
  `frontend-design` 3 corridas, `fix-typescript-errors` 2). Hacer: todas disponibles y apagadas, activación por
  proyecto en Settings › proyecto › Skills, `pickAutoSkill` solo entre activas. Los gates de revisión
  automáticos (`isReviewOnlyGate`) también son opt-in (GO de Carlos, 2026-12-02; Parte 2 también con GO).
  Parte 2 (idea de Carlos, como Orca): cada skill muestra su dueño — avatar de GitHub + `owner/repo` en la fila. Hoy
  ninguna skill guarda su origen (el registro viene de `midudev/autoskills`, `src/skills/fetch.ts:7`): hace falta
  guardar `source: { repo }` al importar y fijarlo a mano en las de `skills/`; avatar cacheado en local; sin origen
  conocido, el logo de OrchestOS.
- [ ] **LRN.1 — OrchestOS aprende de los errores.** (abierto 2026-11-13; GO de Carlos a D1–D6; va después de SES.1 y
  no bloquea el uso real) Diseño: `docs/specs/LRN-1-opinion-fable.md`. Decisiones: D1 alcance por proyecto, global
  solo por promoción manual; D2 tope 1.000 tokens o 15 lecciones; D3 proponer ante firma repetida ≥2, par
  fallo→arreglo o corrección explícita en chat; D4 graduación a `AGENTS.md` manual con diff; D5 60 días sin uso →
  `review`, nunca borrado; D6 primer lote F0+F1 (cimientos sin LLM + chat recibe y propone).
  Hechos: F0 (LRN.1a), F1 (LRN.1b), F3 (LRN.1c), en `docs/done/bloque-LRN.md`. Falta F2 (propuesta automática desde
  tareas), que espera datos de uso de F0.
- [ ] **LRN.3.2 — Un fix de producto manda su lección a `review`.** (2026-12-03) Pedido en LRN.3 y cerrado sin hacerlo
  ni preguntar a Carlos.

### 7. Ahora: Windows y el ERP (Carlos, 2026-12-29)

- [ ] **USO.91 — La suite tarda 6 min; objetivo: segundos al trabajar y ~1 min completa.** (Carlos, 12-11: "los tests
  se llevan la mayor parte del tiempo, no el producto") Medido 12-11 (`bun test --reporter=junit`, serial): 367
  archivos suman 329 s; 16 archivos son el 60 % (`aud21-task-execution` 34 s, `worktree-contract` 26 s,
  `harness-worktree-resume` 17 s, `aud22-processes` 14 s, `chat-r5-reliability` 13 s…: git real, procesos y
  esperas). `test:coverage` completo: 352 s. Referentes (investigación 12-11, Beck/Fowler/Google/Shopify): el
  ciclo de trabajo en segundos, la suite de commit bajo 10 min, lo lento (git, procesos) separado de lo unitario,
  paralelizar y podar tests redundantes. Bun 1.3.14 trae `--changed`, `--parallel`, `--shard`.
  Hijos USO.91.1–91.4 cerrados: [docs/done/bloque-USO.md](docs/done/bloque-USO.md). Falta medir en Windows.

## Decisiones pendientes de Carlos

- **Modelo de NORTE**: con NORTE.1.5 usa la config del proyecto (Luna ejecuta); queda decidir si alguna corrida mide
  Opus de ejecutor (~7 USD, ~la mitad de una ventana de 5 h).
- Estados de sesión `ended` con **resume/fork** (§C.3) — PI y Codex los tienen; OrchestOS no (anotado en UI.8;
  sin verificar si sigue vigente).
---

## Aparcados

→ [12 ítems fuera del plan desde el 2026-11-12: CI.19, CI.54, CI.55, CI.57, CI.69, CI.76, CI.81, AUD.8, AUD.9,
AUD.10, AUD.27, AUD.28](docs/done/aparcados-2026-11-12.md)

→ [MUT.2 aparcado el 2026-11-23 (tope de memoria del kernel revertido; retomar al reanudar la mutación)](docs/done/aparcados-2026-11-23.md)

## Retirados

→ [11 ítems superados por UI.13/UI.14, retirados 2026-09-22](docs/done/retirados.md)

## Cerrados — evidencia archivada

→ [DONE.md](DONE.md): índice de `docs/done/` por sprint y por bloque.
