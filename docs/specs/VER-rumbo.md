# VER — Confiar por evidencia, no por autor

Carlos, 2026-12-05: "¿cómo confío en el código que escribe un agente?… plasmar mi forma de trabajar sin los errores
que yo mismo cometo; mira cómo lo hacen quienes orquestan muchos agentes". GO a investigar y plasmarlo. Este archivo
es la fuente de VER.1–VER.6; cada spec cita la sección que ejecuta. Investigación delegada (Sonnet, fuentes primarias
abiertas salvo donde se marca) del 2026-12-05.

## 1. Por qué OrchestOS no entrega buen código hoy (evidencia propia)

| Hallazgo | Evidencia |
|---|---|
| El juez lee texto; no ejecuta ni mira | `src/run/qa.ts:155-167`. Run `77bd64bb` (La Cosecha): Sonnet 5.5 escribió "no hay carpeta public/… podrían no cargar" y aprobó "cada imagen apunta a un archivo existente" con la cita `` imagen:`/imagenes/p/${id}.webp` ``; aprobó "`npm run build` termina sin errores" citando la línea de `package.json`. 9/9 pass, web sin imágenes |
| La cita literal prueba que la cita existe, no que pruebe el criterio | mismo run; `qa.ts` solo compara el extracto con el archivo |
| Lo determinista se le pide a un LLM | 7 de esos 9 criterios eran exit code, `existsSync`, conteo, ruta 404 o grep |
| Jueces baratos aprueban casi todo | DB: gpt-6-luna 334 pass / 25 fail; gpt-4o-mini 32/1; haiku 11/0; gpt-6.2-sol 2/7 (mezcla de tareas distinta: no controlado) |
| La misma mente escribe criterios, ejecuta y juzga | sin rol asignado, revisa el agente del chat o el ejecutor (`src/run/harness.ts:310-324`) |
| El agente optimiza contra la forma del contrato | VER.2: reexportaciones de 2 líneas para cumplir `src/pages/*.tsx` |
| No se mide lo que se escapa | ninguna señal de "falló tras `done`"; los 11 `reverted_sha` son la prueba de deshacer; `adversarial_verdict`/`refuter_verdict` sin escritor |
| Se aprende en texto, no en checks | `src/instincts/graduate.ts`: la lección se escribe como línea en `AGENTS.md`; 6 instintos, 2 verificados |

Esto ya estaba dicho: `MemoriesMD/outputs/2026-09-01-harness-engineering-a-fondo.md` (Partes 4–6: navegador como
verificación, evaluador separado y calibrado, evals con solución de referencia y `pass^k`). Se ejecutó en el proceso
que construye OrchestOS (linter, gates, mutación nocturna, preflight, hooks), no en el producto: VER.1 sigue abierto y
`src/evals/` se creó y se borró sin uso (`85fbea22`, PODA.1a). La revisión crítica del 12-04 lo reconoce.

## 2. Cómo lo hacen quienes no admiten errores

Patrones en 3+ casos, con fuente:

1. **Determinista y barato antes que cualquier juicio; primer fallo descarta.** Google, migración 32→64 bits
   (arXiv 2504.09691: 6 validaciones de barata a cara); Meta TestGen-LLM (compila → pasa 5 veces → sube cobertura;
   de 100 tests, 25 sobreviven); Airbnb Enzyme→RTL (conversión → Jest → lint → tipos); Stripe Minions (lint local
   <5 s antes de CI).
2. **El agente tiene la verificación como herramienta mientras trabaja.** Spotify Honk (verificadores como MCP,
   salida filtrada a lo relevante; hook de parada los corre todos antes del PR); OpenAI harness engineering (Chrome
   DevTools Protocol: DOM, capturas, navegación; logs y métricas por worktree); Boris Cherny: "give Claude a way to
   verify its work" (cita secundaria).
