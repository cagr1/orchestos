# VIS.3 — La vuelta se cierra sola (Dev, fin del turno)

Decisión de Carlos (12-09): en la sesión Dev, no en tareas de Chat. Cuando termina un turno cuyo mensaje llevaba un
bloque `## Design feedback` y el turno editó archivos, el Preview se recarga y, al pie de la respuesta del agente,
aparece antes/después de cada elemento señalado.

## Qué cambiar

1. **Captura por selector desde el padre** — `src/preview/picker.ts`.
   - Extraer la captura que hoy está dentro de `pickWithScreenshot` (`domToPng` + `backdropColor` + margen 0 + escala +
     timeout 4 s, ~l.120-160) a una función `captureElement(el, pixelRatio, capture?)` que reusen ambos caminos.
   - En el listener de `message` (~l.177) aceptar `{ type: 'orchestos:capture', requestId: string, selectors: string[] }`
     del padre (`event.source === window.parent`). Por cada selector: `document.querySelector`; si no existe o la
     captura falla → `dataUrl: null`. Responder `{ type: 'orchestos:capture-shot', requestId, selector, dataUrl }`
     por selector. Sin resaltado visible durante la captura.
2. **Selectores del mensaje** — `src/dashboard/app/src/components/dev/design-feedback.ts`.
   - `feedbackSelectors(content: string): string[]`: los `**Selector:** \`...\`` del bloque, en orden; `[]` si el
     mensaje no tiene `## Design feedback`. Inverso exacto de `designFeedbackBlock` (test de ida y vuelta).
3. **Recargar y capturar** — `src/dashboard/app/src/components/dev/DevPreviewPanel.tsx`.
   - Escuchar en `window` el `CustomEvent('orchestos-preview-after', { detail: { projectId, requestId, selectors } })`
     (mismo patrón que `orchestos-dev-process`, `OrchestDevWorkspace.tsx:312`). Si `projectId` coincide, hay
     `proxyUrl` y el panel está `active`: recargar el iframe (`setRevision`), esperar su `load` y ~600 ms más, mandar
     `orchestos:capture` al iframe y juntar las respuestas (validarlas como `previewShot`, l.10: origen, fuente, PNG,
     ≤ 4 MB). Responder con `CustomEvent('orchestos-preview-after-result', { detail: { requestId, shots: { selector,
     dataUrl | null }[] } })`. Si el panel no está activo o no hay proxy, responder `shots: []` sin recargar.
   - Timeout total 10 s: lo que no llegó va como `null`.
4. **Disparo y vista** — `src/dashboard/app/src/components/dev/OrchestDevWorkspace.tsx`.
   - En el sondeo del timeline (~l.300-320): cuando `pending` pasa de `true` a `false` para el intercambio actual, si
     `feedbackSelectors(mensaje del usuario)` no está vacío y algún paso del turno es una edición (`added > 0 ||
     removed > 0` o tool de Edit/Write, el mismo criterio que el resumen de `TurnActivity.tsx:216`), despachar
     `orchestos-preview-after` una sola vez por turno (guardar el id del turno en un `useRef<Set>`, como
     `processSteps`).
   - Guardar el resultado en memoria por contenido del mensaje, como `sentAttachments` (l.470): el servidor no
     persiste adjuntos y esto sigue la misma regla.
   - En `DevExchange`, bajo la respuesta del agente (después de `ThreadMarkdown`, ~l.911): por cada selector, una fila
     con dos miniaturas `FileThumbnail` de 64 px como las del mensaje del usuario (l.624-636). Antes = el adjunto
     `element-<n>.png` del mensaje (`sentAttachments`); Después = la nueva captura. Etiquetas `Before` / `After`;
     captura `null` → `Not found` en su lugar. Sin título ni texto explicativo. Si no hay "antes" ni "después" para
     ningún selector, no se muestra nada.

## Qué no tocar

- El flujo de Chat/tareas, `TaskCard`, el servidor y la DB: nada se persiste.
- El formato de `designFeedbackBlock` (solo se agrega el parser).
- CSS: solo clases Tailwind copiadas de las miniaturas vecinas; `styles.css` no sube.

## Cómo se verifica

- Tests: `picker.test.ts` (captura por selector: existe → PNG, no existe → `null`, respuesta por selector);
  `design-feedback` ida y vuelta (`designFeedbackBlock` → `feedbackSelectors`); lógica de disparo como función pura
  (turno terminado + selectores + edición → dispara; sin edición o sin bloque → no; mismo turno dos veces → una).
- Gates: `bunx tsc --noEmit`, `bun run lint`, `bun run test:coverage`.
- En vivo (lo hace el cerebro): HOME temporal + Vite + sesión Dev con turno real corto; señalar el `<h1>`, pedir
  cambiar su texto, al terminar el turno el iframe muestra el texto nuevo sin recargar a mano y bajo la respuesta
  aparece Before/After del `<h1>`. Captura en `docs/done/evidence/VIS.3/`.
