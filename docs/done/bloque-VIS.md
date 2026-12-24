# VIS · Verificación del navegador

- VIS.6.5 · [Cierre de sesión en curso](evidence/VIS.6.5-live.json). La cancelación se confirmó en 671 ms
  con una pestaña visible. El gate separa respuesta, DB, diálogo y pestaña. En la repetición pasaron
  las 13 comprobaciones. La causa del primer fallo sigue sin aislar.
- [VIS.6.1](evidence/VIS.6.1-live.json) · Foco y señales, pestañas 65/65 y avisos 10/10. Sin reproducir la superposición de updates.

Movidos desde `PLAN.md` el 2026-12-13.

- [x] **VIS.1 — El Preview se abre solo.** Detecta el comando del proyecto (`dev`/`start` del `package.json`, con
  instalación si falta `node_modules`), lo arranca como proceso de Dev al abrir Preview y carga su URL sin pegarla.
  Código 2026-12-08: `projectDevCommand` + `GET /api/dev-processes/command`; `POST` con `origin: 'preview'` agrega
  la pestaña del proceso sin quitarle el foco a Preview; Preview reusa un proceso vivo con URL o arranca el comando
  y sondea hasta 90 s (`Starting…` / `Dev server exited (n)` / `No URL from …`); `packageManagerFor` compartido con
  `checks.ts`. Arreglo del cerebro en vivo: mientras arrancaba, el cuerpo repetía "Run your dev server…" junto a
  `Starting…` (test rojo→verde). Gates: `tsc` 0, lint 0, `test:coverage` 3481/0. En vivo (HOME temporal, Vite sin
  `node_modules`): botón Browser → `npm install && npm run dev` solo, iframe en `http://localhost:5173/` con la
  página, Preview sigue activo; recargar el dashboard reusa el proceso (0 POST). Evidencia: `docs/done/evidence/VIS.1/`.
  Ejecutado por: gpt-6.1-sol (criterio) + Opus 5.5 (arreglo); revisó Opus (diff de criterio)
- [x] **VIS.2.1 — El navegador al lado de la sesión.** Browser abre un panel redimensionable junto a la sesión, no
  una pestaña; cierra el inspector mientras está abierto.
  Código 2026-12-08: `devBrowserOpen` por proyecto (`dev-browser.ts`), `ResizableAside` con `storageId`/`limits`,
  pestañas `preview` viejas se migran al panel; `openPreviewTab` borrado. Gates: `tsc` 0, lint 0, `test:coverage`
  3485/0. En vivo (HOME temporal, Vite): sesión y composer a la izquierda, web a la derecha (591 px); arrastrar → 744
  px y persiste al recargar; el inspector se oculta al abrir y vuelve al cerrar. Evidencia: `docs/done/evidence/VIS.2.1/`.
  Ejecutado por: gpt-6.1-sol (criterio); revisó Opus (gates y prueba en vivo)
- [x] **VIS.2.2 — Proxy con HMR y selector de elementos → composer.** (formato del bloque: el que Carlos pegó el
  12-08 — URL, `Intent`, `Selector`, `Text`, `Feedback` por elemento.) Hecho 12-08 (Codex, criterio): `src/preview/proxy.ts`,
  `picker.ts`, `design-feedback.ts`, bandeja en `DevPreviewPanel.tsx`. En vivo (`/tmp/vis22-live/run.mjs`, HOME temporal +
  Vite): iframe por el proxy, input con la URL real, 2 elementos → bloque en el composer con foco, HMR por el proxy. El
  recuadro usa el acento del tema (cerebro). Capturas `docs/done/evidence/VIS.2.2/`.
- [x] **VIS.2.3 — Captura recortada del elemento adjunta al mensaje.** Hecho 12-08: el picker captura el elemento
  dentro del iframe con `modern-screenshot` (`src/preview/picker.ts`, mensaje `orchestos:pick-shot` tras el `pick`),
  miniatura en la bandeja, "Add to chat" lo adjunta al composer (`lib/composer-pending-files.ts`) y el bloque dice
  `**Screenshot:** element-<n>.png (attached)`. Arreglo del cerebro en vivo: fondo opaco del ancestro (texto sobre
  transparente salía vacío) y margen 0 en el clon (el `<h1>` salía cortado); test rojo→verde. Gates: `tsc` 0, lint 0,
  `test:coverage` 3499/0. En vivo (HOME temporal + Vite): 2 elementos → 2 miniaturas → 2 PNG `ready` en el composer.
  Sin turno real con imágenes (ruta de adjuntos existente, UI.24.6a). Evidencia: `docs/done/evidence/VIS.2.3/`.
  Ejecutado por: gpt-6.1-sol (criterio) + Opus 5.5 (arreglo); revisó Opus (diff de criterio)
