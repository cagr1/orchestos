# VER.4 — Escenarios ocultos: el agente no ve con qué se le juzga

Estado: decidido (Carlos, 12-23): D1 **a**, tras la cifra de VER.5; D2 **a**, solo se muestra. Rumbo: `docs/specs/VER-rumbo.md` §2 (patrones 4 y 5) y §4. Aplica INS-2026-042 (el hueco
del verificador no se cobra al ejecutor) e INS-2026-011 (lo que no se comprobó se dice).

## Por qué
Hoy los criterios los escribe el orquestador y el ejecutor los ve: puede cumplir la letra y fallar en el uso. Un escenario es un recorrido de
usuario ("abre el menú, entra a Carta, ve tres platos") que escribe otro rol solo con el pedido y que el ejecutor no recibe.

**Tamaño real (DB, 30 días al 12-23):** 13 de 248 corridas pasaron por el navegador. Es la única superficie donde un recorrido se puede ejecutar, así
que esta capa cubre hoy ~5 % de las corridas. La regla de `PLAN.md` (VER.5) dice que ninguna capa entra sin la cifra de fallos que se escapan.

**Cifra de VER.5 (12-23, `79f7de15`):** la verificación caza 4 de 10 fallos sembrados; se le escapan botones sin efecto (0/2) y textos sin criterio
(0/2). Un recorrido que pulsa el botón es justo lo que falta. Muestra chica: repetir con `bun scripts/norte/seed.mjs <proyecto>`.

## Diseño
1. **Forma: datos, no código.** `Scenario = { title, quote, steps[] }`; pasos `goto(path)`, `click(text|role+name)`, `fill(label, value)`, `press(key)`,
   `expect(text|role+name|url|count)`, con `width` 390 o 1280. No se ejecuta un script escrito por un modelo. Máximo 4 escenarios de 8 pasos.
2. **Cada escenario cita el pedido.** `quote` debe ser literal del prompt o la descripción; sin cita válida se descarta por código. Evita exigir lo que
   nadie pidió. Localizadores solo por texto o rol visibles: quien escribe no conoce el DOM.
3. **Quién:** el rol Revisor, si es distinto del ejecutor. Sin Revisor asignado no hay escenarios y la tarjeta no los menciona.
4. **Cuándo:** la llamada sale al arrancar la tarea, en paralelo con el ejecutor; no suma espera salvo que el ejecutor acabe antes (tope 60 s). Solo si
   el proyecto o las salidas de la tarea son web (`detectWeb`, `servedTaskWebPages`). Los reintentos reutilizan los mismos.
5. **Dónde:** `~/.orchestos/scenarios/<proyecto>/<tarea>.json`, fuera del repo y del prompt. Corrige `PLAN.md`: `.orchestos/scenarios/` está dentro del
   proyecto, al alcance del worktree. Oculto = no se le menciona; ningún CLI está confinado, así que no se promete que no pueda leerlo.
6. **Corre** dentro de `verify-web` (`src/verify/web.ts`), tras los criterios `http`/`dom` y antes del juez, con el mismo navegador.
7. **Resultado:** `pass`, `fail` (llegó al paso y lo esperado no ocurrió) o `unverified` (no encontró el elemento con qué actuar, error del
   navegador o del rol). `unverified` nunca cuenta contra el ejecutor.
8. **UI:** una línea en la tarjeta junto a los criterios, "Scenarios 3/4"; al abrirla, título y paso que falló con su captura.
9. **Trampas:** `src/run/integrity.ts` (VER.2) ya cubre tests y config tocados; este ítem no lo repite.

## Decisiones (Carlos)
- **D1 — ¿Ahora o tras la cifra de VER.5?** (a) Escribirlo cuando VER.5 dé el recall. (b) Ahora, en paralelo. **Recomiendo (a).**
- **D2 — ¿Qué pasa si un escenario falla?** (a) Solo se muestra; no cambia el resultado. (b) Vuelve una vez al agente, en prosa y sin el escenario; si
  sigue fallando, se muestra. (c) Bloquea `done`. **Recomiendo (a)** hasta medir falsas alarmas y luego (b); (c) nunca.

## Partes
VER.4.1 forma, validación y ejecución (sin modelo) → VER.4.2 el rol que los escribe, en paralelo → VER.4.3 tarjeta y registro.

**VER.4.1 y VER.6.1 hechas (12-23):** `src/verify/scenarios.ts`; `verify-web` lee `<out>/scenarios.input.json` y deja `<out>/scenarios.json`, sin stdout ni
argumento, porque el comando de un check fallido vuelve al ejecutor. El harness ya escribe los de las quejas (`writeScenarioInput`) y el panel los muestra.
**Para VER.4.2:** sumar ahí los del rol, que hoy exigen `escapeId`. El
rol debe saber que una ruta de `goto` sin citar en el pedido se descarta y que un `expect` ya visible antes del clic no prueba nada.

## Verificación
- Tests: cita inexistente descartada; elemento ausente → `unverified`; expectativa incumplida → `fail`; sin Revisor o sin web → ninguna llamada.
- En vivo: `prueba6c` con un fallo sembrado que los criterios no ven (menú que no abre en 390) → `fail` con captura; la versión sana, 0 falsas alarmas
  en 5 corridas. El prompt del ejecutor no contiene títulos ni pasos.
- Medida: recall de VER.5 con y sin escenarios. Si no sube, la capa se quita.
