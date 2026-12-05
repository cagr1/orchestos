# NORTE.1.3 — NORTE's green looks at the web, and keeps it

Run 3 (`~/.orchestos/e2e/norte1/2026-12-05T21-58/`) returned `pass` with 4 of 6 product cards empty, the "Somos La
Cosecha" photos and the map blank, and two large empty bands (`web-1280.png`). `verdictFor` (`scripts/norte/run.mjs:25`)
only checks task status, QA, interventions, build and that 2 screenshots exist; on `pass` the temp project is deleted
(`run.mjs:400-404`), so nobody can tell whether images are missing or just never loaded. NORTE is the measuring
instrument: it must judge the outcome, independently of the product's verifier (do NOT import anything from `src/`).

## Changes — only `scripts/norte/run.mjs` and `scripts/norte/run.test.ts`

1. `result` (`run.mjs:212`): add `web: []`.
2. New export `webFailures(web)`: for each entry `{ width, brokenImages, failedRequests, pageErrors }` push, in this
   order and only when non-empty, `` `${width}px: ${n} broken images` ``, `` `${width}px: ${n} failed requests` ``,
   `` `${width}px: ${n} page errors` ``. Returns the array.
3. `verdictFor` (`run.mjs:25`): new parameter `web = []`. After the screenshots line: if `build.ok` and
   `web.length !== 2` push `` `${web.length}/2 web checks` ``; then push `...webFailures(web)`.
4. Screenshot loop (`run.mjs:350-357`): one new page per width (`browser.newPage()`, closed after its screenshot).
   Before `goto`, collect:
   - `page.on('response')`: same-origin URL (starts with `url`) and `status() >= 400` → `` `${status} ${pathname}` ``.
   - `page.on('pageerror')` → `error.message`; `page.on('console')` with `type() === 'error'` → `msg.text()`.
   After `goto(url, { waitUntil: 'networkidle' })`, scroll the whole page in the browser: step `window.innerHeight`,
   wait 150 ms per step, at most 200 steps, until `scrollY + innerHeight >= scrollHeight`; then `scrollTo(0, 0)` and
   `waitForLoadState('networkidle')`. Then `brokenImages` = `document.images` where `!complete || naturalWidth === 0`,
   as `currentSrc || src`. Each list capped at 20 entries. Push `{ width, brokenImages, failedRequests, pageErrors }`
   to `result.web`, then take the full-page screenshot as today.
5. Evidence: right after `result.build = { ok: true }`, if `<root>/dist` exists copy it to `<output>/dist`
   (`cp(..., { recursive: true })` from `node:fs/promises`) and set `result.dist` to that path. A copy error goes to
   `result.reasons` and does not stop the run.

## Tests (`run.test.ts`)

- `passing()` gains `web` with two clean entries (390 and 1280); "only the complete unattended result passes" stays.
- Broken images at 1280 → `fail` with reason `1280px: 2 broken images`; same for failed requests and page errors.
- `build.ok` with `web: []` → reason `0/2 web checks`; `build.ok === false` adds no web reason.
- `webFailures` with clean entries → `[]`.

## Don't touch

`src/`, the task/QA flow, `countCosts`, cleanup logic other than the dist copy.

## Verification

`bun test scripts/norte/run.test.ts` 0 fail; `bunx biome check scripts/norte/`; `bunx tsc --noEmit`. The brain:
`test:coverage`, `qa`, and NORTE run 4 (`bun run norte`, background) — its `result.web` must explain run 3's blanks.