- [x] **VIS.2 — Señalar en el Preview y mandarlo al chat.** El dashboard sirve la web del proyecto por su mismo
  origen (proxy con HMR) e inyecta un selector: el cursor resalta, el clic agrega al composer un chip con selector,
  HTML recortado, ~15 estilos calculados, texto y captura recortada; varias selecciones en bandeja; `Esc` sale. Sin
  archivo:línea por ahora (Claude desktop tampoco lo da). Cerrado con sus hijos VIS.2.1–2.3.
- [x] **VIS.3 — La vuelta se cierra sola.** En Dev (Carlos, 12-09: no en tareas de Chat; el Browser solo existe en
  Dev): al terminar un turno con `## Design feedback` que editó archivos, o al integrarse la tarea que ese turno
  creó, el Preview se recarga, se recaptura cada selector (`orchestos:capture` en `src/preview/picker.ts`) y bajo la
  respuesta aparece Before/After del elemento (en memoria, como los adjuntos). Hecho 12-09: Codex (criterio) el
  turno; el cerebro, en vivo, el disparo por tarea (Haiku en Dev propuso tarea en vez de editar) y la imagen entera
  en lugar de miniatura cuadrada (un `<h1>` salía en blanco). En vivo (HOME temporal + Vite + turno real Haiku):
  Preview muestra "VIS.3 after" sin recargar a mano, Before/After legibles. `test:coverage` 3503/0 (antes del arreglo
  del cerebro), tests tocados 75/0. Evidencia: `docs/done/evidence/VIS.3/`.
  Ejecutado por: gpt-6.1-sol (criterio) + Opus 5.5 (arreglo en vivo); revisó Opus (diff de criterio)
- [x] **VIS.4 — El Browser como el de un ADE (Carlos, 12-09).** Referencias: Claude desktop (Preview) y Orca (código).
  - [x] **VIS.4.1 — Señalar como Figma.** Hover con borde azul (`#0d99ff`, deja el acento del tema); lo seleccionado
    queda con fondo azul translúcido hasta mandarlo o quitarlo (`orchestos:picker-selected`); la etiqueta va encima
    del elemento (debajo si no cabe). Gate en vivo: Playwright, HOME temporal + Vite: 2 marcas, quitar una → 1;
    `docs/done/evidence/VIS.4.1/result.json`. Ejecutado por: Opus 5.5 (fix chico).
  - [x] **VIS.4.2 — Atrás y adelante.** Barra: atrás, adelante, recargar, dirección (`orchestos:nav` → `history.go`
    dentro de la página, que es de otro origen). Gate en vivo: Playwright, enlace → About, Back → Home, Forward → About
    (mismo `result.json` de VIS.4.1). Ejecutado por: Opus 5.5 (fix chico).
  - [x] **VIS.4.3 — Bandeja flotante.** La bandeja es una tarjeta flotante sobre la página (abajo a la derecha,
    `max-w-[420px]`, estilo de los popovers vecinos); el iframe ocupa todo el alto. Gate en vivo: Playwright, HOME
    temporal + Vite, captura con la página visible detrás; `docs/done/evidence/VIS.4.3/result.json`.
    Ejecutado por: gpt-6.1-sol (criterio); revisó Opus (diff de criterio).
  - [x] **VIS.4.4 — Elegir a qué agente mandar.** Con 2+ sesiones abiertas, "Add to chat" + chevron "Choose agent"
    con las sesiones (logo + nombre, la activa con check); elegir otra cambia a su pestaña con bloque y PNG en su
    composer. Cerebro: nombre accesible del chevron y miniaturas muy alargadas (>2:1) enteras en `FileThumbnail` (un
    `<h1>` salía en blanco). Gate en vivo: Playwright, sesiones Claude A y Codex B → menú ["Claude A","Codex B"],
    Codex B activa con `element-1.png` ready (mismo `result.json` de VIS.4.3). `test:coverage` 3508/0.
    Ejecutado por: gpt-6.1-sol (criterio) + Opus 5.5 (arreglos); revisó Opus.
  - [x] **VIS.4.5 — Browser como pestaña al lado del chat.** Con el Browser abierto, la barra de pestañas de Dev
    muestra "Browser" (Globe) junto a las sesiones; el panel sigue a la derecha con el chat visible; cerrar la pestaña
    cierra el panel. Derivada de `devBrowsers`, sin estado nuevo. Gate en vivo: Playwright, HOME temporal + Vite:
    Globe → pestaña visible y chat visible, persiste al recargar, cerrar → panel oculto y Globe sin `aria-pressed`;
    `docs/done/evidence/VIS.4.5/result.json`. `test:coverage` 3514/0. Ejecutado por: gpt-6.1-sol (criterio); revisó Opus.
  - [x] **VIS.4.6 — Opciones de navegador.** Menú ⋯ (reemplaza el botón "Open in browser"): Zoom (50–200 %),
    Viewport (Default + 7 presets de Orca, `stablyai/orca` `browser-viewport-preset-label.ts`), Hard reload (borra
    Cache Storage y service workers de la página y recarga), Copy URL, Open in browser; zoom y viewport persisten por
    proyecto. La dirección sigue a la página (`orchestos:location` desde `picker.ts`, también pushState/hash). DevTools,
    cookies, perfiles e historial no aplican a un iframe (Carlos, 12-09: GO al conjunto). Cerebro: icono de Copy URL.
    Gate en vivo: Playwright, HOME temporal + Vite: zoom 1.5 persiste tras recargar, Mobile M → iframe 375 px,
    About → dirección `/about.html`, Copy URL = dirección real; `docs/done/evidence/VIS.4.6/result.json`.
    `test:coverage` 3512/0. Ejecutado por: gpt-6.1-sol (criterio) + Opus 5.5 (icono); revisó Opus.
