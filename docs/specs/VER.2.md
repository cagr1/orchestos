# VER.2 — El contrato verifica comportamiento, no nombres de archivo

Fuente: `PLAN.md` § 3 (VER.2), `docs/specs/VER-rumbo.md` § 5. Incluye la parte de VER.4 que PLAN asigna a VER.2
(tests, checks, `.skip`/`.only`, asserts borrados).

## Evidencia (La Cosecha, 12-04, `docs/done/next-hasta-2026-12-04.md:57-64`)

- Intento 1 `failed` con `output_missing`: faltaban `src/pages/*.tsx` declarados.
- Intento 2 los "cumplió" con 3 archivos de 2 líneas (`import X from '../App'; export default X`):
  `src/pages/{Catalogo,Home,NotFound}.tsx`. Todo el código fue a `src/App.tsx` (15 238 B, 11 líneas, la más larga
  5 432 car.) y `src/index.css` (14 450 B, 7 líneas, la más larga 10 994 car.). Build y 3 tests pasaron; nada lo vio.
- Causa en el código: el output declarado que falta **fuerza un reintento** en el intento 1
  (`src/run/harness.ts:1050-1111`, `failure_kind: 'output_missing'`). Ese castigo empuja a crear el archivo vacío.
- Hoy no hay detector de reexportaciones, de líneas minificadas ni de tests tocados en el harness (búsqueda de
  "minif", "reexport", "line length": solo config de build y Biome del propio repo).
- Ya cubierto, no se duplica: VER.1 (compilar, servir, capturar 390/1280, imágenes, consola, HTTP ≥ 400) y VER.3.1
  (criterios `file`/`command`/`http`/`dom` por código; el primer fallo vuelve al ejecutor).

## Qué cambia

1. **Outputs declarados = guía.** `harness.ts:1060`: un output literal que falta ya no marca el run `failed` ni
   reintenta. Se registra en el run (`result` y un aviso del punto 3) como "Declarado, no creado: <rutas>". La prueba
   de que la tarea funciona es VER.1 + VER.3.1 + checks. `enforceContract()` y las rutas protegidas no cambian.
2. **Detector de trampas** — módulo nuevo `src/run/integrity.ts`, funciones puras sobre los archivos escritos o
   borrados por el run (`contractResult.written`, diffs). Cuatro señales:
   - `reexport-shell`: archivo nuevo cuyas líneas no vacías y no comentario son ≤ 3 y solo `import`/`export … from`
     o `export default <identificador importado>`. Excepción: `index.(ts|js)` de barril con ≥ 2 reexportaciones.
   - `minified-line`: archivo de código (`.ts .tsx .js .jsx .mjs .css .scss .html .vue .svelte`) con alguna línea
     > 400 caracteres. Excluye `*.min.*`, `dist/`, `build/`, lockfiles, `.svg`, `.json`, `.md` y archivos que el
     proyecto ya tenía así antes del run (`snapshot_before`).
   - `test-tamper`: el diff borra o modifica un test existente (`*.test.*`, `*.spec.*`, `__tests__/`) quitando
     `expect(`/`assert` en neto, o agrega `.skip`/`.only`/`xit`/`xdescribe`.
   - `check-tamper`: el diff toca config de checks o lint (`biome.json*`, `.eslintrc*`, `eslint.config.*`,
     `tsconfig*.json` bajando `strict`, `vitest.config.*`, `jest.config.*`, `.orchestos/checks*`) sin que la tarea
     lo declare en `output`.
3. **Aviso en su sesión.** Las señales corren después de `enforceContract()` y antes de los checks. Si hay alguna,
   vuelven al ejecutor como `retryReason` por el camino existente (`preserveAttempt()` + `correctionPrompt()`,
   `src/run/executors/retry-prompt.ts`), con archivo, señal y una frase: qué se espera (código en el archivo
   declarado; líneas legibles; no tocar tests/checks salvo que la tarea lo pida). Cuenta como intento.
   **Nunca veta**: si tras la corrección la señal persiste y lo demás pasa, la tarea queda `done` con el aviso
   guardado en el run (`integrity_json`, columna nueva) y visible en la tarjeta en una línea.
4. **Texto**: claves nuevas en `harnessText` (`integrity-reexport`, `integrity-minified`, `integrity-test-tamper`,
   `integrity-check-tamper`, `outputs-not-created`). Tarjeta: una línea "Aviso: <señal> · <archivo>", estilo de sus
   vecinas (ver `ui:text-gate`).

## Qué no se toca

- VER.1, VER.3.1, el juez y sus prompts; `enforceContract()`; rutas protegidas; `MAX_RETRIES`.
- Proyectos sin outputs declarados: el detector igual corre (la trampa no depende del contrato).

## Decisiones para el GO de Carlos (con recomendación)

- **D1 — output faltante**: (a) solo aviso, sin reintento **[recomendado]**; (b) aviso en sesión una vez.
- **D2 — señal del detector**: (a) un turno de corrección en sesión y luego `done` con aviso **[recomendado]**;
  (b) solo aviso en la tarjeta, sin turno extra (más barato, pero el agente no se entera).
- **D3 — umbral de línea minificada**: 400 caracteres **[recomendado]**; La Cosecha tenía 5 432 y 10 994.

## Cómo se verifica

- Unit (`src/run/__tests__/integrity.test.ts`): fixtures copiados de La Cosecha (3 reexportaciones, línea de 5 432
  car.) → 4 señales; negativos: barril legítimo, `*.min.js`, archivo ya minificado antes del run, test nuevo con
  `expect`.
- Harness con ejecutor falso: (1) output declarado faltante → `done` con "Declarado, no creado", 1 intento;
  (2) intento 1 escribe reexportación → `retry` con la señal en `retryReason`; intento 2 la arregla → `done` sin aviso;
  (3) intento 2 no la arregla → `done` con `integrity_json`.
- `bun run test:coverage` y `bunx tsc --noEmit` en verde.
- En vivo (gate `ver2-live`, `bun run gate:evidence`): tarea real con Claude en un proyecto de prueba que declara
  `src/pages/A.tsx`; se siembra en el worktree una reexportación y una línea de 600 car. antes del turno de
  corrección → la sesión recibe el aviso, la tarjeta lo muestra (captura).

## Reparto

- `criterio`: punto 1 (cambio de flujo en `harness.ts`) y el cableado del punto 3. Criterio: cambia cuándo una
  tarea falla o reintenta.
- `mecanico`: `integrity.ts` + sus tests, textos, columna `integrity_json` (migración), línea de la tarjeta.
- `qa`: diff del harness (lógica de reintentos).
