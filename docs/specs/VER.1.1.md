# VER.1.1 — El harness verifica la web: compilar, servir, recorrer y capturar

Rol: `criterio`. Escrito con `/effort xhigh` (2026-12-07). Rumbo: `docs/specs/VER-rumbo.md` §2 (patrones 1, 2 y 8).
Sigue VER.1.2 (la misma verificación como herramienta del ejecutor), que reusa `verifyWeb` de este ítem.

## Por qué

El juez lee texto (`src/run/qa.ts:152-167`) y aprobó una web sin imágenes (run `77bd64bb`). NORTE corrida 4: el
ejecutor gastó 63 de 128 llamadas en armarse su propio Playwright. Corrida 5: `pass` con bandas en blanco porque una
captura `fullPage` sin recorrido no dispara imágenes diferidas ni animaciones por scroll. Hoy los checks por defecto
corren `build`/`test` (`src/run/checks.ts:63-93`, `:116-135`) y nadie abre la página.

## Diseño

La verificación entra como **un check más** del harness. Así reusa el camino que ya existe: primer check fallido →
`formatCheckFailure` → `retryReason` al siguiente intento, con el worktree conservado (`src/run/harness.ts:1045-1125`),
hasta `MAX_RETRIES` (`src/run/qa.ts:332`). No se toca el juez ni la UI en este ítem.

### 1. `src/verify/web.ts` (nuevo)

- `detectWeb(root)`:
  - `package.json` con `scripts.build` no vacío → `{ kind: 'build', pm }` (`pm` igual que `projectScriptChecksFor`,
    `src/run/checks.ts:68-75`; extraer esa elección a una función compartida en vez de copiarla).
  - si no, `index.html` en la raíz → `{ kind: 'static', dir: root }`.
  - si no → `{ kind: 'none' }`.
- `outputDir(root)`: primera de `dist`, `build`, `out` que tenga `index.html`; `null` si ninguna.
- `serveStatic(dir)`: `Bun.serve` en `127.0.0.1`, puerto 0. Ruta con extensión que no existe → 404; ruta sin
  extensión que no existe → `index.html` (SPA). Ruta que sale de `dir` (`..`, `%2e%2e`) → 404. Devuelve
  `{ url, stop }`.
- `inspect(url, outDir, browser)`: `browser` inyectable (`{ newPage(viewport) }`), por defecto `chromium` de
  Playwright como en `src/mcp/preview.ts:57-76`. Para cada ancho, `390×844` y `1280×800`:
  1. Escuchar `console` de tipo `error`, `pageerror`, `response` con estado ≥ 400 y `requestfailed` del mismo origen
     (ignorar `net::ERR_ABORTED`).
  2. `goto(url, { waitUntil: 'load', timeout: 30_000 })`; `waitForLoadState('networkidle', { timeout: 5_000 })` sin
     fallar si vence.
  3. Recorrer: captura de la pantalla visible → `outDir/<ancho>-<nn>.png` (`nn` desde 01), `scrollBy` de 85 % del
     alto, esperar 350 ms; repetir hasta el final de la página o 12 capturas por ancho. Al terminar, `networkidle`
     5 s otra vez.
  4. Medir en la página: imágenes con `src` y `!(complete && naturalWidth > 0)`; desborde horizontal
     (`scrollWidth − innerWidth > 1`); página en blanco (`innerText.trim().length < 20` y sin imágenes); enlaces
     `a[href^="#"]` (más de `#`) cuyo destino no existe (`getElementById(decodeURIComponent(…))`).
  5. Solo a 1280: enlaces `a[href]` del mismo origen, únicos por `pathname`, máximo 30, sin `#` solo; `GET` con
     `page.request`; estado ≥ 400 → error.
- `summarize(findings)` → `{ exitCode, text }`. Salida para el agente (patrón 8), sin prosa:

      verify-web: FAIL — dist/ served at 390 and 1280 px
      ERROR 390px broken image /imagenes/cafe.jpg
      ERROR 1280px console: Uncaught TypeError: x is undefined
      ERROR 390px horizontal overflow: content 512px wide in a 390px window
      ERROR link #contacto has no target
      ERROR GET /nosotros → 404
      OK 1280px: 27 images, 12 links, 9 screens
      shots: /…/390-01.png … /…/1280-09.png (18)

  Mensajes repetidos se unen con `(×N)`; máximo 40 líneas `ERROR`. `exitCode` 1 si hay algún `ERROR`, 0 si no.