- [x] **VIS.5 — El Browser abre sitios externos (Carlos, 12-10).** GitHub, Google y la mayoría prohíben el iframe
  (`X-Frame-Options`/`frame-ancestors`): panel en blanco sin aviso (reproducido 12-10; example.com y localhost sí).
  Decisión de Carlos: pasar las direcciones externas por el proxy local (quita la prohibición; el selector funciona
  en referencias) y, si aun así no carga, un aviso de una línea con Open in browser. El navegador del agente (MCP)
  sigue solo local. Spec: docs/specs/VIS.5.md
  - [x] **VIS.5.1 — Correcciones de VIS.5.** QA de Codex: cookies entre sitios (P1), puerto del proxy en la
    dirección y selecciones falsificadas (P2); en vivo: Google redirige fuera del proxy; `https` por defecto.
    Cerrado 2026-12-10. Cerebro, tras QA de Sonnet y en vivo: el retarget sin gesto no lleva a `localhost` ni a red
    privada y corta a los 5 saltos; GitHub cargaba en 7–12 s (o en blanco) porque el proxy pedía `identity`: en
    externo pide compresión (1–4 s) y `idleTimeout` 120 s. En vivo (Playwright, HOME temporal): GitHub, Google →
    `https://www.google.com/`, example.com y localhost con contenido; enlace interno de GitHub con dirección sin
    puerto; selector sobre GitHub; host inexistente → aviso + Open in browser (`docs/done/evidence/VIS.5/`).
    Corregido 12-24 (reporte de Carlos, beevrac.fr en blanco): un sitio que escribe su propia dirección completa cargaba sus scripts por CORS
    y Chrome los bloqueaba; el proxy la reescribe en scripts, CSS e importmaps. En vivo: beevrac.fr y wordpress.org sin errores.
    Ejecutado por: sonnet (criterio-alt, VIS.5) + gpt-6.1-sol (criterio, VIS.5.1) + claude-opus-5-5 · qa:
    gpt-6.1-sol (3 defectos) + sonnet (retarget a red local), corregidos. `test:coverage` 3557/0
- [x] **VIS.6 — Browser y Settings, edición visual de punta a punta.** Carlos, 12-12, GO al spec y guía visual
  `docs/specs/VIS.6.md`. Mantener Split inicial, arranque explícito desde el pie, recientes y Settings → Browser.
  Implementación por lotes del spec, sin cambiar el contrato de NORTE.2.14. Validar con grabación a 1280 y 1440.