3. **El juez LLM de diffs se quita o se limita.** Spotify lo quitó ("we ended up actually removing the
   LLM-as-a-judge", QCon 2026: bloqueaba trabajo correcto; tests y código juzgan mejor); Cursor lo quitó del diseño
   final; Google y Stripe no lo usan como compuerta. Donde queda, juzga alcance, no corrección.
4. **Evaluador independiente sobre comportamiento, calibrado contra humano.** Anthropic, harness design (2026-03-24):
   evaluador con Playwright navega la app; criterios con umbral duro; Claude como QA "talked itself into approving"
   fallos — se calibró con few-shot comparando sus logs con el juicio humano. Es exactamente el run `77bd64bb`.
5. **Escenarios fuera del alcance del agente (holdout).** StrongDM Software Factory: escenarios end-to-end guardados
   fuera del código "like a holdout set"; el bucle corre hasta que pasan y siguen pasando; validación "without
   semantic inspection of source". Anthropic: borrar o editar tests es "unacceptable"; el agente solo cambia `passes`.
6. **Oráculo de referencia.** Carlini (compilador C): GCC como oráculo diferencial; "the task verifier [must be]
   nearly perfect, otherwise Claude will solve the wrong problem". Meta y Google: la suite existente es la línea base.
7. **Tope de rondas y salida a humano.** Stripe: 2 rondas de CI y pasa a humano; Google: 3 intentos; Airbnb: tope
   por archivo y la cola larga a mano.
8. **Salida diseñada para el agente.** Pocas líneas, `ERROR` con motivo en la misma línea (Carlini); error con el
   remedio (OpenAI); solo lo relevante (Spotify).
9. **Cada fallo se vuelve algo que lo caza la próxima vez.** Every (compound: "¿lo atraparía solo la próxima vez?"),
   Huntley (Ralph), Superpowers (TDD obligatorio: el test se ve fallar antes del código).
10. **El aislamiento quita las aprobaciones.** Stripe: devbox sin producción ni internet → sin avisos de
    confirmación. OrchestOS ya aísla en worktree (USO.87).

Nadie publica su tasa de defectos escapados (Stripe, Spotify, OpenAI, Cursor, StrongDM: no verificado). Spotify
nombra el peor fallo: el PR que pasa CI y es incorrecto, porque erosiona la confianza.

Corrige mi respuesta del 12-05: proponía un revisor adversarial LLM de otro proveedor como capa. La industria quita
el juez de la compuerta; un LLM juzga solo lo que no se puede ejecutar (alcance, visual con capturas, gusto).

## 3. Qué se copia del método de Carlos y qué no

Se copia (ya funciona al construir OrchestOS): plan con "cómo se verifica" antes de teclear; quien verifica corre
sus propios comandos (el `exit 0` del ejecutor no es evidencia); prueba vista en rojo y en verde; verificación en
vivo con captura; error repetido → check; un ítem, un commit, con evidencia.

No se copia: controles de **autoría y proceso** (quién teclea, cuántos subagentes, preflight, candados como
bloqueo) en vez de controles del **resultado**; lecciones como texto que se acumula; el juez LLM como compuerta;
gates que no cazaron un fallo real (PROC.2: esta semana la suite unitaria no cazó ninguno; NORTE.1 y qa sí).

## 4. Diseño

```
prompt → contrato (criterios tipados + escenarios ocultos, otro rol, antes de teclear)
       → ejecutor en worktree con `verify` como herramienta (build, servir, navegador, salida corta)
       → escalera del harness, de barata a cara, primer fallo vuelve al agente en su sesión:
           checks del proyecto → criterios deterministas → navegador (390/1280, imágenes, consola, enlaces)
           → escenarios ocultos → juez solo de lo visual/subjetivo, con capturas
       → 2 rondas; después, la tarjeta muestra el fallo con captura y decide el usuario
       → `done` con evidencia por criterio (captura, exit code, escenario)
escape (el usuario dice "no funciona" tras `done`) → se registra contra el run → se vuelve escenario del proyecto
```

Métricas (en este orden): intervenciones humanas por corrida (NORTE.1); recall del verificador con fallos sembrados
sobre un resultado aprobado (NORTE); escapes / tareas `done` en uso real. Meta: escapes ≤ 2 % sobre criterios
verificables; lo subjetivo se muestra como "juicio", nunca como "verificado".

## 5. Ítems (PLAN.md § Norte)

- **VER.1** navegador: compilar, servir, capturar; también como herramienta del ejecutor.
- **VER.3** criterios tipados: lo determinista lo resuelve código; el juez baja a visual y juicio.
- **VER.2** contrato por comportamiento y detector de trampas (tests tocados, `.skip`, reexportaciones, minificado).
- **VER.4** escenarios ocultos: otro rol los escribe del prompt antes de teclear; el agente no los ve.
- **VER.5** medir: fallos sembrados en NORTE (recall) y registro de escapes.
- **VER.6** el escape se vuelve escenario (reemplaza la lección en texto de `graduate.ts`).
- **PROC.3** hooks del proceso que bloquean trabajo normal: cada uno con su evidencia, se quita o pasa a aviso.

## 6. Actualización 2026-12-22 — fuentes de octubre a diciembre

Detalle, enlaces y límites: `MemoriesMD/outputs/2026-12-22-verificar-agentes-fuentes-actuales.md`.

- **Matiza el patrón 3 (§2):** un revisor independiente mejora el acierto entre 3,9 y 9,5 puntos por 1,00–1,25 veces el costo (arXiv 2610.34577).
  Aporta sobre lo ejecutable; no lo sustituye.
- **Corrige el cierre de §2:** ya hay datos de errores que se escapan. En 84.589 cambios públicos se corrigió o revirtió en 28 días el 13,7 % de los
  de agentes y el 7,0 % de los humanos; el tamaño explica casi toda la diferencia (Khare, 12-17).
- **Regla:** una segunda verificación solo si puede encontrar algo que la primera no. La profundidad la decide el riesgo; máximo tres rondas.
- **Prueba final del plan:** NORTE.2, con su lista en `PLAN.md`.