- `verifyWeb({ root, outDir, build, browser? })` encadena todo:
  - `kind: 'none'` → `verify-web: SKIPPED — not a web project`, exit 0.
  - `kind: 'build'` y `build: true`: sin `node_modules` → `ERROR dependencies not installed: run <pm> install`;
    si no, `<pm> run build` con tope de 300 s; fallo → `ERROR build failed` + últimas 20 líneas.
  - `kind: 'build'` sin `index.html` en `dist`/`build`/`out`: si `package.json` depende de `next`, `nuxt`,
    `@remix-run/*`, `@sveltejs/kit` o `astro` → `SKIPPED — <framework> renders on a server: not verified yet`, exit 0;
    si no → `ERROR build produced no index.html in dist/, build/ or out/`.
  - Chromium no arranca → `verify-web: SKIPPED — browser unavailable: <mensaje>`, exit 0 (fallo del entorno, no del
    agente: reintentar no lo arregla).
  - Siempre cierra servidor y navegador en `finally`.

### 2. `scripts/verify-web.ts` (nuevo)

CLI fino: `bun scripts/verify-web.ts --root <abs> --out <abs> [--no-build]` → `verifyWeb`, imprime `text`, sale con
`exitCode`. Crea `--out` si falta y borra sus `.png` previos.

### 3. Enganche en el harness

- `src/run/checks.ts`: `webVerifyChecksFor(root, outDir, built)` → `[]` si `detectWeb(root).kind === 'none'`; si no,
  un `Check` con el mismo patrón que `testAssertionCheckFor` (`src/run/checks.ts:54-61`):
  `${commandArgument(process.execPath)} run ${commandArgument(<scripts/verify-web.ts>)} --root … --out …` +
  ` --no-build` si `built`, `timeout_ms: 600_000`, `trusted: true`.
- `src/run/harness.ts:1036-1041`: añadir al final de `effectiveChecks`
  `...webVerifyChecksFor(ctx.effectiveRoot, outDir, baseChecks.some((c) => /\brun build$/.test(c.cmd)))`, con
  `outDir = join(orchestosDir(), 'verify', runProjectId ?? 'local', <task.id con [^\w.-] → _>, String(ctx.task.retry_count + 1))`
  (`orchestosDir` de `src/config/orchestos-home.ts:8`; `runProjectId` en `harness.ts:164`). Va también con `checks:`
  declarados: verifica el producto, no es un default del proyecto.

## Qué no tocar

`src/run/qa.ts`, la UI, `src/mcp/*` (es VER.1.2), `scripts/norte/*` (el instrumento no comparte código con lo que
mide, NORTE.1.3), `MAX_RETRIES`, `formatCheckFailure`.

## Tests (CI no tiene Chromium: nada lanza el navegador real)

- `src/verify/web.test.ts`: `detectWeb` (build, static, none); `outputDir`; `serveStatic` (sirve archivo, SPA a
  `index.html`, asset inexistente 404, `..` 404); `summarize` (cada tipo de error da su línea; `(×N)`; tope de 40;
  exit 0/1); `verifyWeb` con `browser` falso que devuelve hallazgos fijos y con uno que lanza (→ `SKIPPED`); framework
  de servidor → `SKIPPED`; sin `node_modules` → `ERROR`.
- `src/run/checks.test.ts`: `webVerifyChecksFor` vacío sin web; con `index.html` da el check; `--no-build` cuando
  `built`.
- Un test de `harness` que, con `index.html` en el worktree, `checks_json` del run contiene `verify-web.ts`.
- Cada test nuevo se ve fallar contra el código actual (el módulo no existe).

## Verificación (la corre el cerebro)

- `bun run typecheck`; `bun test src/verify src/run/checks.test.ts`; `bun run test:coverage` 0 fail.
- En vivo, con Chromium real: fixture `src/verify/__fixtures__/broken-site/index.html` con una imagen rota, un
  `console.error`, `<a href="#nope">`, un bloque de 600 px de ancho y 6 imágenes `loading="lazy"` válidas bajo el
  pliegue → `bun scripts/verify-web.ts --root <fixture> --out /tmp/vw` da exactamente esas 4 clases de `ERROR`, exit
  1 y ninguna lazy como rota. La web de la corrida 5 de NORTE (`~/.orchestos/e2e/norte1/2026-12-06T00-17/dist`, `--root` ahí: tiene `index.html`)
  → mirar las capturas: las bandas de la corrida 5 deben verse con contenido. Log en
  `docs/done/evidence/VER.1.1-live.log`.