- [x] **VIS.6.0 — Recuperar CI de la maqueta HTML.** Hecho: run 48983065776 rojo, lint local verde
  sin subir presupuesto (264 avisos), recorrido Playwright a 1280/1440 y QA Opus 5.5 sin defectos.
  Ejecutado por: GPT-6 · Spec: docs/specs/VIS.6.0.md
- [x] **VIS.6.1 — Foco del Browser y señales inequívocas.** GO de Carlos al lote VIS.6, QA con Opus 5.5.
  Hecho: Foco y señales, pestañas 65/65 y avisos 10/10. Sin reproducir la superposición de updates.
  Gate en vivo: Playwright `docs/done/evidence/VIS.6.1-live.json`. QA Opus 5.5.
  Ejecutado por: gpt-6.2-sol · Spec: docs/specs/VIS.6.1.md
- [x] **VIS.6.2 — Un solo control de servidor en el pie del Browser.** VIS.6 §2, conservar NORTE.2.14.
  Texto visible: comando, estado o motivo del error en una línea para identificar qué se ejecuta.
  Hecho: ▶/■ con comando visible, Stop neutro también tras reemplazo, error real en rojo con log, foco a la
  terminal al abrir log. typecheck, lint, 24 tests, ui:gate vis6-server 12/12, dev-session-tabs 65/65,
  dev-tab-close-running 13/13 (`docs/done/evidence/VIS.6.2-live.json`). QA Sol 6.2 medium: 3 hallazgos corregidos.
- [x] **VIS.6.3 — Sitios recientes y Settings → Browser.** VIS.6 §3.
  Texto visible: Browser, Recent sites, Server, On launch, Follow server, Keep page, History y Clear… identifican
  el destino buscable, el alcance y las preferencias que un icono solo no distingue.
  Hecho: proxy inyecta el estado HTTP y el picker reporta `ok`; solo orígenes cargados con éxito (máx. 5) en
  localStorage; ◷ y lienzo vacío con teclado; Settings → Browser (Recent sites, Server, On launch, History/Clear…).
  typecheck, lint, 52 tests, ui:gate vis6-recents 16/16, vis6-server 12/12, dev-session-tabs 65/65,
  settings-pages 32/32 (`docs/done/evidence/VIS.6.3-live.json`). Ejecutado por: GPT-6.1 Sol (inicio) + Opus 5.5
  (criterio, Codex sin cupo); QA Opus 5.5: 3 hallazgos corregidos; el gate rojo era del flujo (no esperaba al proxy).
- [x] **VIS.6.4 — Disposición y edición continua.** VIS.6 §4 y prueba integrada del lote.
  Texto visible: Chat, Split, Browser (disposición), Review approval, Remove selection, Reselect y Retry: nombran la
  vista, la aprobación con el lateral plegado y qué pasa con la selección o el envío fallido; un icono solo no lo distingue.
  Hecho: Chat/Split/Browser por proyecto (Split inicial, lateral de 52 px), un iframe y un composer; señalar abre el
  composer flotante (arriba si tapa la selección), Escape lo pliega; borrador, adjuntos y reintento por hilo sin
  duplicar; aprobación visible plegado. Agente real (Café Alto): Browser 1227/1387 px útiles a 1280/1440 (≥90 %),
  cambio visible en 30,9/9,4 s; Split 9,4/10,4 s; un POST por envío. ui:gate vis6-layout 11/11, vis6-recents 16/16,
  vis6-server 12/12, dev-session-tabs 65/65, dev-terminal 18/18, settings-pages 32/32, chat-attachments 14/14,
  chat-stop 24/24, notifications 10/10; chat-settings 1 fallo intermitente de 6 (cola de hilo nuevo; base 2/2);
  shell-look rojo previo (igual en base limpia). `docs/done/evidence/VIS.6.4-live.json`. Ejecutado por: GPT-6.2 Sol
  (criterio) + fixes del cerebro; QA Opus 5.5 (otro proveedor): aviso de límite residual, corregido con test.
