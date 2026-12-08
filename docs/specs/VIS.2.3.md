# VIS.2.3 — Captura recortada del elemento adjunta al mensaje

Rol: `criterio`. Después de VIS.2.2 (mismos archivos). Al cerrar, este spec se borra.

## Qué
Al hacer clic con Select en el Preview, además del bloque de texto, el elemento llega al composer como **imagen
adjunta** (PNG recortado al elemento). "Add to chat" agrega el bloque al borrador (como hoy) y las capturas como
adjuntos del composer de la sesión activa, en el orden de la bandeja.

## Cómo captura (decidido)
El dashboard es una web, no Electron: no hay `capturePage`. La captura se hace **dentro del iframe**, que ya es del
mismo origen gracias al proxy, con `modern-screenshot` (MIT, `domToPng`). `src/preview/proxy.ts:5` ya empaqueta
`picker.ts` con `Bun.build`, así que la dependencia entra sola al script. Nada de Playwright ni Chromium del servidor
(es devDependency y no vería el estado real: hover, menús abiertos, scroll).

## Dónde
1. `package.json`: `modern-screenshot` en `dependencies`.
2. `src/preview/picker.ts`
   - El payload (`elementPayload`, línea ~75) suma `id` (string único por clic).
   - En el clic (línea ~150): primero el `postMessage` `orchestos:pick` como hoy (la bandeja aparece al instante);
     luego, oculto el recuadro de resaltado (`box`), `domToPng(elemento, { scale: min(devicePixelRatio, 2) })`,
     restaurar el recuadro, y `postMessage({ type: 'orchestos:pick-shot', id, dataUrl })`. Lado mayor ≤ 1600 px
     (reducir `scale` si hace falta). Tiempo máximo 4 s; si falla o vence, no se manda nada (el texto ya basta).
   - La función de captura es inyectable para el test (sin DOM real).
3. `src/dashboard/app/src/components/dev/DevPreviewPanel.tsx`
   - `receive` (línea ~74): acepta `orchestos:pick-shot` solo con el mismo `origin`/`source` que `orchestos:pick`,
     `dataUrl` que empiece por `data:image/png;base64,` y ≤ 4 MB; lo guarda en la selección con ese `id`.
   - Bandeja (línea ~303): miniatura de 32 px de alto a la izquierda de cada fila cuando hay captura; mientras no
     llega, nada (sin spinner ni texto). Copiar el estilo de las filas vecinas; sin CSS nuevo en `styles.css`.
   - `onAddToChat` pasa a `(block: string, images: File[])`; cada captura → `File` `element-<n>.png`.
4. `src/dashboard/app/src/components/dev/design-feedback.ts`: si la selección tiene captura, una línea
   `**Screenshot:** element-<n>.png (attached)` bajo `**Text:**`, para que el agente sepa qué imagen es de qué elemento.
5. Entrega de archivos al composer: módulo nuevo `src/dashboard/app/src/lib/composer-pending-files.ts`
   (`queueComposerFiles(threadId, files)` + suscripción). `App.tsx:2529` lo llama junto a `writeComposerDraft`.
   `AgentComposer.tsx` consume la cola de su hilo y llama a `addFiles` (línea ~951); el límite
   `MAX_CHAT_ATTACHMENTS` (línea 147) y su aviso siguen como están.

## Qué no tocar
- El formato del resto del bloque (lo fijó Carlos el 12-08) ni el flujo de subida de adjuntos (`startUpload`).
- `proxy.ts` salvo que haga falta para la dependencia.
- Chat sin proyecto: el Preview solo existe en Dev.

## Cómo se verifica
- Tests: `picker` (manda `pick` y luego `pick-shot` con el mismo `id`; con captura que falla, solo `pick`),
  `design-feedback` (línea Screenshot solo con captura), `composer-pending-files` (cola por hilo, se vacía al
  consumir), validación de `pick-shot` en `DevPreviewPanel` (origen ajeno, no-PNG, > 4 MB → se ignora).
- Gates: `bunx tsc --noEmit`, `bun run lint`, `bun run test:coverage`.
- En vivo (lo corre el cerebro): `/tmp/vis22-live/run.mjs` (HOME temporal + Vite + Browser + Select), dos elementos →
  bandeja con miniaturas → Add to chat → composer con el bloque y 2 adjuntos PNG; enviar un turno corto y comprobar
  que el agente recibe las imágenes. Capturas en `docs/done/evidence/VIS.2.3/`.