- [x] **VIS.6.5 — Diagnosticar el cierre de la pestaña en curso.** Hecho: separar las cuatro señales del
  gate tras cancelación en 671 ms con pestaña visible. 13/13 en frío. Causa intermitente sin aislar.
  Gate en vivo: Playwright `docs/done/evidence/VIS.6.5-live.json` (rojo y verde). QA Opus 5.5.
  Ejecutado por: GPT-6 · Spec: docs/specs/VIS.6.5.md

## VIS.7 · Actividad en Dev

[Dirección visual](../reference/actividad-dev.md) y [evidencia de Playwright](evidence/VIS.7-live.json).
El 14-12, con un turno real, dos muestras separadas 360 ms confirmaron 10 px de radio en pestaña y contorno,
4 px libres en la carpeta y cinco barras en movimiento. Con movimiento reducido las dos muestras coincidieron.
`bun run typecheck`, `bun run lint` y 30 pruebas de pestañas y actividad pasaron.
`ui:gate` pasó dev-tab-close-running 18/18, turn-blocks 4/4 y dev-session-tabs 65/65.
chat-streaming 26/27, incluido el fin de la actividad en 253 ms. El selector antiguo del gate se sigue en VIS.7.1.

## VIS.7.1 · Pruebas de selección

[Playwright](evidence/VIS.7.1-live.json) pasó chat-streaming 27/27 con el nombre accesible del diálogo actual.
El cambio a Haiku 4.5 mostró el 4.1095 % calculado por la API. DevSessionTabs pasó 4/4 al comprobar el contorno
de la pestaña seleccionada. En la primera suite paralela fallaron además Preview y concurrencia de tareas
(5376 y 21149 ms). Aisladas pasaron las dos (186 y 14548 ms).
Al añadir la espera también al reabrir, el recálculo volvió a coincidir (4.1005 %). El scroll falló en esa
corrida (26/27), registrado en VIS.7.3. El fallo de CI en d335900e exigía la clase retirada de la pestaña.

Movidos desde `PLAN.md` el 2026-12-15.

- [x] **VIS.7 — Actividad en Dev.** Contorno inferior del tab, órbita de carpeta y respuesta en curso. Solo presentación. Verificar en navegador con turno real.
  Hecho 14-12. Radio 10 px, separación 4 px y pulso estático con movimiento reducido. Ver docs/done/bloque-VIS.md.
  Gate en vivo: Playwright `docs/done/evidence/VIS.7-live.json`, VIS.7-motion 4/4. Selector del gate aparte en VIS.7.1.
  Ejecutado por: GPT-6.2 Sol · Spec: docs/specs/VIS.7.md

- [x] **VIS.7.1 — Actualizar comprobaciones de pestaña y selector de modelo.** El gate busca el nombre anterior del diálogo y falla en el recálculo. DevSessionTabs.test.tsx:147-148 aún exige la barra retirada. Verificar el nuevo contorno y el recálculo en Playwright.
  Hecho 14-12. DevSessionTabs 4/4, nombre de diálogo actual y espera en ambas aperturas.
  Gate en vivo: Playwright `docs/done/evidence/VIS.7.1-live.json` recálculo correcto en ambas corridas. Scroll en VIS.7.3.
  Ejecutado por: Codex · Spec: docs/specs/VIS.7.1.md

- [x] **VIS.7.3 — Desplazamiento al fondo intermitente en chat-streaming.** Una de dos corridas falló al medir el fondo con ocho muestras, tras 27/27. Evidencia en docs/done/evidence/VIS.7.1-live.json. Distinguir desfase de render de pérdida de seguimiento sin relajar los 2 px.
  Causa: carrera del gate, no del producto. Medía entre el commit de React y el ResizeObserver que sigue el fondo
  (corre antes de pintar). Diagnóstico con doble rAF: una corrida dio 288 px inmediatos y 0 px tras el frame. Final:
  la distancia "pintada" se lee en el primer callback de un ResizeObserver del gate, creado después del de la app;
  umbral 2 px intacto; 4 corridas 27/27, todas 0/0 (`docs/done/evidence/VIS.7.3-live.json`). Límite aceptado (qa
  ronda 2): otro ResizeObserver que cambie el layout en ese mismo paso falsearía la lectura; los de la app solo hacen
  `setState`, que React aplica en otra tarea. Sin delegación: fix chico del cerebro. Ejecutado por: claude-opus-5-5 ·
  revisión qa (gpt-6.1-sol): 2 rondas, defecto de la 1 corregido
