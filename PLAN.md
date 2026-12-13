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

## Rumbo

- [x] **BRAND.2 — Instalar Ensamble en la cabecera y el favicon.** GO de Carlos. Respetar los temas y mantener transparente el favicon.
  Hecho: geometría exacta de Ensamble en `assets/brand/orchestos.svg`, `BrandMark.tsx` (currentColor, hereda el tema)
  y favicon (`index.html`: solo el símbolo, sin fondo, #0f172a / #f4f4f5 según prefers-color-scheme). Build, typecheck
  y lint; Chromium: cabecera en 4 temas y favicon transparente a 16/32 px (`docs/done/evidence/BRAND.2-live.json`).
  `ui:gate shell-look` FALLA (popover de contexto "15K / 1.1M" con ventana 1M, gpt-6-luna) igual en copia limpia de
  `5c7705a1` sin la marca: fallo previo, ajeno a BRAND.2, sin corregir.
  Ejecutado por: GPT (Codex, worktree `codex/ensamble`) · Spec: docs/specs/BRAND.2.md

**Codo a codo (Carlos, 2026-12-08, GO):** una web buena no sale de un one-shot sin intervención (da lo genérico,
AI slop); sale de verla en vivo, señalar con el puntero la parte a cambiar, mandarla al chat y ver el cambio. Lo
hacen Orca (Design Mode), Claude desktop (Preview + selección), Cursor, Lovable y Bolt (`docs/specs/VIS-referencias.md`).
Orden: VIS.1 → VIS.2 → VIS.3, luego VER.1.1/1.2. NORTE.1 ("0 intervenciones", copia de La Cosecha) se retira:
lo reemplaza NORTE.2. El norte de abajo (2026-12-04) sigue en lo que no contradiga esto.

**Norte (Carlos, 2026-12-04, GO al plan de la revisión crítica `MemoriesMD/outputs/2026-12-04-orchestos-revision-critica.md`):
de un prompt a una web funcionando y verificada, sin salir del chat.** Quien lo usa sabe qué quiere construir y no
programa bien: ve el chat, el preview, las capturas, los criterios con su evidencia y qué rol está actuando (USO.80);
el diff queda para quien quiera revisarlo. La UI se conserva; Settings se simplifica, no se borra. Hasta que NORTE.1
pase 3 veces seguidas solo entra lo que ese recorrido toca; lo demás está en § "Congelados", no descartado.

Medido el 2026-12-04 (`docs/specs/PODA-1-medicion.md`): de 1.194 runs, 659 son gates del propio OrchestOS; en
proyectos reales hubo 15 tareas desde octubre (10 `done`); en La Cosecha QA aprobó una web sin imágenes. Pruebas,
`scripts/` y docs (≈138k líneas) pesan más que el producto (82k).

Antes (2026-11-12 → 2026-12-04): uso normal → uso real en el navegador → Windows → Electron, con "Etapa 2 — uso real"
abierta y la auditoría sin reabrir salvo fallo visto. Windows (etapa 3) y Electron (etapa 4, `IDEAS.md` #41) quedan
congelados. Rumbos anteriores: `docs/done/plan-historico-2026-11-09.md`.

## Restricción de producto: harness liviano — decisión de Carlos (2026-09-17)

**Pedido textual:** *"quiero un harness o orquestador light sin ahogar el trabajo de los agentes
cerebro"*. Origen: usando Orca, Carlos observa que consume ~2 GB de RAM y concluye que OrchestOS
no debe ir por ahí.

**Medición del 2026-09-17, no estimación** (`ps -o rss=`, ambos corriendo en la misma máquina):

| Proceso | RSS |
| --- | --- |
| OrchestOS (`bun run src/cli.ts dashboard`) | **121 MB** |
| Orca (suma de sus procesos, en ese momento) | **1,270 MB** |

OrchestOS ya es ~10× más liviano. **Eso deja de ser una casualidad y pasa a ser un invariante que
se defiende:** toda propuesta que agregue un runtime residente (swarms, memoria vectorial, índice
persistente, servidor extra) declara su costo en RAM antes de entrar, y se compara contra estos
121 MB. Es el mismo criterio con el que `IDEAS.md#64` deja a Serena MCP condicionada a medición
antes/después en vez de adoptarla por fe.

**"Sin ahogar al cerebro" es la otra mitad y limita lo anterior:** liviano no puede significar
recortarle contexto, herramientas o criterio al modelo que piensa. El ahorro sale de *dónde corre
el trabajo* (delegar al ejecutor, que gasta su propio contexto y su propio cupo — medido: 145,664
tokens de Luna que nunca entraron en el contexto del cerebro), no de podar al cerebro.

**Libertad con verificación — decisión de Carlos (2026-12-01).** *"Quiero un ADE para agentes con supervisión
humana pero con reglas que permitan llegar a un resultado verificado sin sofocar al agente"*, y que transmita su forma
de desarrollar. Las restricciones de hace un año eran necesarias con agentes menos capaces; hoy estorban. Regla para
todo control, existente o nuevo: **guía y verifica; nunca bloquea sin salida ni descarta trabajo**. Límite duro solo
donde hay daño real (rutas protegidas, secretos, acciones irreversibles); lo demás es aviso, dato para QA o corrección
en la misma sesión. La esencia se queda: equipo por tarea, memoria, contexto, QA con evidencia, revisión humana del
diff. Vara: Orca, T3, bb (getbb.app) — capas sobre el CLI donde el agente itera libre y el humano revisa. Antes
(2026-11-23): "los controles se quedan, falla la calibración"; esta decisión la amplía a todos los controles.

## Norte — de un prompt a una web verificada

- [x] **PROV.2 — Iconos propios en el catálogo de CLI.**
  Hecho: los diez CLI de Más CLI tienen iconos empacados; se verificaron en claro y oscuro.
  Gate en vivo: navegador Playwright, `providers` 25/25 en `docs/done/evidence/PROV.2-live.json`.
  Ejecutado por: Codex · Spec: docs/specs/PROV.2.md

- [x] **PROV.1 — Diez CLI adicionales visibles en Providers.**
  Hecho: catálogo local con comando, detección por PATH y documentación de instalación.
  Gate en vivo: navegador Playwright, `providers` 25/25 y refresco de Grok en `docs/done/evidence/PROV.1-live.json`.
  Ejecutado por: Codex gpt-6.1-sol · Spec: docs/specs/PROV.1.md
  Texto visible: «Más CLI» / «More CLIs», nombres de los CLI y los estados «Instalado» / «Installed» y «No encontrado» / «Not found», que informan qué detectó OrchestOS.

- [x] **COPY.1 — Selección de texto en el dashboard y Settings.**
  Hecho: se retiró el bloqueo de selección en los contenedores de contenido.
  Gate en vivo: navegador Playwright, arrastre sobre el título de Claves de API rojo→verde, `settings-shell` 30/30 en `docs/done/evidence/COPY.1-live.json`.
  Ejecutado por: Codex gpt-6-luna · Spec: docs/specs/COPY.1.md

- [x] **BRAND.1 — Marcas de proveedores, escala y fuente de terminal en Settings.**
  Hecho: marcas de OpenRouter y Ollama, separación entre escala y Reset y selector compacto de fuentes.
  Gate en vivo: navegador Playwright, `settings-shell` 29/29 y `terminal-settings` 19/19 en `docs/done/evidence/BRAND.1-live.json`.
  Ejecutado por: Codex · Spec: docs/specs/BRAND.1.md
  Texto visible: nombres de las fuentes para elegirlas.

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
    Ejecutado por: sonnet (criterio-alt, VIS.5) + gpt-6.1-sol (criterio, VIS.5.1) + claude-opus-5-5 · qa:
    gpt-6.1-sol (3 defectos) + sonnet (retarget a red local), corregidos. `test:coverage` 3557/0
- [x] **USO.89 — Señalamientos de Carlos sobre el dashboard (12-08).** (a) Browser y terminal de la barra de estado
  → arriba a la derecha, sobre el inspector (estándar de ADE); (b) sin la línea inferior de la fila de pestañas de
  Dev; (c) el proyecto activo se marca en la barra lateral (hecho 12-08, captura `docs/done/evidence/VIS.2.1/split.png`). Después de VIS.2.1 (mismos archivos). Hecho 12-08: a y b en `ShellHeader.tsx` (Browser/Terminal antes del
  inspector) y `DevSessionTabs.tsx`; captura `docs/done/evidence/USO.89/dev-browser.png`. También: el aviso de versión
  nueva es una notificación arriba a la derecha (`fe6ba769`). Graphite y Carbon usan el acento que promete
  Settings (gris, blanco), no azul: foco y notificaciones lo siguen (`--info`/`--focus-ring` = `--app-accent`).
  Modelo y esfuerzo en selectores separados en el composer (Chat y Dev; esfuerzo = pastilla con menú, como
  Auto-edit); flows `ui:gate` ajustados. Captura `docs/done/evidence/UI-effort-pill/`.
  Editar un mensaje: sin diálogo; editor dentro del mensaje, y solo al enviar se descarta lo posterior (como los
  ADE); sale por el Send del composer con su modelo y esfuerzo. `ui:gate chat-rewind` 6/6. Dev igual (no tenía
  Edit): retrocede solo la conversación, los archivos quedan; `ui:gate dev-rewind` 3/3 con turno real de Haiku.
  Pestañas de Dev en la barra superior, a la altura del logo; la activa se funde con el panel (como un navegador);
  sin líneas bajo la cabecera ni junto al sidebar. `ui:gate` shell-look 75/75, dev-session-tabs 50/50, dev-terminal 18/18.
  Alertas (borrar proyecto, confirmar, descartar, Settings) con borde neutro; rojo solo el título y el botón.
  Sin delegación: fixes de una a cinco líneas, hechos por el cerebro con captura.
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
- [ ] **NORTE.2 — Una web desde cero, codo a codo.** Sesión real con Carlos, proyecto nuevo (no copia): primera
  versión en < 15 min; cada vuelta señalar → cambio visible en < 2 min. Se mide en vivo; NORTE.1 queda retirado.
  - [ ] **NORTE.2.1 — Ensayo automático antes de hacerlo con Carlos.** (Carlos, 2026-12-10: "no probarlo a medias")
    Script que recorre proyecto vacío → primera versión → señalar → cambio → primera tarea, con agentes Codex, y
    deja tiempos y fallos. Spec: `docs/specs/NORTE.2.1.md`.
    Ensayo 1 (12-10, `docs/done/evidence/NORTE.2.1/ensayo-1.log`): A falla a los 20 min — el agente de Dev propuso
    una tarea en vez de editar; la tarea hizo la web (done, QA pass con build y verificación web) pero el Browser se
    quedó en `localhost:3000` "Run your dev server…": nadie levanta el servidor. B no corrió. C: USO.59 y USO.60
    pasan (git solo, tarea done + QA pass en ~2 min); el banner "not a git repository" siguió visible con `.git` ya
    creado. Enter envió siempre (USO.82 no aparece). Script corregido: la tarea arranca sola, sin botón Run.
    Ensayo 3 (12-10, tras 2.2–2.5): **A pasa en 3 min 6 s** (edita directo, Browser carga solo). B falla (2.7);
    C falla (2.8, 2.9). Evidencia: `docs/done/evidence/NORTE.2.1/ensayo-3.json`.
  - [ ] **NORTE.2.2 — Vista previa automática.** OrchestOS levanta el servidor de desarrollo del proyecto y el
    Browser lo carga solo. GO de Carlos 2026-12-10. Corrección (12-10): el arranque ya existía al abrir el Browser
    (`DevPreviewPanel.tsx` → `/api/dev-processes/command`, `dev-processes.ts` `projectDevCommand` con install); fallaba
    porque en un proyecto vacío no hay comando y no reintentaba. Hecho: reintenta cada 1,5 s con el Browser activo
    hasta ver un proceso vivo con URL o un comando. Test `NORTE.2.2` (rojo sin el arreglo), 7/7. Falta: gate en vivo
    (ensayo 2). Sin delegación: fix chico del cerebro. Ejecutado por: claude-opus-5-5 · revisión qa (gpt-6.1-sol): sin defectos
  - [ ] **NORTE.2.3 — En Dev el agente edita, no propone tarea.** Salvo que se le pida una tarea. GO de Carlos 2026-12-10.
    Hecho (código): turno de Dev (`mode: 'code'`, con proyecto, no `/cut`) con `approvalMode` `auto-edit`/`full` →
    Codex `workspace-write` (también en hilos ya creados, por turno) y Claude `Edit,Write` (+`Bash` en `full`) con
    `acceptEdits`; `supervised` y Chat siguen en solo lectura. Prompt: edita directo, `create_task` solo si se pide.
    Tests: 4 nuevos (rojo antes), 85/85; `tsc` 0; `docs/done/evidence/NORTE.2.3/gates.json`. Falta: gate en vivo
    (ensayo 2 de NORTE.2.1). Spec: `docs/specs/NORTE.2.3.md`.
    Ejecutado por: gpt-6.1-sol (criterio) · revisó el cerebro (claude-opus-5-5)
  - [ ] **NORTE.2.6 — Sin tope de reloj; vigilar inactividad.** (Carlos, 12-10: "un límite de tiempo es jugar CONTRA
    el agente") Quitar todo tope total sobre trabajo de agente (chat, tareas, app-server de Codex, CLI genérico,
    OpenCode server; inventario en `/tmp/n26-leer.log`, rehacer si se perdió). Inactividad = sin eventos del agente,
    sin contar un comando abierto. Decidido (Carlos, 12-10, "5 min es mucho"): **aviso a los 90 s** sin eventos,
    **recuperación a los 5 min** (terminar el proceso y reintentar una vez en la misma sesión con "continúa donde
    quedaste"; si vuelve a colgarse, detenido con el motivo a la vista). Un comando abierto no cuenta: se muestra
    "comando en curso".
    12-10: el ejecutor paró 3 veces por huecos del spec; `analizar` halló 12 más. Se entrega en dos: 2.6a (este,
    spec `docs/specs/NORTE.2.6.md`) quita topes, avisa a 90 s y **detiene** a 5 min con motivo; el reintento va en 2.6b.
    5 paradas del ejecutor sin editar (criterio ×4, criterio-alt ×1), cada una por un caso no cubierto: la plantilla
    de `delegate` ("si debes decidir algo que el spec no cubre, para") prevalece sobre la regla de ambigüedad del
    spec. No bloquea NORTE.2 (2.5 da 30 min al turno que edita). Pendiente de Carlos: cómo seguir.
  - [x] **NORTE.2.14 — Un solo servidor por proyecto; el Browser no lo arranca solo.** (Carlos, 12-10: "al abrir el
    browser levanta el servidor; lo normal es un botón"; en el ensayo 6 quedaron 4 pestañas de terminal.) Referentes
    (INS-2026-038; investigación `delegate investigar` + docs leídas 12-10): Claude Code Desktop define el servidor
    como configuración con nombre (`.claude/launch.json`), lo inicia el agente o el usuario desde un menú "Dev
    servers" del Browser, se adjunta uno vivo por URL y `autoPort` resuelve el puerto; Replit usa botón Run + `.replit`;
    ningún referente documentado lo arranca por abrir el preview. Orca: sus docs no lo cubren (no verificado).
    Plan (GO pendiente):
    1. Browser sin auto-arranque: servidor vivo → se muestra; si no, botón Start con el comando detectado, y
       Start/Stop en el encabezado (`DevPreviewPanel.tsx`).
    2. Un solo servidor por proyecto, identificado por nombre (`dev`), no por el texto del comando: agente y botón
       arrancan el mismo; arrancarlo de nuevo lo reemplaza en la misma pestaña (`dev-processes.ts`).
    3. `run_in_terminal` del agente pasa a ser solo para el servidor (nombre y descripción de la herramienta); los
       comandos de una vez (install, build, test) el agente ya los corre con su propio shell, plegados en el hilo.
    Fuera: varios servidores (frontend + API), `autoPort`, archivo de configuración propio. Se miden en vivo con
    Carlos antes de sumarlos.
    Hecho (GO Carlos 12-10): `dev-processes.ts` un proceso por proyecto, reemplazo en la misma entrada (generation,
    arranques en serie, Stop espera el reemplazo, fallo de arranque no deja `code: null`); `describeDevStart` avisa
    "Replaced by"; `DevPreviewPanel.tsx` sin POST al abrir, Start (centro o línea de estado), sigue al servidor
    nuevo; `OpenCodeTerminal.tsx` evento `start`; `App.tsx` re-etiqueta; `run_in_terminal` solo servidor en modo
    edición (`chat-context.ts`; el chat de solo lectura de Claude no cambia). Tests NORTE.2.14 rojos sin el arreglo.
    qa (gpt-6.1-sol): 7 defectos, corregidos con test cada uno de los de backend y el de seguimiento del Browser.
    Gate en vivo: `docs/done/evidence/NORTE.2.14/live.json` (sin auto-arranque, Start, reemplazo en la misma
    pestaña, Browser en el servidor nuevo; capturas miradas). Sin delegación (plantilla de `delegate` en decisión).
    Ejecutado por: claude-opus-5-5 · revisión qa (gpt-6.1-sol): 7 defectos, corregidos
  - [ ] **NORTE.2.6b — Reintento único tras 5 min de inactividad.** Después de 2.6a. Spec base con contratos
    verificados y 5 huecos por cerrar antes de delegar: `docs/specs/NORTE.2.6b.md`.
  - [x] **NORTE.2.7 — Enter con un adjunto subiendo se pierde (causa de USO.82).** (ensayo 3, fase B)
    Enter o Send con subida en curso o modelos cargando deja fila "Pending" (X cancela; se cancela al cambiar de
    hilo) y sale al quedar listo, a la cola si el turno sigue (`sendMustWait`, reemplaza el ref de CI.25). El
    ensayo acepta Queued/Pending como envío. Test `NORTE.2.7` en `AgentComposer.test.ts`. Gate en vivo: subida
    retenida, 0 POST durante la subida, POST con `fileIds` al terminar; si la subida falla, 0 POST y borrador
    intacto (hallazgo de `qa`), `docs/done/evidence/NORTE.2.7-live.json`.
  - [x] **NORTE.2.8 — La tarea no parte de lo hecho en Dev.** (ensayo 3, fase C) El worktree sale de HEAD
    (`sandbox.ts:213`); lo editado en Dev sin commitear queda fuera (`harness.ts:268`) → "no changes" ×2 y paused.
    La regla "árbol sucio = pending + Commit & Run" solo se aplica en modo manual (`chat.ts:1581`). Decidido (Carlos,
    12-10, opción a): la tarea parte de lo que se ve en Dev — foto del estado actual (incluidos archivos sin commitear,
    p. ej. `git stash create` + no rastreados) como base del worktree, sin commitear en la rama del usuario. Reemplaza
    la regla de NEXT "Árbol sucio = pending + Commit & Run".
    Al aceptar (Carlos, 12-10): si partió de una foto, sus cambios se aplican sin commit sobre el árbol del usuario;
    de HEAD limpio, como hoy. Hecho: foto con índice temporal (`commit-tree`, sin tocar índice ni rama
    del usuario) como fork point; al aceptar, `git apply --3way` del diff foto→tarea; conflicto conserva rama y
    worktree. 5 tests en `sandbox-setup.test.ts` (rojos antes). Sin commit no hay "Undo" en la tarjeta. Gate en vivo:
    fase C del ensayo 4. Evidencia: `docs/done/evidence/NORTE.2.8-live.json`.
  - [x] **NORTE.2.9 — verify-web sirve un Vite sin script `build` como estático** (`src/verify/web.ts:49,54`) → JSX
    crudo, página vacía. Hecho: sin script `build` y con `vite`, compila con `node_modules/.bin/vite build --outDir
    dist` (el `--outDir` fija dónde busca `outputDir()`, hallazgo de `qa`). Test `NORTE.2.9` en `web.test.ts`. Gate en
    vivo: el Vite del ensayo 3 pasa con la página real, también con `build.outDir` propio,
    `docs/done/evidence/NORTE.2.9/live.log`. Fuera: con script `build` y `outDir` propio sigue sin encontrarse.
  - [x] **NORTE.2.10 — Herramientas del agente en Dev:** `run_in_terminal` falló "por falta de token del dashboard"
    (con token, como el arnés) y `preview_screenshot` devolvió una captura en blanco (ensayo 3, `A.png`).
    Causa: Codex lanza el servidor MCP con entorno mínimo; sin `ORCHESTOS_HOME`/`ORCHESTOS_DASHBOARD_TOKEN` leía otro
    token. Hecho: `env` explícito en las tres configuraciones MCP (`adapters.ts`); test `NORTE.2.10`. La captura en
    blanco era real: la página había caído (`lucide-react` sin `Instagram`); la siguiente salió bien. Gate en vivo:
    ensayo 4.
  Ensayo 4 (12-10, `docs/done/evidence/NORTE.2.1/ensayo-4.json`): A pasa en 2 min 31 s (envío en cola y
  `run_in_terminal` funcionan); B y C fallan:
  - [x] **NORTE.2.11 — Una terminal nueva le quita la pestaña al chat.** (fase C) Cada proceso nuevo abre su pestaña
    y la activa (`App.tsx:~770`, `setDevTabs`); el composer queda oculto y el usuario pierde el hilo. Lo obvio de un
    ADE: la pestaña nueva se abre sin robar el foco si la abrió el agente o el Browser. Hecho: `run_in_terminal`
    marca `origin: 'agent'`; solo lo del usuario activa su pestaña. Test en `dev-processes.test.ts`. Gate: ensayo 5.
  - [x] **NORTE.2.12 — Dos servidores del mismo proyecto.** El Browser arranca el script `dev` solo
    (`DevPreviewPanel.tsx:~410`, NORTE.2.2) y el agente también por `run_in_terminal` → 4 terminales y
    `vite:command-lock`. Además, el 5173 de otro proyecto del usuario (La Cosecha) respondió primero: el preview
    mostró otra web. Arreglo: un solo dueño del servidor por proyecto (si hay uno vivo, se reutiliza) y el preview
    no se conforma con un puerto que sirve otro proyecto. Hecho: lo que arranca el agente reemplaza al servidor del
    Browser; `run_in_terminal` espera hasta 15 s y responde la URL real impresa (o la salida si el comando murió),
    no "5173". Test `NORTE.2.12`. Gate: ensayo 5.
  - [x] **NORTE.2.13 — En B nada salió: subida y "Loading models…" colgadas.** (fase B) Con el turno A en curso, el
    feedback quedó en Pending con `element-1.png` subiendo y el composer en "Loading models…" más de 6 min; el
    servidor respondía bien (`/api/chat/cli-models` 0,4 s). Sospecha: fetch del navegador colgados (pool de
    conexiones u otra causa); diagnosticar con una reproducción acotada antes de tocar código.
    Ensayo 5 (12-10, `docs/done/evidence/NORTE.2.1/ensayo-5.json`, límites nuevos): A falla a los 15 min aunque el
    agente terminó en ~3 min — `run_in_terminal` respondió la URL real y su `preview_*` vio la web (2.10/2.12 bien).
    El panel Browser nunca mostró la página (`browserUrl: null`): su `POST /api/dev-processes` (auto-arranque,
    `DevPreviewPanel.tsx:~437`) quedó 786 s sin respuesta y el bucle del panel espera ahí; `/api/health` respondía en
    13 ms. Los GET "pendientes" desde t0 son de la carga anterior a la recarga del ensayo (ruido). Siguiente paso:
    reproducir solo ese POST (mismo comando que el agente, `npm install && npm run dev`, a la vez) y ver dónde se
    queda; y que el panel no bloquee su búsqueda de URL esperando ese POST.
    Causa (12-10, pasos del agente en la DB del ensayo 5): el POST no colgaba — Playwright no emite
    `requestfinished` si la página no lee el cuerpo. 20:58:54 el panel lanza `npm install && npm run dev`; 20:58:55
    el agente lanza `npm run dev`, que por 2.11 reemplaza (mata) al del panel; el panel ve su proceso muerto, dice
    "Dev server exited" y deja de mirar: nunca adopta el 5173 del agente. Hecho: el poll del panel
    (`DevPreviewPanel.tsx`) sigue cada 1 s y toma el último servidor vivo con URL, sea de quien sea; los 90 s solo
    avisan. Ensayo: request terminado = con respuesta; `inflight` se limpia tras el reload. Test `NORTE.2.13` en
    `DevPreviewPanel.test.tsx` (rojo sin el arreglo). Gate en vivo (carrera reproducida, iframe a los 7 s):
    `docs/done/evidence/NORTE.2.13/race-probe.log`. Ensayo 6 (12-10, `docs/done/evidence/NORTE.2.1/ensayo-6.json`):
    A 2 min 14 s, B 44 s, C 3 min 43 s (QA pass); capturas miradas: web en el Browser, cambio señalado aplicado.
    Visto y anotado: el agente deja 4 terminales de dev abiertas (install/dev repetidos) en las pestañas.
    Sin delegación: fix chico del cerebro. Ejecutado por: claude-opus-5-5 · revisión qa (gpt-6.1-sol): sin defectos
  Después de NORTE.2 (Carlos, 12-10): varios agentes en paralelo sin pisarse (`IDEAS.md` #56). Hoy corre una
  tarea a la vez; primero se cierran los pendientes de NORTE.2.
  - [ ] **NORTE.2.5 — Un turno de Dev que edita no se corta a los 2 min.** (ensayo 2, 12-10: turno de Codex muerto a
    los 121 s sin escribir nada) El tope de 120 s del chat (`handlers/chat.ts`) era para respuestas de texto. Hecho:
    `chatTurnTimeoutMs` (`src/chat/turn-timeout.ts`) da 30 min con `canEdit` (Stop corta antes), 120 s sin; `POST
    /api/chat` sin `idleTimeout` de 60 s (`server.ts`, qa P1). Test `turn-timeout.test.ts`. Falta: gate en vivo (ensayo 3).
    Sin delegación: fix chico del cerebro. Ejecutado por: claude-opus-5-5 · revisión qa (gpt-6.1-sol): 2 defectos, corregidos
  - [x] **NORTE.2.4 — Proyecto vacío nace con git.** Banner "not a git repository" en un proyecto vacío y visible
    aun con `.git` creado (lee el estado una vez). Choca con `src/projects/ensure.ts:5` ("registrar nunca implica
    inicializar"). GO de Carlos 2026-12-10.
    Hecho: `ensureProject` llama `ensureGitForEmptyProject` al registrar (solo carpetas con archivos de OrchestOS;
    sin identidad git no falla y queda el botón). Test `NORTE.2.4` en `projects-choose.test.ts` (rojo sin el arreglo).
    Gate en vivo: smoke del ensayo sin banner, `docs/done/evidence/NORTE.2.4/live.log`.
    Sin delegación: fix chico del cerebro. Ejecutado por: claude-opus-5-5 · revisión qa (gpt-6.1-sol): sin defectos

Orden de trabajo (Carlos, 2026-12-04). NORTE.1 da la cifra que ordena lo demás (intervenciones humanas por
corrida); cada fallo que muestre se abre aquí con su evidencia. USO.59 y USO.60 tienen el código hecho y se cierran
con la primera corrida de NORTE.1, que es su gate en vivo. De USO.70 se toma solo la fila que NORTE.1 toque.

- [x] **USO.83 — OrchestOS escribe sus archivos internos en el repo del usuario.** (prueba La Cosecha, 2026-12-04,
  fallo c) En `la-cosecha-orchestos` quedaron versionados `.orchestos/agent-home/claude/CLAUDE.md` y `settings.json`
  (commit `04e635b`). Causa: el agent-home se crea al abrir el chat, antes de que el proyecto sea repo; la exclusión
  vive en `.git/info/exclude` (`git-exclude.ts`) y no se puede escribir sin `.git`, así que el `git init && git add -A`
  posterior lo versionó. Arreglo: `ignoreSelf` deja un `.gitignore` con `*` dentro de `.orchestos/agent-home/`
  (`cli-registry.ts`) y `.orchestos/worktrees/` (`sandbox.ts`): quedan fuera aunque git llegue después. Test nuevo en
  `cli-registry.test.ts` (rojo sin el arreglo, verde con él); 4 asserts de "worktrees vacío" ajustados a
  `['.gitignore']`. `bun run test:coverage` 3462/0; `tsc` 0. Los commits `chore(tasks)` de `tasks.yaml` en la historia
  del usuario pasan a USO.83.1.
  Ejecutado por: claude-opus-5-5 (fix chico) + gpt-6-luna (mecanico, 4 asserts) · revisión qa (gpt-6.1-sol): sin defectos · Spec: docs/specs/USO.83.md
- [x] **USO.83.1 — Las tareas de OrchestOS salen del repo y de la historia del usuario.** (Carlos, 2026-12-04: "hagamos
  lo correcto") Hoy cada cambio de estado de una tarea escribe `tasks.yaml` en la raíz del proyecto del usuario y lo
  commitea (`chore(tasks): add …`, `… pending`; `commitTasksYaml` en `src/dashboard/handlers/tasks.ts:444,481,804,839`
  y `src/run/commit-tasks-yaml.ts:50`); en La Cosecha, 2 commits y un archivo de 177 líneas que el usuario no pidió.
  Lo correcto: el estado de las tareas vive en `.orchestos/` (excluido) o en la DB, y el árbol limpio no depende de
  commitearlo. Toca 22 archivos que leen `tasks.yaml`: plan corto (dónde vive, cómo lo ve el worktree, migración de
  proyectos existentes) y GO antes de código.
  Hecho 2026-12-05 (GO de Carlos): tareas en `.orchestos/tasks.yaml` (info/exclude), `tasksPath()` única ruta y
  resuelve el repo principal desde un worktree (memoizado por raíz); sin `commitTasksYaml`/`commitFinalTaskState`; el
  `tasks.yaml` de la raíz se copia una vez y no se toca. Flujo ui-gate `tasks.mjs` al día. `test:coverage` 3409/0.
  En vivo (`docs/done/evidence/USO.83.1-live.log`): legado copiado, crear y borrar sin commits, árbol limpio. Lanzar y
  cerrar con agente real: sin probar en vivo (NORTE.1 lo cubre).
  Ejecutado por: gpt-6.2-sol (criterio) y gpt-6-luna (mecanico, ui-gate); verificó Opus 5.5 · Spec: docs/specs/USO.83.1.md
- [x] **PROC.1 — El proceso no pesa más que el producto.** (revisión crítica, problema 4) Filas 13–21 de
  `docs/specs/PODA-1-medicion.md`: mutación fuera del árbol, nocturnas y review nocturno apagados (0 corridas válidas
  en 7 noches; 77 de 88 abortadas), DREAMING y `runs-summary.json` fuera, pre-commit con `tsc`, secretos y Biome (el
  resto pasa a aviso o sale), `item:close` simple. Cada trampa que se repita se vuelve check o se quita su causa;
  `NEXT.md` ≤ 60 líneas y sin "Trampas" (hecho el 2026-12-04). Se ejecuta por fila con GO de Carlos; no espera a
  NORTE.1 porque abarata cada ítem que sigue.
  Hecho 2026-12-04: fila 13 (GO de Carlos; mutación fuera: 24 configs, 31 scripts, shard, workflow, deps Stryker, aviso
  del startup-guard; vuelve con `git revert`), filas 14–15 (LaunchAgents de ui-gates y review descargados y
  `launchctl disable`; plists intactos). Fila 16 (2026-12-05): fuera del pre-commit `dreaming:export`, el script, `DREAMING.md` y
  `runs-summary.json`; la tarea programada `orchestos-dreaming` archivada el 2026-12-07 con GO de Carlos
  (`~/.claude/scheduled-tasks.archive/orchestos-dreaming-20261207`; vuelve moviendo la carpeta).
  Fila 17 (2026-12-05, GO de Carlos, `57ea6505`): el pre-commit bloquea solo por hooks, candado, `tsc`, secretos y
  Biome; plan-gate, live-gate y text-gate avisan; presupuestos a `lint`. `item:close` pasa a atajo
  opcional (`AGENTS.md`). Fila 19 (podar `scripts/ui-gate/`) va con NORTE.1.
  Sin delegación: reglas y docs; el código de cada fila lo ejecutaron Luna y Sol (ver sus commits).
- [x] **PODA.1 — Quitar el código que no sirve al norte y no tiene uso medido.** (revisión crítica, problema 6) Filas
  1–12 de `docs/specs/PODA-1-medicion.md`: borrar maqueta y archivos sin importador, `src/evals/`, PDF, OCR y 5 tablas
  vacías; congelar `src/analyze/`; `src/mcp/`, instincts, roadmaps y generadores se quedan. GO de Carlos por fila.
  Hecho: PODA.1a y fila 5 (2026-12-05, GO de Carlos): migración 47 quita `files`, `code_edges`, `context_chunks`,
  `orchestration_*` y `eval_trials`; copia de la DB real (1.194 runs) y DB nueva llegan a 47 sin ellas;
  `test:coverage` 3417/0. En vivo: dashboard reiniciado sobre la DB real en 47, `/api/usage` y `/api/setup` 200, sin
  "no such table" (`docs/done/evidence/PODA.1-fila5-live.log`).
  Ejecutado por: gpt-6.2-sol (criterio), verificó Opus 5.5 · Spec: docs/specs/PODA.1.md
- [x] **PODA.1a — Fuera maqueta, evals, PDF, OCR y archivos sin importador.** (filas 1–4, 6 y 7, GO de Carlos
  2026-12-04) −2.319 líneas; `pdfkit` y `tesseract.js` fuera. Una imagen para un modelo sin visión da el error que ya
  existía, sin OCR. Al borrar la maqueta cayó el test de dogfooding M.3: solo pasaba porque `orcaProjectData.ts`
  contenía el texto `createServer(`; el detector no reconocía `Bun.serve<T>(` del dashboard; patrón corregido en
  `roadmap-profile.ts:178` (fuera del spec, declarado). `test:coverage` 3436/1 (el de M.3, verde tras el arreglo);
  `tsc` 0; qa (gpt-6.1-sol): 1 línea olvidada en `types.ts`, corregida.
  Gate en vivo: navegador Playwright, `ui:gate smoke` 7/7 y `project-delete` 12/12, `docs/done/evidence/PODA.1a-live.json`
  Ejecutado por: gpt-6-luna (mecanico) + claude-opus-5-5 (detector, types.ts) · Spec: docs/specs/PODA.1a.md
- [x] **NORTE.1 — Prueba de punta a punta repetible: de un prompt a una web verificada.** **Retirado 2026-12-08
  (Carlos): lo reemplaza NORTE.2 (codo a codo); racha final 0/3.** Sin delegación: retiro por decisión de producto. (Carlos, 2026-12-04) Un
  script crea un proyecto limpio desde el commit `04e635b` de `la-cosecha-orchestos` (imágenes y `AGENTS.md`) con el
  prompt original (copia en `~/.orchestos/e2e/la-cosecha/prompt.txt`; el repo es público y el prompt es de un
  cliente), abre el dashboard con Playwright, manda el prompt por el composer y espera la tarea hasta `done` o
  `failed`. Guarda en JSON: intervenciones humanas (todo clic, comando o llamada a la API fuera del chat; el 12-04
  hubo 3: init de git, commit de la config y `POST /api/tasks/:id/run`), minutos, costo, intentos, veredicto de QA y
  capturas 390/1280 px de la web. La primera corrida es la línea base; cada fallo que muestre se abre en esta sección. Con su primera corrida verde, podar los flujos de `scripts/ui-gate/` que prueban pantallas
  congeladas (PROC.1 fila 19).
  Script listo 2026-12-05: `bun run norte` (`scripts/norte/run.mjs`, 15 tests); `--dry-run` verificado (sesión Dev del
  clon con el prompt pegado; limpia procesos). Ejecutado por: gpt-6.2-sol (criterio) · Spec: docs/specs/NORTE.1.md
  Línea base 1 (2026-12-05, `f06cae87`, `~/.orchestos/e2e/norte1/2026-12-05T16-15/`): **fail**, 22,9 min. La tarea del
  chat quedó `pending` y necesitó "Approve & Run" (USO.86); el agente trabajó 20 min y lo cortó el tope de tiempo
  (`exit 143`, `timedOut`) → `paused`, sin merge, sin `package.json` ni web (USO.85). Costo registrado 0,24 USD: solo
  el turno del chat; el run cortado no reporta costo.
  Corridas 3–5 (2026-12-05/06): 3 `pass` falso (NORTE.1.3), 4 fail por tope de NORTE (NORTE.1.4), 5 **pass válido
  1/3** (`2026-12-06T00-17`, `ede554b6`): 0 intervenciones, 28 min, 6,75 USD, QA `pass`, web sin imágenes rotas, sin
  respuestas ≥ 400 ni errores de consola, 0 procesos sobrantes. Sin verificar: secciones animadas por scroll (bandas
  en blanco y mockup vacío en la captura `fullPage`): VER.1. Corrida 6 (`2026-12-06T00-46`): `paused` a los 5,5 min
  por el límite de 5 h de la cuenta de Claude ("out of usage credits"); el producto pausó bien; no cuenta. Cada
  corrida gasta ~6,75 USD del mismo cupo que la sesión.
  Corrida 7 (`2026-12-07T14-19`, `2bef9845`): **pass 2/3** — 0 intervenciones, 27,9 min, 7,21 USD, 1 intento, QA
  `pass`, build ok, sin imágenes rotas, respuestas ≥ 400 ni errores de consola a 390 y 1280. Igual que la 5: bandas en
  blanco en la captura `fullPage` (arriba del hero y antes de "Conoce tu herramienta") y el móvil de WhatsApp vacío
  (VER.1.1 lo resuelve recorriendo; su `dist` queda para esa prueba). `leftovers: 4` (la 5 dio 0): la limpieza los
  mató y `pgrep` quedó vacío, pero NORTE no guardaba cuáles eran; ahora `result.leftover_commands` los lista.
  Corrida 8 (`2026-12-07T16-49`, `199796c2`): **fail, la racha vuelve a 0/3** — 0 intervenciones, 7,24 USD; el
  agente terminó la web a los 28 min (build y tests ok, capturas propias), pero la tarea quedó `paused` por timeout a
  los 48 min y nada llegó a la rama: USO.88.
  Corrida 9 (`2026-12-07T17-45`, `97592ee5`): **no cuenta** — el límite de 5 h de Claude la cortó a los 17 min
  (`paused`, "out of usage credits"); USO.88 sigue sin prueba en vivo.
  Corrida 10 (`2026-12-08T14-51`, `ba1eaed6`, primera con la config: Luna ejecuta): **fail** — 0 intervenciones,
  13,6 min, 0,14 USD. Intento 1 (13 min): Luna dejó todo en `App.tsx` sin las páginas declaradas → `output_missing`
  y reintento (comportamiento previsto). Al pasar al reintento el `task run` murió con `kill() failed: EPERM` en
  `killTree` (macOS da EPERM al grupo cuyos miembros ya son zombis) → `paused`. Arreglado: EPERM se trata como ESRCH
  (`src/run/process-tree.ts`, test rojo→verde; qa Codex sin defectos).
  Corrida 11 (`2026-12-08T15-13`, `7a8b2723`): **fail** — 0 intervenciones, 11,7 min, 0,97 USD; el arreglo de EPERM
  se vio en vivo (3 intentos sin caída). Luna: intento 1 sin páginas (`output_missing`); 2 y 3 los rechazó Sonnet por
  defectos reales (sin pin ni parallax de GSAP; el flag de reduced-motion se fija después del `useGSAP`) → `paused`
  por 3 intentos. Diagnóstico: una sola tarea con toda la web en el nivel mecánico; lo atacan MET.1.3 (nivel
  `judgment`) y MET.1.4 (partir). Correr NORTE otra vez antes de eso solo gasta cupo. Lectura de cupo al lanzar:
  7 días 25 % (71 % a las 09:51), sin explicar.
  **Hallazgo 2026-12-07 (Carlos): las corridas 1–9 no probaron el método de Carlos.** El clon arranca de `04e635b`
  (12-04 12:17), un minuto antes de `494caa5` (12-04 12:18), que agrega `orchestos.config.yaml` (ejecutor Codex ·
  gpt-6-luna, orquestador Opus 5.5, revisor Sonnet 5.5). Sin config y con `ORCHESTOS_HOME` temporal, rige USO.78 ("sin
  config, el agente del chat hace todo"): las 9 corridas ejecutaron con `claude -p --model claude-opus-5-5` (cada
  `dashboard.log`) y sin aviso (0 líneas de routing en el log). El spec de NORTE.1 lo escribió el cerebro: excluyó el
  commit de la config para no contarlo como intervención y no vio que con él se iba el routing. El cerebro leyó
  `executor_model: claude-opus-5-5` en 9 resultados y dio 2 `pass` sin compararlo con la config. **Las `pass` 5 y 7
  no valen para NORTE.1: racha 0/3.** El routing sí se respeta con config: en la DB real, La Cosecha del 12-04 la
  ejecutó gpt-6-luna (2 intentos, ~8,6 min, ~0,39 USD estimado, QA `pass` de claude-sonnet-5-5) y hay 55 corridas con
  gpt-6-luna desde el 11-22. Web de la corrida 8 (Opus) guardada en `~/.orchestos/e2e/norte1/2026-12-07T16-49/web/`
  (Carlos: "excelente, casi una copia de la original"). Arreglo: NORTE.1.5 y MET.1.
  **Cupo de Claude, 2026-12-07** (transcripts de `~/.claude/projects`, costo estimado; nada de claude.ai visible): la
  ventana 11:30–16:30 se agotó a las 13:03 con ~13,6 USD — NORTE 8 ~7,5 (55 %), NORTE 9 ~3,8 (28 %), cerebro ~1,9
  (14 %; 54 líneas de código). La ventana anterior gastó ~19,4 USD y llegó a 86 % con el mismo volumen de salida
  (278 k tokens): esta cayó entera en horario pico (5–11 AM PT = 8:00–14:00 Ecuador), donde Anthropic anunció en marzo
  de 2026 que el límite de 5 h se consume más rápido (vigencia sin confirmar). **Corrección de Carlos 2026-12-08**: el
  exceso vino de Opus escribiendo código, no del horario; el cerebro no escribe código y el horario no se mira (el
  bloqueo por pico de NORTE se quitó el 12-08). Una corrida con Opus de ejecutor (108
  turnos, 28 imágenes en contexto, contexto de 19 k → 215 k, 13,8 M tokens releídos) cuesta ~7 USD. El cerebro lanzó
  la 9 sin cupo comprobado, como la 6 → NORTE.1.5 lo vuelve check.
  Pasa con 0 intervenciones y la web funcionando (imágenes cargan, sin choques a 390 px). Corre a pedido, no en el
  pre-push ni de noche. Tres corridas seguidas en verde descongelan § "Congelados".
  2026-12-05: el script dejaba su temporal (7 carpetas, ~60 MB, borradas); ahora lo borra si pasa y, si falla, lo
  conserva en `result.temp_dir` para diagnosticar (así se halló la causa de USO.86). qa: un `rm` fallido ya no impide
  escribir `result.json`. Corrida 2 (`9a39b0d5`, 2026-12-05 19:56): fail — 0 intervenciones (USO.86 resuelto: la tarea
  arrancó sola), pero el agente pidió aprobación para su 2.º comando (`find imagenes …; node -v; npm -v`) a los 50 s,
  nadie respondió y el tope de inactividad lo cortó a los 22 min (USO.87). El script no veía aprobaciones pendientes:
  ahora aprueba las que llevan >2 min y las cuenta como intervención.
- [x] **USO.88 — Un servidor en segundo plano deja la tarea colgada hasta el timeout.** (NORTE.1 corrida 8) El
  agente dejó `vite preview` en un Bash de segundo plano; `claude -p` emite `result` pero no sale mientras ese hijo
  viva (probado: `result` a los 3 s, salida a los 50 s con un `sleep 45`; luego hace un 2.º turno). OrchestOS
  esperó 20 min sin salida → `timedOut` → `paused`, y descartó una web terminada. Arreglo: tras `result`, 60 s sin
  salida nueva → se cierra el árbol y la respuesta vale (`startRunTimers().settle`, `external.ts`); salida nueva
  (2.º turno) lo cancela. Codex/OpenCode: sin verificar si un hijo en segundo plano los retiene igual.
  Hecho 2026-12-07: tests nuevos de `run-timers` 2 rojos sin el arreglo, verdes con él; `test:coverage` 3427/0;
  `tsc` 0. qa (Codex) halló que un 2.º turno pegado al `result` en el mismo chunk no cancelaba el settle → `touch`
  por línea; su repro, verde. En vivo: **sin probar** (la corrida 9 murió por cupo antes del `result`).
  Ejecutado por: Opus 5.5; revisó gpt (qa)
- [x] **NORTE.1.5 — NORTE prueba la config real y no arranca sin cupo.** (hallazgo 2026-12-07, ver NORTE.1) Tres
  checks en `scripts/norte/run.mjs`, cada uno probado en rojo y verde: (1) el clon parte de un commit con
  `orchestos.config.yaml` (o se le copia la del proyecto); (2) `fail` si el modelo que ejecutó no es el del rol
  `executor` configurado o si hubo respaldo (`roles_json` del run contra la config); (3) no arranca si el cupo de 5 h
  tiene dato de más de ~15 min, falta o deja menos de ~60 %; dice el
  costo esperado. La fuente viva del cupo está por verificar: `~/.orchestos/claude-statusline/orchestos-usage.json`
  estaba parado desde las 09:49 aunque PROC.4 dice que la cuota llega por `refreshClaudeUsageLive`. Borra la advertencia
  de `NEXT.md` que reemplaza. Fix chico → cerebro + qa.
  Código 2026-12-08: clon desde `494caa5` (04e635b + config) y `fail` si falta la config; `roleMismatches` compara
  cada run de `/api/runs` (`provider`/`model`/`qaModel`) con los roles que lee `loadOrcheConfig` y falla sin runs;
  `quotaBlockers` refresca el cupo con `refreshClaudeUsageLive` (la fuente viva; el archivo solo se actualiza con un
  dashboard abierto) y bloquea sin dato, con dato de >15 min, <60 % de la ventana de 5 h (el bloqueo por pico se quitó el 12-08);
  imprime el costo esperado (mediana de corridas previas con el mismo ejecutor; hoy "no data": ninguna fue con Luna).
  `result.json` guarda `roles`, `executor_configured` y `executed`. Tests: 28 verdes; las corridas 1–9 (claude/opus
  contra codex/gpt-6-luna) dan `fail`. En vivo 08:45: `bun run norte` → "Peak hours (5–11 AM PT); use --force",
  exit 1; `--dry-run` → "Executor: codex/gpt-6-luna", clon con `orchestos.config.yaml`, orquestador Opus 5.5 medium
  en la captura. qa (Codex): 3 hallazgos con contraprueba (runs vacíos pasaban, timestamp de la ventana de 5 h,
  mediana par) → corregidos y en los tests. El cupo semanal (28 % libre el 12-08) se imprime, no bloquea.
  Ejecutado por: Opus 5.5; revisó gpt (qa)
- [x] **MET.1 — OrchestOS replica el método de Carlos: sus reglas son checks, no texto.** (Carlos, 2026-12-07:
  "se suponía que OrchestOS iba a replicar nuestra manera de trabajar pero corrigiendo nuestras mismas fallas") Método:
  Opus orquesta y parte el trabajo; Sol hace QA (otro proveedor que quien escribió); Luna lo mecánico, Sonnet si pide
  más rigor de código o pensamiento. OrchestOS hoy copia los 4 roles (los recomendó Claude, GO 2026-09-24), no las
  reglas. Huecos verificados en código el 12-07:
  (a) **respaldo silencioso**: sin rol `executor`, ejecuta el agente del chat sin una línea en tarea ni hilo; el aviso
  "All roles: chat agent" vive solo en Settings › Model routing y la tarjeta Solo/Team (USO.78);
  (b) **nadie compara lo que corrió con lo configurado**: `roles_json` se guarda por run (`src/run/harness.ts:535`)
  pero ningún check lo contrasta con `orchestos.config.yaml`;
  (c) **ejecutor único**: un rol `executor` (`src/config/schema.ts:15`); `create_task` no lleva nivel ni modelo
  (`src/mcp/server.ts:145`); `taskAgentRules` elige por ruta o skill, no por dificultad;
  (d) **QA de otro proveedor no se exige**: solo avisa si el revisor es el mismo *modelo* (`reviewer-same-as-executor`,
  `src/dashboard/handlers/config.ts:93`); la config de La Cosecha tiene Sonnet de revisor, no Sol;
  (e) **el orquestador no parte el trabajo**: en NORTE 8 creó una sola tarea con toda la web.
  Principio: ningún LLM elige quién ejecuta (hoy ya es así: el harness elige); el código verifica en cada run que
  lo ejecutado coincide con lo configurado y lo dice. Antes de código: plan corto con GO de Carlos (toca orquestador,
  `create_task`, routing, revisor y UI) y decisión de § "Decisiones pendientes" (niveles). Referencias de otros ADE:
  `docs/specs/MET.1-referencias.md` — lo habitual sin config es heredar el modelo en silencio; tres ideas con fuente:
  rol sin modelo disponible = no arranca y el respaldo solo si se declara (Factory, Claude Code `fallbackModel`);
  recibo por paso con modelo `solicitado` y `efectivo` visible en la tarjeta (Orca `launch.requested/effective`,
  Cursor); el orquestador elige un nivel, no un modelo (Factory; Orca #19109 pasa `--model` solo si el usuario lo
  nombró). Ninguno impone QA de otro proveedor: hay que hacerlo con un check propio.
  **GO de Carlos 2026-12-08**: lo ejecutado distinto de lo configurado **avisa, no bloquea** (respeta USO.78 y
  libertad con verificación); nivel del ejecutor = **dos niveles del rol Executor** (`mecanico` → Luna, `criterio` →
  Sonnet), el orquestador elige el nivel en `create_task`, nunca el modelo. Cerrado al cerrar sus cuatro hijos.
  Sin delegación: padre, se cierra con sus hijos. Orden:
- [x] **MET.1.1 — Recibo por tarea: configurado contra ejecutado.** (a)+(b) El run guarda el modelo pedido por la
  config y el efectivo; si difieren o ejecutó el agente del chat por falta de rol, una línea en la tarjeta de la
  tarea y en el hilo. Sin bloquear.
  Código 2026-12-08: `roles_json` guarda el ejecutor efectivo con `source` (`config`/`task`/`chat-agent`/`override`)
  y `configured`; `executorNote` (`task-report.ts`) da `no-executor-role` o `mismatch`; la tarjeta pinta "No
  Executor role" o "Configured <modelo>" en cualquier estado (el modelo ejecutado ya está en la línea de estado; si
  falta, la línea lo nombra). Hallazgo en vivo del cerebro: la tarea del chat llega con `executor_model` del chat
  (`chatAgentTaskFields`, `chat.ts:233`) y se leía como `task` → cuenta como `chat-agent` si coincide con
  `chat_origin`. qa (Codex): 2 hallazgos con contraprueba (regla de proyecto marcada como respaldo; respaldo sin
  modelo no nombraba al ejecutor) → corregidos con test. Gates: `tsc` 0, lint 0, `test:coverage` 3447/0. En vivo
  (HOME temporal, proyecto sin config, tarea por chat): tarjeta "Done claude/claude-opus-5-5 · No Executor role";
  ~0,40 USD en 3 corridas.
  Ejecutado por: gpt-6.1-sol (criterio) + Opus 5.5 (arreglos); revisó gpt (qa)
- [x] **MET.1.2 — QA de otro proveedor, visible.** (d) Revisor del mismo proveedor que el ejecutor → se ve en la
  tarjeta (hoy solo avisa si es el mismo modelo).
  Código 2026-12-08: `reviewNote` agrega `sameProvider` (mismo agente CLI, distinto modelo; no `api`); la tarjeta
  dice "Reviewed by <X> · same provider". En vivo (HOME temporal, config Haiku ejecutor + Sonnet revisor): "Done
  claude/claude-haiku-5-5 · Reviewed by Claude Code · same provider" y sin aviso de ejecutor (coincide). Esa prueba
  destapó que NORTE.1.5 comparaba también el turno del chat (run sin tarea) con el executor → `roleMismatches`
  filtra runs sin `taskId`, test rojo→verde. qa (Codex): sin defectos. Gates: `tsc` 0, lint 0, `test:coverage`
  3447/0.
  Sin delegación: fix chico (4 archivos, pocas líneas, tests que lo prueban).
  Ejecutado por: Opus 5.5; revisó gpt (qa)
- [x] **MET.1.3 — Dos niveles del Executor.** (c) `roles.executor` con `mecanico`/`criterio`; `create_task` lleva
  `level`; el harness elige el modelo por nivel; Settings › Model routing los muestra.
  Código 2026-12-08: niveles `mechanical` (= `roles.executor`) y `judgment` (rol nuevo `executor_judgment` en
  `ROLE_NAMES`); `create_task.level` → `task.executor_level`; `autoRoute` usa el rol del nivel y, sin
  `executor_judgment`, corre el mecánico con `levelFallback` → tarjeta "No Judgment level" (sin rol Executor manda
  "No Executor role"). Una regla de proyecto que fija otro CLI gana sobre el nivel (conflicto que destapó el
  ejecutor; arreglo del cerebro con test). NORTE acepta runs de cualquiera de los dos niveles. Gates: `tsc` 0, lint
  0, `test:coverage` 3461/0. En vivo (HOME temporal, Haiku mecánico + Sonnet judgment, orquestador Sonnet, ~0,3 USD):
  tarea judgment → `claude-sonnet-5-5`, `level: judgment`, sin aviso; sin `executor_judgment` → `claude-haiku-5-5`,
  `levelFallback`, tarjeta "Done claude/claude-haiku-5-5 · No Judgment level"; Model routing muestra "Executor ·
  Mechanical" y "Executor · Judgment". Evidencia: `docs/done/evidence/MET.1.3/`.
  Deuda vista (previa, no de MET.1.3): la columna Agent de Settings › Tasks resuelve con la config actual
  (`src/dashboard/handlers/tasks.ts:171`), así que una tarea `done` muestra el modelo de hoy, no el que la ejecutó.
  Ejecutado por: gpt-6.1-sol (criterio) + Opus 5.5 (arreglos y prueba en vivo); revisó el cerebro (diff de criterio)
- [x] **MET.1.4 — El orquestador parte el trabajo.** (e) Una web de La Cosecha = varias tareas con nivel, no una.
  Código 2026-12-08: las llamadas a `create_task` de un turno forman una cadena en el orden en que se llamaron (tope
  8; `chat-<turn>`, `-2`, `-3`… con `depends_on` a la anterior); se lanza la primera y `reconcileRow` lanza la
  siguiente al quedar `done` si la tarea vino de una sesión y el modo no es manual (`nextChainedTask`). El prompt pide
  partir (una tarea por sección o asunto). NORTE no cuenta como intervención una tarea que espera su dependencia y da
  por terminada una cadena cortada, también en forma transitiva (A falla → C cuenta; arreglo del cerebro, test
  rojo→verde). Gates: `tsc` 0, lint 0, `test:coverage` 3471/0. En vivo (HOME temporal, Sonnet orquestador, Haiku
  ejecutor, ~0,1 USD): 3 tareas encadenadas, lanzamientos sin solaparse (cada uno arranca 2 ms después del cierre
  del anterior), 3 commits en `main`, reporte de cada una en el hilo. Evidencia: `docs/done/evidence/MET.1.4/`.
  Visto, sin abrir ítem: el panel Files no mostraba `a/b/c.txt` en la captura (sin refrescar).
  Ejecutado por: gpt-6.1-sol (criterio) + Opus 5.5 (arreglo NORTE); revisó Opus (diff de criterio)
- [x] **NORTE.1.4 — NORTE espera lo que permite el producto y no deja nada corriendo.** (corrida 4, 2026-12-05,
  `~/.orchestos/e2e/norte1/2026-12-05T22-34/`) El ejecutor trabajó los 90 min (128 llamadas, activo hasta el final) y
  el tope de NORTE (90 min) lo cortó; el producto permite 2 h (`MAX_RUN_MS`). Al cerrar, NORTE paró el dashboard pero
  no el `task run` desacoplado (sobrevive a un reinicio por diseño): `claude -p` siguió 1 h 31 min gastando cupo hasta
  que el cerebro lo mató. Arreglo: espera 130 min y `killLeftovers` mata todo proceso con la ruta temporal única.
  Spec: docs/specs/NORTE.1.4.md
  Código 2026-12-05: `killLeftovers` (pgrep/pkill por la ruta temporal, TERM y luego KILL) en `cleanup`; espera 130
  min. `test:coverage` 3434/0; qa sin defectos. Gate en vivo: corrida 5 (`~/.orchestos/e2e/norte1/2026-12-06T00-17/`)
  `leftovers: 0` y `pgrep -f orchestos-norte-` vacío al terminar.
  Ejecutado por: gpt-6-luna (mecanico); verificó Opus 5.5
- [x] **NORTE.1.3 — El verde de NORTE mira la web y la conserva.** (corrida 3, 2026-12-05,
  `~/.orchestos/e2e/norte1/2026-12-05T21-58/`) Primer `pass`: 0 intervenciones, 26 min, 5,74 USD, QA `pass`. Pero
  `web-1280.png` muestra 4 de 6 tarjetas de producto vacías, fotos de "Somos La Cosecha" y mapa en blanco y dos franjas
  vacías; `verdictFor` (`scripts/norte/run.mjs:25`) no mira la web y el `pass` borró el proyecto, así que no se sabe
  si faltan archivos o no cargaron. Arreglo: recorrer la página y contar imágenes rotas, respuestas ≥ 400 y errores de
  consola por ancho; cualquiera falla el veredicto; copiar `dist/` a la carpeta de la corrida. Independiente del
  verificador del producto (VER.1): el instrumento no comparte código con lo que mide. La corrida 3 no cuenta como
  verde. Spec: docs/specs/NORTE.1.3.md
  Hecho 2026-12-05 (`eddc7c74`): `test:coverage` 3431/0; qa sin defectos. En vivo, la misma lógica sobre la web que
  construyó la corrida 4 (`docs/done/evidence/NORTE.1.3-probe.log`): 27 imágenes, 15 diferidas; 5 sin cargar antes del recorrido
  y 0 después; 0 respuestas ≥ 400; 0 errores de consola. Los blancos de la corrida 3 son, con toda probabilidad,
  imágenes diferidas que la captura sin recorrido no cargó (su proyecto ya no existe para confirmarlo).
  Ejecutado por: gpt-6-luna (mecanico); verificó Opus 5.5
- [x] **NORTE.1.2 — `approvalSince` conserva tiempos viejos (qa).** Hecho 2026-12-05: se limpian las entradas sin
  aprobación pendiente; `run.test.ts` 15/0. Ejecutado por: mecanico; verificó Opus 5.5
- [x] **USO.87 — En Auto-edit, cada comando del agente espera aprobación.** (NORTE.1 corrida 2) `decideApproval`
  (`src/run/approvals.ts:39-53`) aprueba solo ediciones y comandos `readOnly`; cualquier otro comando dentro del
  proyecto (`npm install`, build, tests) pide aprobación y el agente queda inmóvil hasta que alguien la da. Choca con
  la esencia (`AGENTS.md:11`: "corre build/tests e itera"); el mapa USO.70 fila 25 dejó la aprobación con "pausa
  visible", sin decidir qué pide el modo por defecto. GO de Carlos (2026-12-05) a la recomendación: Auto-edit aprueba también los
  comandos dentro del worktree de la tarea (el trabajo se mergea tras QA y es reversible); fuera del proyecto,
  `git push`/publicar y rutas protegidas siguen pidiendo aprobación. Spec listo: `docs/specs/USO.87.md`.
  Hecho 2026-12-05: `isIrreversibleCommand` (push, publish, `gh pr merge`/release/repo delete, deploy `--prod`) y
  Auto-edit aprueba el resto de comandos dentro del proyecto; texto del modo "Edits and runs commands; asks before
  publishing". `tsc` 0; `test:coverage` 3426/0. Gate en vivo: NORTE.1 corrida 3.
  Ejecutado por: gpt-6-luna (mecanico); qa (gpt-6.1-sol): sin defectos; verificó Opus 5.5 · Spec: docs/specs/USO.87.md
- [x] **GOV.4.1 — El aviso de /cut sale solo por contexto, no por turnos.** (Carlos, 2026-12-05: "deberías avisarme
  con un 25 % de contexto, no antes") El hook avisó a 80 turnos con 16 % de contexto. Quitar `warnOnTurns` de
  `.claude/hooks/context-budget.js` y sus tests; queda el aviso por tokens (250 K = 25 % de 1M).
  Hecho 2026-12-05: −138 líneas; `context-budget.test.ts` 1/0.
  Ejecutado por: gpt-6-luna (mecanico); verificó Opus 5.5 · Spec: docs/specs/GOV.4.1.md
- [x] **USO.85 — Un tope de 20 min de reloj corta a un agente que sigue trabajando.** (NORTE.1, línea base 1) El
  ejecutor de Claude (`src/run/executors/external.ts:87`, igual Codex `codex.ts:68`) mata el proceso a los 20 min
  aunque emita salida; la tarea queda `paused` y el trabajo, en el worktree. Una web completa no cabe. GO de Carlos
  (2026-12-05): `external.timeoutMs` (20 min) cuenta minutos sin salida; techo fijo de 2 h de reloj
  (`docs/specs/USO.85.md`).
  Hecho 2026-12-05: `src/run/executors/run-timers.ts` (cada chunk de stdout reinicia el tope; `MAX_RUN_MS` 2 h) en
  Claude, Codex y OpenCode; mensaje "no output for …" o "… total". Tests 77/0; `test:coverage` 3425/0. En vivo: próxima
  `bun run norte`. Ejecutado por: mecanico; revisó qa (Codex: sin defectos); verificó Opus 5.5

- [x] **USO.86 — La tarea creada desde el chat queda `pending` y pide "Approve & Run".** (NORTE.1, línea base 1; ya
  visto el 12-04) Diagnosticar si el agente no llamó `run_task` o si la política de aprobación la retuvo
  (`chat.ts:1555-1572`, `tasks.ts:624-687`) y arreglar la causa: con Auto-edit, pedir el run basta.
  Hecho 2026-12-05: causa = la tarea tenía `AGENTS.md` (ya existente) en `output` y `chat.ts` retenía toda tarea que
  tocara un archivo existente (decisión del 2026-09-04, superada por "libertad con verificación" del 12-01: el run va
  en worktree y se mergea tras QA). Ahora solo retiene `permissionMode: manual`, en la creación y en `run_task`; el
  prompt del chat ya no anuncia esa espera (hallazgo de qa). Tests 40/0, rojo sin el fix. En vivo: próxima `bun run norte`.
  Ejecutado por: mecanico (3 rondas, 1 por spec incompleto); revisó qa (Codex); verificó Opus 5.5
- [x] **USO.86.1 — CI rojo tras USO.86.** (CI `47548387601`) 5 tests de `chat-r5-reliability.test.ts` contaban con la
  retención por archivo existente; ahora lanzan un run real y su stdout rompe el JSON. Fixture a `permissionMode: manual`.
  Hecho 2026-12-05: `test:coverage` local 3425/0 (antes 3420/5, mismos 5 que CI). Causa del hueco: USO.86 se subió
  corriendo solo los tests de los archivos tocados. Ejecutado por: mecanico; verificó Opus 5.5
- [x] **PROC.2 — Los tests sirven al producto, no al revés.** (Carlos, 2026-12-05: "¿hacer demasiados test o mutations
  está sobrecargando el sistema?… go con esto") Medido hoy: 360 de 767 archivos TS son test (47 %); T3 Code 22 %
  (6.431/28.781), Orca 11 % (4.334/38.832). Ambos corren en su pre-commit solo `lint-staged`/`vp staged`, sin
  mutación; lo pesado va en CI (Orca ~57 workflows con e2e). Esta semana los fallos reales los encontraron NORTE.1
  (USO.85, USO.86) y la revisión qa (prompt de USO.86); la suite unitaria ninguno: su único rojo (USO.86.1) fue un
  fixture atado al comportamiento viejo. Con la suite verde, QA aprobó La Cosecha sin imágenes. El fix de USO.86
  (15 líneas) costó 3 rondas de delegación: el cerebro escribió con Bash, el hook lo negó sin decir que `Edit` ≤20
  líneas sí pasa. Decisión:
  1. CI (`tsc` + lint + `test:coverage`, ~3,5 min) es la puerta; rojo se arregla hacia adelante.
  2. El peso de la verificación pasa a NORTE.1 (prompt → web → capturas).
  3. Test roto por un cambio de comportamiento intencional que no protegía nada: se borra o se reescribe, no se parchea.
  4. Umbrales de cobertura congelados (no suben); se bajan solo si un borrado del punto 3 lo exige.
  5. Mutación, nocturnas y review nocturno siguen fuera hasta NORTE.1 3/3; vuelven solo si se escapa un fallo real.
  6. Fuera el aviso de ui-gates nocturnos del startup-guard y el rechazo por Bash del hook dice cómo hacer un fix chico
     (`docs/specs/PROC.2.md`).
  Hecho 2026-12-05: reglas en `AGENTS.md` § Gates y tests, `CLAUDE.md`, `CONTEXT.md` y `check-coverage.ts`; fuera
  `scripts/nightly-pause.json` (sin lectores). Hooks: 45/0, test nuevo rojo sin el cambio; `test:coverage` 3421/0.
  Ejecutado por: mecanico (hooks), Opus 5.5 (reglas); revisó qa (Codex: hooks conformes); verificó Opus 5.5
  Peso de arranque (Carlos, 12-05: "mira por qué Claude pesa 9,7k tokens"): 21.684 → 16.960 caracteres (~9,8k → 7,7k
  tokens; el guard ya no avisa). Mismas reglas sin historia: `rules.md` global 9.701 → 7.138 (historia en
  `method/detail/historia.md` del vault), `CLAUDE.md` 4.112 → 3.345 (historia en `docs/done/claude-md-historia.md`),
  `MEMORY.md` 7.871 → 6.477 (6 memorias a `archive/`: repetían reglas escritas o estaban viejas, p. ej. "nunca
  `--no-verify`").
- [x] **USO.89 — Un CLI roto se muestra como `ENOEXEC` crudo.** (Carlos, 12-10, Design Feedback) `~/.local/bin/claude`
  apunta a un `claude.exe` que es un script de una línea sin shebang ("claude native binary not installed": el
  postinstall de npm no corrió) → `posix_spawn` da `ENOEXEC` y la UI lo muestra tal cual. La sonda de proveedores
  debe ejecutar el binario y, si no arranca, mostrar "Claude CLI no instalado correctamente" con la acción para
  repararlo (reinstalar), para cualquier CLI.
  Hecho 13-12: la sonda `--version` distingue "no arranca" (`ENOEXEC`/`EACCES` al lanzar) de un fallo cualquiera y
  marca `broken`; Settings → Providers muestra "Not installed correctly" + "Reinstall" (mismo endpoint de update:
  npm reinstala y corre el postinstall). `spawnCli` (ejecutores Claude/Codex/OpenCode), el catálogo de modelos y
  `codex-app-server` traducen el error a "<cli> is not installed correctly… Reinstall it in Settings → Providers";
  `spawnTree` queda neutro (un script del proyecto sin permiso conserva su error). En vivo: dashboard aislado con un
  `claude` sin shebang primero en PATH → `/api/providers` broken y fila capturada
  (`docs/done/evidence/USO.89-live.json`). Tests con spawn real; `test:fast` 3662/3662. QA Opus
  5.5: 3 hallazgos (traducción global, catálogo y app-server crudos) corregidos. Sin probar: Windows.
- [x] **USO.90 — Proyectos muertos de tests: no crearlos y mostrarlos en Storage (macOS y Windows).** (Carlos,
  12-11, GO) Medido 12-11: `$TMPDIR` con 16 775 entradas (2,5 GB, 7 473 con más de 7 días); los mayores son
  `writer-lock-*` (5 753, `scripts/writer-lock.test.ts:11`) y `orchestos-plan-gate-*` (3 729,
  `scripts/plan-gate.test.ts:29`). T3/Paseo los ofrecen como proyectos porque leen el historial de los CLI:
  1 070 carpetas `~/.claude/projects/-private-var-folders-*` (124 MB) y 124 sesiones de Codex con `cwd` en
  `/var/folders`. Todo con `os.tmpdir()` y `path` (en Windows `%TEMP%`, rutas sin distinguir mayúsculas,
  `rmSync` con reintentos; lo bloqueado se reporta "en uso").
  - [x] **USO.90.1 — Los tests no dejan restos.** Arreglar cada test que deja carpetas (medido con la suite en un
    `TMPDIR` vacío) y un check en `test:coverage`: corre la suite con `TMPDIR`/`TEMP`/`TMP` propio y falla si queda
    algo. Probado en rojo y verde; corre también en `windows-smoke`.
    Hecho 12-11: 10 tests limpian sus temporales; el preload de tests borraba su home con `process.on('exit')`,
    que Bun no dispara → `afterAll` global; `test:coverage` corre la suite con `TMPDIR`/`TEMP`/`TMP` propio y falla
    si queda algo (excepto cachés de Bun `.bun-<uid>-<hash>.*`, `node-compile-cache`, `opencode`, `xcrun_db`).
    Rojo: test sonda `leak-*` → `temp leak: … leak-0VT6oT`, exit 1. Verde: `test:coverage` 3584/0, sin restos,
    351 s; lint ok. Windows: `plan-gate.test.ts` sale del directorio antes de borrarlo; `windows-smoke` corre
    `bun test` sin el check (pendiente correrlo allá con `test:coverage`).
    Ejecutado por: mecanico (tests y check); Opus 5.5 (preload, allowlist, chdir); revisó qa (4 hallazgos, 3
    corregidos; el 4.º, fallo de gpg en un fixture, descartado por borde).
  - [x] **USO.90.2 — Storage: "Proyectos huérfanos".** Sesiones de Claude/Codex cuyo `cwd` (leído del `.jsonl`, no
    del nombre de la carpeta) ya no existe o cae dentro de `os.tmpdir()`, y restos de OrchestOS en `os.tmpdir()`;
    preseleccionados. Gate en vivo: dashboard real, captura.
    Hecho 12-11: Claude y Codex separan "Test projects" (`cwd` en `os.tmpdir()`, `/tmp` o `/private/tmp`;
    preseleccionado) de "Missing folders" (`cwd` inexistente fuera de temp: historial real de proyectos movidos,
    p. ej. `~/Documents/projects/orchestos`; no preseleccionado). Temp: "OrchestOS leftovers" por prefijo, más de 1 día,
    carpetas vacías incluidas. Borrado: chmod + reintento, `EBUSY` → "N in use"; nombres protegidos sin distinguir
    mayúsculas (Windows). Tests `src/storage` 16/0; `test:fast` 3591/0; lint ok. qa: 5 hallazgos, 3 corregidos
    (mayúsculas, `/tmp` enlazado, padre que no se puede borrar aborta el lote); 2 descartados (cwd mixto en una
    carpeta de Claude, que no ocurre porque la carpeta sale del cwd; carrera de rename con rmdir de carpeta vacía).
    Gate en vivo: navegador (Playwright), Settings → Storage antes y después; capturas locales `docs/done/evidence/USO.90/`.
    Ejecutado por: criterio (escáner) + Opus 5.5 (separación test/missing, carpetas vacías, fixes de qa).
  - [x] **USO.90.3 — Los gates en vivo borran sus sesiones.** Al terminar, `gate:evidence` y `scripts/norte/run.mjs`
    borran las sesiones de CLI con `cwd` dentro de su temporal (mismo escáner que USO.90.2). HOME temporal
    descartado: Claude y Codex perderían la sesión iniciada.
    Hecho 12-11: `removeSessionsUnder(dir)` (`src/storage/transcripts.ts`) borra las sesiones de Claude/Codex con
    `cwd` dentro del temporal del gate, incluidas las recién escritas (sus CLI ya terminaron); la memoria y los
    nombres protegidos se conservan. Lo llaman `gate:evidence` y `scripts/norte/run.mjs` antes de borrar su temporal
    (best effort). Tests 53/0; `test:fast` 3593/0; lint ok. Sin corrida en vivo de un gate con CLI real (cuesta un
    turno de agente): queda para la próxima corrida de NORTE, que lo deja visible en Storage → Test projects.
    Ejecutado por: mecanico + Opus 5.5 (sesiones recientes del propio gate).
  - [x] **USO.90.4 — Limpieza única de lo existente** con el botón de USO.90.2; solo restos de OrchestOS.
    Hecho 12-11 vía `POST /api/storage/clean` (`claude-orphans`, `codex-orphans`, `temp-orchestos`): 1,68 GB y 165 135
    archivos; `$TMPDIR` 16 168 → 2 588 entradas; `~/.claude/projects` 962 → 45 carpetas; `memory/*.md` 315 → 315.
- [ ] **USO.91 — La suite tarda 6 min; objetivo: segundos al trabajar y ~1 min completa.** (Carlos, 12-11: "los tests
  se llevan la mayor parte del tiempo, no el producto") Medido 12-11 (`bun test --reporter=junit`, serial): 367
  archivos suman 329 s; 16 archivos son el 60 % (`aud21-task-execution` 34 s, `worktree-contract` 26 s,
  `harness-worktree-resume` 17 s, `aud22-processes` 14 s, `chat-r5-reliability` 13 s…: git real, procesos y
  esperas). `test:coverage` completo: 352 s. Referentes (investigación 12-11, Beck/Fowler/Google/Shopify): el
  ciclo de trabajo en segundos, la suite de commit bajo 10 min, lo lento (git, procesos) separado de lo unitario,
  paralelizar y podar tests redundantes. Bun 1.3.14 trae `--changed`, `--parallel`, `--shard`.
  - [x] **USO.91.1 — `--parallel`.** Probado 12-11: 62 s, pero 292 fallos `no such table` (la DB de tests del
    preload no sobrevive al aislamiento por archivo). Diagnosticar y arreglar el preload; medir en macOS y Windows.
    Hecho 12-11: Bun 1.3.14 en `--parallel` no ejecuta lo que sigue a un `await import()` de nivel superior → el
    preload carga las migraciones con `require` tras fijar `ORCHESTOS_HOME`; `plan-render.test.ts` importa
    `renderPlan` de `src/db/plan-doc.ts` (mismo bug). `bun run test:fast` (`--parallel --timeout 20000`): 3584/0 en
    69 s (serie: 361 s). `test:coverage` en serie sigue verde 3584/0 (coverage con `--parallel` no consolida LCOV en
    1.3.14: queda en serie, en CI). Regla en `AGENTS.md` § Gates y tests. Windows: pendiente medir allá.
    Ejecutado por: criterio (diagnóstico y preload); Opus 5.5 (plan-render, script, regla).
  - [ ] **USO.91.2 — Flujo diario con `--changed`** (`bun run test:changed`) y la suite completa en pre-push/CI.
  - [ ] **USO.91.3 — Los 16 archivos lentos:** por archivo, ¿qué esperan (sleep, timeouts, git real)? Bajar
    esperas, mover a una capa "lenta" o borrar lo que repite otro test (con evidencia).
- [ ] **USO.92 — El update de Codex falla si el dashboard corre dentro de Orca.** Orca exporta `CODEX_HOME` de su
  cuenta (`…/orca/codex-accounts/…/home`); `provider-update.ts:84` lo hereda y `codex update` no reconoce su
  instalación standalone en `~/.codex/packages/standalone` ("Could not detect the Codex installation method").
  Arreglo: la detección standalone devuelve `CODEX_HOME=<home>/.codex` para el update. Además: guardar la salida
  del último update (hoy se pierde al recargar) y revisar que chats/tareas de Codex no usen la cuenta de Orca.
  Hecho 12-11 (update): la detección standalone devuelve `env.CODEX_HOME=<home>/.codex` y `provider-update.ts` lo
  aplica sobre el entorno heredado. Rojo/verde: sin la línea, `provider-update.test.ts` 14/1; con ella 19/0. Gate en
  vivo: dashboard reiniciado con el `CODEX_HOME` de Orca; Carlos actualizó desde el navegador → `codex-cli 0.177.1` en
  `~/.codex/packages/standalone/current`, `/api/cli-updates` sin update de Codex. Ejecutado por: Opus 5.5.
  Pendiente: guardar la salida del update y revisar la cuenta de Orca en chats/tareas.
- [x] **USO.94 — Editor y diff como VS Code: archivo completo, todos los lenguajes, colores de VS Code.** (Carlos,
  12-11, GO; va antes de USO.93) Hoy: `DevDiffPanel.tsx` pinta el `git diff` crudo (solo bloques de cambios, texto
  en rojo/verde, sin sintaxis); `CodeEditor.tsx:26` conoce 7 lenguajes (HTML y el resto, sin resaltado);
  `CodeEditor.tsx:72` colorea todo con 4 colores de la app. Hacer: (1) diff con `@codemirror/merge`
  (`unifiedMergeView`; lado a lado → `MergeView`): archivo completo con sintaxis, fondo verde/rojo tenue por línea,
  sin cambiar el color de las letras, zonas sin cambios plegadas y expandibles; (2) `@codemirror/language-data`:
  ~100 lenguajes a demanda por extensión; (3) paleta de tokens de VS Code Dark Modern (Light Modern en tema claro):
  keyword, función, tipo, variable, propiedad, string, número, etiqueta/atributo HTML; (4) bracket pair colorization
  con los 3 colores de VS Code. Sin CSS nuevo (tema dentro de CodeMirror). Cierre: capturas lado a lado con VS Code
  (`.ts`, `.html`, `.py` y un diff) en el dashboard real; spec en `docs/specs/USO.94.md` antes de delegar.
  Cerrado 12-11: `code-theme.ts` (language-data a demanda, paleta Dark/Light Modern, brackets por profundidad,
  claves JSON), diff de archivo completo con `@codemirror/merge` (unified/split, plegado, fondo por línea, paleta
  colorblind, ignore whitespace propio), `/api/git/diff` devuelve `original`/`modified` (binario o > 1 MB → patch).
  Bundle con `splitting`: `main.js` 1,9 → 1,08 MB. QA cruzado: 5 hallazgos corregidos con test. Evidencia:
  `ui:gate diff-view appearance dev-session-tabs editor-languages` 99/99 (`docs/done/evidence/USO.94/`, capturas
  lado a lado con VS Code `vscode-*.png`). Pendiente menor: selector CSS dentro de `<style>` y resaltado por
  carácter del cambio (VS Code los tiene).
  Gate en vivo: Playwright en dashboard real con home temporal, `docs/done/evidence/USO.94/ui-gate-result.json`.
- [ ] **USO.93 — Micro-interacciones: el estado del agente se ve en todas partes.** (Carlos, 12-11, después de
  USO.90; referentes Orca y Claude Desktop) Hoy: solo un spinner en la pestaña de Dev (`DevSessionTabs.tsx:194`),
  `shimmer` al pensar y 95 `transition-colors`; "reducir movimiento" solo en 3 componentes. Primero: grabar Orca y
  Claude Desktop con un agente trabajando, lado a lado con OrchestOS. Primer lote: (1) estado del agente en
  sidebar y pestaña (trabajando / espera aprobación / listo / falló), (2) entrada de bloques en el hilo. Después:
  composer (Send→Stop, mensaje que viaja), feedback de acciones (copiar, guardar, update de CLI), paneles con
  ancho animado, skeletons. Reglas: 2–3 duraciones y una curva comunes, solo `opacity`/`transform`,
  `prefers-reduced-motion` en todo, sin CSS nuevo (Tailwind + `motion`); cada pieza se cierra con grabación.
  Referencia vista por Carlos (12-11): en Orca, al terminar el agente la pestaña se tiñe de amarillo translúcido
  (aviso "listo, mira esto") y aparece un icono pequeño a la izquierda del logo del agente. Bundles de Orca: entrada
  de tarjeta 240 ms `cubic-bezier(.2,0,0,1)`, salida 180 ms `cubic-bezier(.4,0,1,1)`, bloques del chat fade 300 ms
  `ease-out`, todo anulado con reduced-motion. Hoy en OrchestOS "listo" no avisa: la pestaña solo tiene spinner
  mientras corre (`DevSessionTabs.tsx:191`) y la sidebar un check gris, sin estado de fallo (`ShellSidebar.tsx:402`).
  Lote 1a hecho 12-11 (GO de Carlos: mismo mensaje que Orca sin copiarlo): estado en el
  icono del agente (`AgentStatusIcon.tsx`) en pestaña, hilos y agentes de la sidebar: anillo que gira = trabajando,
  punto 6 px = listo sin ver (acento) / aprobación (ámbar, pulso 4 s) / falló (rojo); se limpia al abrir; sin ver
  persiste en `localStorage`. Gates: tsc, lint, 5 tests, `ui:gate dev-session-tabs` 50/50,
  `dev-tab-close-running` 10/10, `notifications` 10/10, `appearance` 23/23. Ejecutado por: gpt-6.2-sol (criterio).
  Lote 1b hecho 12-11: "delegando" (Carlos: Orca usa lucide `activity`; aquí el anillo se parte en dos arcos).
  Servidor: `delegating` en la lista de sesiones, del turno en memoria (`chat-turn-registry.ts`, `Agent`/`Task`
  pendientes). Solo Claude: en `~/.codex/sessions` no hay ninguna llamada real a `spawn_agent` → Codex `false`
  hasta tener captura. Gates: tsc, lint, 60 tests, `ui:gate dev-session-tabs` 50/50, `dev-tab-close-running`
  10/10, `notifications` 10/10. Ejecutado por: gpt-6.2-sol (criterio; 2 paradas por spec incompleto).
  Lote 1c hecho 12-11 (Carlos: "si estoy en otro tab y termina, ¿me entero?"): `GET /api/chat/activity` (turnos
  activos de todos los proyectos, en memoria) y la fila del proyecto muestra el estado agregado aunque esté plegada.
  Aprobación de otros proyectos fuera (la calcula la UI con `tasks.yaml`). Gate: `dev-session-tabs` 53/53 con
  capturas de "listo sin ver" (`docs/done/evidence/USO.93-1c-live.json`), `dev-tab-close-running` 10/10,
  `notifications` 10/10, 62 tests. Ejecutado por: gpt-6.2-sol (criterio; 1 parada por spec).
  Visto en captura: la señal de "listo sin ver" es muy discreta (punto de 6 px, línea de 2 px); Carlos decide si
  sube. Falta: icono final en vivo.
  Lote 2 hecho 13-12 (entrada de bloques): cada bloque que crece el turno en vivo (razonamiento, texto, grupo de
  herramientas) entra con fundido 300 ms ease-out (`blockEnter`, `springs.ts`); lo ya presente al abrir un turno
  retomado no anima; reduced-motion → opacidad 1. Causa hallada: `<AnimatePresence initial={false}>` del turno en
  vivo dejaba `initial:false` memorizado en el contexto de Motion y anulaba toda entrada debajo (también la burbuja).
  Gate nuevo `ui:gate turn-blocks` 2/2 (Claude haiku, real); `chat-streaming` 26/27 (rojo previo: anillo de
  contexto con ventanas de 1M, mismo origen que `shell-look`). QA Opus 5.5: 2 defectos corregidos (bloques con
  clave por `seq` del primer paso, no por índice; bloque en vivo remontado por sesión); efecto declarado: al abrir un
  chat que ya trabaja, el bloque en vivo entra con fundido de 150 ms. tsc, lint, `test:fast` 3655/3655.
  Ejecutado por: claude-opus-5-5 (fix chico del cerebro).
  Lote 3a hecho 13-12 (composer Send→Stop): la flecha y el cuadrado se cruzan (opacidad + escala, `spring.fast`);
  reduced-motion → instantáneo; tooltip "Detener" → "Stop" (UI en inglés). Gate `chat-stop` 26/26 con paso nuevo
  (un solo icono en Stop). `test:fast` 3655/3655. QA Opus 5.5: sin defectos. Falta del composer: mensaje que viaja.
  Lote 3b hecho 13-12 (feedback de copiar): `IconSwap` (`components/ui/icon-swap.tsx`) cruza iconos en la misma
  celda de grid; lo usan Send/Stop y los 6 botones Copy→Check de Chat y Dev. Gates `chat-stop` 26/26 y
  `chat-answer-actions` 8/8 (paso nuevo en Chat y Dev). QA Opus 5.5: sin defectos. Copy URL del Preview cierra su
  menú al copiar: sin check a propósito. Pendiente del lote: guardar, update de CLI. El popover de updates de CLI repite "Update failed" (texto y `<summary>`) y
  no tiene gate: probarlo en vivo exige actualizar CLIs reales.
  Lote 3c hecho 13-12 (reduced-motion en todo): skeleton `pulse` y punto `ping` → `motion-safe:`; el shimmer de
  "Thinking…" lleva `motion-reduce:animate-none!` en sus 5 usos (`!`: `.shimmer-text` va sin capa y gana a la
  utilidad; medido en Chromium). Spinners se quedan (progreso). Test `lib/reduced-motion.test.ts` (rojo verificado con
  `hover:`, `.ts` y shimmer sin freno). QA Opus 5.5: 2 escapes del test, corregidos. El lint impide crecer el CSS.
- [x] **USO.95 — El prompt del chat dice las herramientas que el agente tiene de verdad.** (Carlos, 12-12, crítica
  de un agente corrido desde OrchestOS.) Auto-edit da a Claude `Read,Glob,Grep,Edit,Write` sin Bash
  (`external.ts:600-602`), pero el prompt le dice "run one-off commands with your own shell; never ask the user"
  (`chat-context.ts:270`). Las herramientas cambian por modo y vista (`chat.ts:1097`) sin que el prompt lo diga.
  `create_task` "solo si lo pide" se repite en `:270`, `:300` y `:316`. Hecho = texto derivado de las herramientas
  ofrecidas, sin repetición, con test que cruza cada modo × agente contra su lista de herramientas.
  Hecho: `ownShell` (Codex al editar; Claude solo en Full access, `chat.ts`) decide el texto; sin shell → comandos
  por run_in_terminal; con shell → build/test propios e installs por run_in_terminal (el sandbox de Codex no tiene red,
  `codex-app-server.ts:924`); `run_readonly` ya no dice "not your own shell / tests not available" al editar;
  create_task una sola vez. 25 tests de `chat-context`, typecheck, lint. QA Opus 5.5: 3 hallazgos corregidos.
  Sin delegación: fix chico del cerebro.
  12-13: quedaba la nota "for task executors… not this chat" en la línea `Commands:` del perfil
  (`chat-context.ts:97`), contraria a la instrucción de correr tests; retirada.
- [ ] **USO.96 — "Qué cambió desde tu último turno" en vez de repetir todo el estado.** (misma crítica.) Hoy cada
  turno reinyecta el bloque completo de tareas (`chat-context.ts:157`) y nada avisa de commits u horas pasadas.
  Propuesta: al retomar sesión, un bloque corto de diferencias (commits desde el último turno, tareas que cambiaron,
  tiempo transcurrido) y el estado completo solo en el primer turno. Plan corto y GO de Carlos antes de tocarlo.
  Confirmado 12-13 por el asistente trabajando desde dentro: el snapshot muestra demos viejas y tareas atascadas
  (`chat-4a0d…` pendiente, `chat-b9b3…` fallida) y ningún commit reciente. El plan debe decidir también qué tareas
  viejas salen del bloque (atascadas, de demos), no solo el diff.
- [ ] **USO.97 — Verificar sin tumbar el servidor de desarrollo.** (asistente de OrchestOS, 12-13) Sin shell propia,
  el único camino para `bun run check` es `run_in_terminal`, que reemplaza el comando de la única terminal del
  proyecto (`src/mcp/run-in-terminal.ts:10`): mata el dev server y el Preview, y la salida no vuelve al asistente.
  Propuesta: herramienta aparte para comandos puntuales (build/test/lint) en la raíz del proyecto, con salida
  devuelta y tope de tiempo, que no toca la terminal del dev server. Decisión de Carlos: es ejecución con escritura
  en modo Auto-edit, donde hoy Claude no tiene Bash a propósito (`external.ts:600`).
- [ ] **USO.82 — Enter no envía el mensaje en un navegador nuevo.** (La Cosecha, fallo b) Ni "hola" sale con Enter;
  el botón sí. Sin diagnosticar; puede venir de USO.81. Es el primer contacto de quien no programa.
  2026-12-10: no se reproduce con perfil limpio en Chat ni en Dev (Enter → `POST /api/chat`; `docs/done/evidence/USO.81/live.log`).
  Enter y el botón llaman a `handleSend`; con turno en curso Enter encola en silencio y el botón está deshabilitado
  (`AgentComposer.tsx:856`): candidato si reaparece. Se vuelve a mirar en el ensayo de NORTE.2.
- [x] **USO.81 — Dev abre la sesión de un proyecto borrado.** (La Cosecha, fallo a) En un navegador nuevo, Dev abre la
  sesión `85b8440f` de Demo Agro (proyecto borrado): `GET …/messages` 410. Debe abrir la del proyecto actual o
  ninguna. El prompt largo de la prueba cayó además en la sesión "hola" activa (fallo h): ver si es el mismo origen.
  Causa (12-10): el historial global (`GET /api/chat/sessions?archived=1` → `listChatSessions(undefined)`) traía
  sesiones de proyectos quitados (`removed_at`) y el cliente pedía sus mensajes → 410. Arreglo: la consulta excluye
  proyectos quitados (`src/db/chat-sessions.ts`); restaurar el proyecto las devuelve. Test `USO.81` en
  `chat-sessions.test.ts` (rojo sin el arreglo). En vivo: perfil limpio sin petición a la sesión. El fallo h no se reprodujo.
  Sin delegación: fix chico del cerebro (un archivo + test).
  Ejecutado por: claude-opus-5-5 (fix chico) · revisión qa (gpt-6.1-sol): sin defectos · Gate en vivo: docs/done/evidence/USO.81/live.log
- [x] **USO.84 — "I write code" decide si se ven el diff, el editor y la terminal.** (Carlos, 2026-12-04: "si yo pongo
  sí, se ve todo; si pongo no, no se muestra"; quien programa quiere ver el diff, como en otros ADE) El ajuste ya existe
  (Settings › General, `OrchestSettingsView.tsx:2057-2066`, `PUT /api/profile`) pero hoy solo entra al contexto del
  chat (`chat.ts:1746`). Con "sí": todo visible, como hoy. Con "no": chat, preview, capturas y criterios con evidencia;
  diff, editor y terminal ocultos, sin borrar nada. Auditoría de Settings del 2026-12-04 (`leer`, solo código): 88
  controles, todos guardan y se leen; sin maquetas; sin confirmar el consumidor de API keys y URL de Ollama.
  Hecho 2026-12-05: con "no" se ocultan inspector Files/Diff/History, pestañas de diff y archivo, Go to File,
  terminal (barra, atajo, pestañas) y "View diff" del hilo; sesiones y Preview siguen; `null` = todo visible.
  `test:coverage` 3410/0. Gate en vivo: Playwright sobre el dashboard real, ambos valores
  (`docs/done/evidence/USO.84-live.log`).
  Ejecutado por: gpt-6.2-sol (criterio); verificó Opus 5.5 · Spec: docs/specs/USO.84.md
- [ ] **USO.78.1 — Tarjeta Solo/Team: etiqueta del modelo y dato repetido.** (sale de USO.78, 2026-12-04) El botón
  dice "Solo claude-opus-5-5": usar la etiqueta del composer ("Opus 5.5"). "Use Codex" de la tarjeta de tarea repite
  lo que ofrece "Team" mientras Solo/Team está visible (cada dato una vez). Decidido por Carlos (2026-12-07): en Chat
  sin proyecto la tarjeta no sale (no hay dónde guardar la elección).
  Hecho en código 13-12: "Solo" usa la etiqueta corta del catálogo (`short`, la del composer; real en 4242:
  `claude-opus-5-5 → Opus 5.5`) y la tarjeta espera al catálogo para no destellar el id; con la tarjeta visible la
  `TaskCard` de esa tarea no ofrece "Use <otro>" (`offerReviewer`); al cambiar de CLI la elección se recalcula.
  Tests de etiqueta y oferta única; `test:fast` 3664/3664; QA Opus 5.5 sin defectos. Falta: verla en vivo (exige una
  tarea terminada con revisión y sin elección guardada; ningún gate llega).
- [ ] **USO.59 — Un proyecto nuevo y vacío no puede crear su primera tarea.** (Carlos, 2026-11-29, Demo Agro) La
  carpeta solo tenía `.orchestos/` y `orchestos.config.yaml`; la tarea falló primero por routing y luego por "not a git
  repository", y Carlos tuvo que pulsar "Initialize git". Arreglo: si el proyecto no es repo y la carpeta solo tiene
  archivos de OrchestOS, se inicializa sola al pedir la tarea; con archivos del usuario sigue el botón.
  `src/run/auto-git-init.ts` (`ensureGitForEmptyProject`) reemplaza `existsSync(.git)` en `chat.ts` (2 sitios) y
  `mcp/server.ts`; sin identidad git devuelve false y queda el botón. Tests: `auto-git-init.test.ts` 5/5;
  `bun test src/mcp src/dashboard/handlers` 241/241; sobre una copia de Demo Agro: commit `Initial commit` con
  `orchestos.config.yaml`, `.orchestos/` excluido. Falta: gate en vivo (Carlos pide la tarea en Demo Agro).
  Ejecutado por: gpt-6-luna (mecanico) + claude-opus-5-5 (test MCP) · revisión qa: sin defectos
- [ ] **USO.60 — La primera tarea de Demo Agro no puede pasar QA.** (Carlos, 2026-11-29; GO) 3 intentos de
  `chat-4931d71d…`, `failed_permanent`: (a) Codex corre tareas sin red (`codex-app-server.ts:1120`
  `networkAccess: false`; `codex.ts` `buildCodexArgs` igual) → `npm install` bloqueado, build/test nunca corren; (b) el
  chat pidió capturas que el ejecutor no puede sacar y `public/img` fuera del contrato (outputs solo archivos exactos);
  (c) tras `output_missing` el juez QA solo ve lo escrito en ese intento (`harness.ts:953`), no los outputs preservados,
  y reprobó catálogo/pedido/tests que ya estaban.
  Hecho: tareas de Codex con red (app-server y `codex exec`; el chat sigue sin red); lockfiles no declarados no cuentan
  como escritura (`isUndeclaredLockfile`, en `readWorktreeDiff` y en la validación de worktree del harness);
  `create_task` pide outputs archivo por archivo (assets y lockfile incluidos) y criterios comprobables desde el
  proyecto, sin capturas; el juez QA recibe los outputs preservados, leídos con `resolveProjectPath` (qa: symlink fuera
  del root, corregido). Tests: `bun run test:coverage` 3296/0. Falta: gate en vivo (relanzar la tarea en Demo Agro).
  Ejecutado por: gpt-6.1-sol (criterio) + claude-opus-5-5 (lockfile en harness, symlink) · revisión qa: 1 defecto, corregido
- [x] **VER.1 — La verificación mira la web: compilar, servir y capturar.** (Cerrado 2026-12-09: VER.1.1 y VER.1.2. Sin delegación: padre, lo cierran sus hijos.) (La Cosecha, fallos i–k; problema 1 de la
  revisión crítica) Hoy el revisor solo lee el texto de los archivos (`src/run/qa.ts:155-167`) y su prompt deja pasar
  un criterio de comportamiento en vivo marcado como no verificado (`qa.ts:163`): así pasó una web sin ninguna imagen
  (run `77bd64bb`, "podrían no cargar"). Hacer, sin pedírselo al agente: si el proyecto es web, OrchestOS compila,
  sirve en un puerto libre y abre Playwright (ya es dependencia; `src/mcp/preview.ts:58` ya lanza Chromium); captura
  390 y 1280 px y cuenta imágenes rotas, errores de consola y enlaces internos rotos. Eso entra al juez como evidencia
  y a la tarjeta como capturas. Un criterio visual o de comportamiento sin esa evidencia no pasa. Un fallo vuelve al
  agente con la captura y el motivo, en su sesión. Spec con evidencia y GO, escrito con `/effort high` (Carlos,
  2026-12-04: solo los specs de VER.1 y VER.2 van en high; todo lo demás en medium).
  Rumbo 2026-12-05 (`docs/specs/VER-rumbo.md` §2, patrones 2 y 8): la misma verificación es también herramienta del
  ejecutor mientras trabaja (`verify`: build, servir, navegador; salida corta con `ERROR` y motivo), como Spotify y
  OpenAI; el harness la vuelve a correr él mismo después. Tope de 2 rondas; después, la tarjeta muestra el fallo.
  Corrida 4 de NORTE (2026-12-05): sin esa herramienta, el ejecutor gastó 63 de 128 llamadas y la mayor parte de 90
  min en armarse su propia verificación (Playwright, secuencias por ancho, `ffmpeg`). Una captura de página completa
  sin recorrido deja en blanco imágenes diferidas y secciones animadas por scroll (GSAP con pin): `verify` recorre la
  página y captura por pantalla, no solo `fullPage`.
  Ya existe la pieza (2026-12-06): `src/mcp/preview.ts` da `preview_navigate`, `preview_screenshot`,
  `preview_console` y `preview_click`, pero solo se ofrecen al chat (`src/mcp/adapters.ts:7`, `server.ts:326`); el
  transcript del ejecutor de la corrida 4 no las nombra. VER.1 empieza por ofrecérselas al ejecutor. Mismo patrón en
  Gentle Shell (`gentle-browser`/`browser`: el agente navega, lee con refs y captura "so the agent checks its own work").
  Specs 2026-12-07 (`/effort xhigh`; GO de Carlos el mismo día): VER.1.1 y VER.1.2.
- [x] **VER.1.1 — El harness verifica la web: compilar, servir, recorrer y capturar.** `src/verify/web.ts` +
  `scripts/verify-web.ts` como un check más (`harness.ts:1076-1093`): 390 y 1280 px, recorrido por pantallas;
  imágenes rotas, consola, ≥ 400, enlaces y anclas rotos, desborde; el fallo vuelve al agente por el camino de check.
  Cerrado 2026-12-09. Fuera del spec: solo es web un `build` con señal web (index.html, dist/ ya generado o
  dependencia web; si no, una librería `tsc` fallaba cada tarea); el tope de 12 capturas no corta el recorrido (la
  corrida 5 daba 4 imágenes lazy falsas a 390 px). En vivo con Chromium: `docs/done/evidence/VER.1.1-live.log`
  (fixture: las 4 clases, exit 1; corrida 5: PASS, bandas con contenido). `test:coverage` 3539/0.
  Ejecutado por: gpt-6.1-sol (criterio) + claude-opus-5-5 (señal web, recorrido, test de traversal) · qa: 1
  defecto (webpack sin index.html), corregido
- [x] **VER.1.2 — El ejecutor tiene el navegador y `verify_web` mientras trabaja.** `preview_*` + `verify_web` por MCP
  a Claude y Codex en tareas web; una línea en su prompt. Cerrado 2026-12-09. Fuera del spec: la línea va solo en
  los motores con oferta (no en `prompt.ts`, que comparten OpenCode y la API), también al reanudar; la oferta se
  hace también si `output` declara archivos web (web desde cero sin `index.html`). En vivo, tarea real: Claude y
  Codex llaman `mcp__orchestos__verify_web` y corrigen; web desde cero también
  (`docs/done/evidence/VER.1.2-live.log`). `test:coverage` 3547/0 (un timeout aislado de `task-report.test.ts`
  en una corrida: pasa 3/3 solo y en la siguiente completa).
  Ejecutado por: gpt-6.1-sol (criterio) + claude-opus-5-5 · qa: gpt-6.1-sol (resume sin la línea, corregido) + sonnet (sin defectos; `verify_web` compila sin `approve_action`, igual que el check de build del harness tras la tarea)
- [ ] **VER.3 — Criterios tipados: lo que se puede ejecutar no lo juzga un LLM.** (`VER-rumbo.md` §1 y §2, patrones
  1 y 3) `create_task` emite cada criterio con su forma de prueba: `file`, `command`, `http`, `dom`, `visual` o
  `judgment`. Los cuatro primeros los resuelve código del harness, de barato a caro, y el primer fallo vuelve al agente;
  el juez de `qa.ts` recibe solo `visual` (con las capturas de VER.1) y `judgment`, y no puede aprobar un criterio cuyo
  check determinista falló. La tarjeta muestra por criterio qué lo respalda; lo subjetivo dice "juicio", nunca
  "verificado". Va con o justo después de VER.1. Spec con `/effort high` (mismo motivo que VER.1).
  Specs 2026-12-07 (`/effort xhigh`; GO de Carlos el mismo día): VER.3.1 y VER.3.2.
- [ ] **VER.3.1 — Criterios tipados: lo ejecutable lo resuelve código, antes del juez.** Unión `Criterion` (strings
  legados = `judgment`); `file` → `command` → `http`/`dom` en `verifyWeb` → juez; el primer fallo determinista vuelve
  al agente sin llamar al juez. Tras VER.1.1. Spec: docs/specs/VER.3.1.md
- [ ] **VER.3.2 — El juez ve capturas y la tarjeta dice qué respalda cada criterio.** Capturas y `--add-dir` al
  juez; evidencia de `visual` = una captura dada; etiquetas `Checked`/`Browser`/`Screenshot`/`Judgment` y
  miniaturas. Tras VER.3.1. Spec: docs/specs/VER.3.2.md
- [ ] **VER.4 — Escenarios ocultos: el agente no ve con qué se le juzga.** (`VER-rumbo.md` §2, patrones 4–5: StrongDM,
  Anthropic) Antes de teclear, un rol distinto del ejecutor escribe escenarios de usuario (Playwright) desde el prompt
  y los guarda en `.orchestos/scenarios/<tarea>/`, fuera del worktree y del prompt del ejecutor; corren tras VER.3. El
  ejecutor ve el requisito en prosa, no el script. Diff que toca tests, checks o config de lint, `.skip`/`.only` o
  asserts borrados → aviso en su sesión (parte de VER.2). Spec tras VER.1 y VER.3.
- [ ] **VER.5 — Medir: recall del verificador y escapes.** (`VER-rumbo.md` §4) (a) NORTE siembra fallos conocidos
  sobre un resultado aprobado (borrar una imagen, romper una ruta, quitar un handler, cambiar un texto pedido) y cuenta
  cuántos caza la verificación: ese recall es la cifra. (b) Un "no funciona / falta X" del usuario tras `done` se
  registra contra el run (columna o tabla `escapes`) y se cuenta escapes / tareas `done`. Meta: ≤ 2 % sobre criterios
  verificables. Sin esta cifra, ninguna capa nueva entra (cada capa entra cuando el escape medido muestra su hueco).
- [ ] **VER.6 — El escape se vuelve escenario, no lección en texto.** (`VER-rumbo.md` §3; patrón 9) Hoy
  `src/instincts/graduate.ts` escribe la lección como línea en `AGENTS.md` (6 instintos, 2 verificados). Un escape de
  VER.5 genera un escenario de VER.4 que se queda en el proyecto y corre en cada tarea siguiente; la línea en texto
  queda solo para lo que no se puede ejecutar.
- [x] **PROC.3 — Fuera los hooks que controlan autoría y bloquean trabajo normal.** (Carlos, 2026-12-05: "sin hooks
  que nos prohíben hacer cosas normales"; `VER-rumbo.md` §3: se controla el resultado, no quién teclea) Inventario de
  `.claude/settings.json`: `brain-no-code.js` (211 líneas) negó hoy un Edit de 26 líneas de USO.87 y en USO.86 un fix
  de 15 líneas costó 3 rondas (PROC.2) → pasa a aviso; la regla de delegar sigue escrita y `cost-report` la mide.
  `writer-lock` corre dos veces por herramienta (global `~/.claude/hooks/writer-lock.js` y `scripts/writer-lock.mjs`,
  mismo `agent-writer.lock`) → queda uno. `subagent-budget.js` (202 líneas) solo cuenta `Agent`, no `delegate` →
  medir si bloqueó algo real o sale. Hooks de Orca en los 15 eventos: los instala Orca, no este repo. Los hooks que
  gobiernan al propio Claude los cambia Carlos (Claude no relaja controles sobre sí mismo); el resto, el cerebro.
  GO de Carlos (2026-12-07): `brain-no-code.js` pasa a aviso — "si el edit es corto el cerebro puede escribir el
  código; se pierde más tiempo escribiendo un spec". Sin decisiones abiertas: los tres puntos se ejecutan.
- [x] **PROC.3.1 — `brain-no-code.js` avisa, no bloquea.** El 12-07 negó un Edit de 1 línea en
  `.claude/hooks/startup-guard.js` (regla de `.claude/hooks/` siempre negado, `brain-no-code.js:162`) y costó una
  delegación. Aviso por `systemMessage`/`additionalContext`, sin `deny`.
  Hecho 2026-12-07: sin `permissionDecision`; fuera la regla de `.claude/hooks/`; el contador de la sesión sigue
  sumando y avisa pasadas 40 líneas. Tests de hooks 52/0; `typecheck` 0. En vivo: el cerebro editó
  `brain-no-code.js` con `Edit` sin bloqueo; `Write` a `src/x.ts` da el aviso y ningún `deny`.
  Ejecutado por: gpt-6-luna (mecanico) + Opus 5.5 (texto del aviso); verificó Opus 5.5
- [x] **PROC.3.2 — Un solo `writer-lock`; `subagent-budget.js` fuera.** Hecho 2026-12-07: del PreToolUse sale
  `scripts/writer-lock.mjs` (queda el global `~/.claude/hooks/writer-lock.js`, que además mira árbol limpio e
  inactividad; el `.mjs` sigue en el pre-commit para Codex/OpenCode). `subagent-budget.js` medido: 0 denegaciones
  reales en 127 transcripts (11-23 → 12-07) → fuera hook, test, estado y `.gitignore`; el tope de 2 queda escrito en
  las reglas globales. Tests de hooks 44/0; `typecheck` 0.
  Ejecutado por: Opus 5.5
- [x] **PROC.4 — Fuera el aviso "statusLine de Claude no pasa por OrchestOS".** (arranque 2026-12-07; salió en
  cada sesión sin que nadie pudiera actuar) Orca reescribe `statusLine` en `~/.claude/settings.json` al arrancar, y la
  cuota de Claude ya llega por fuente propia (`refreshClaudeUsageLive` → `orchestos-usage.json`); el archivo del tee
  está parado desde el 2026-11-13 y la cuota siguió llegando. Quitar el aviso del startup-guard y de la barra de estado;
  la cuota vieja ya la avisa `missingData`.
  Hecho 2026-12-07: −157 líneas en 8 archivos (`claude-statusline-wiring.js` borrado); test nuevo "no avisa cuando
  Orca administra statusLine" (rojo con el código anterior). `typecheck` 0; `test:coverage` 3431/0; el guard con
  `{}` no imprime nada. Diff solo de borrado, revisado por el cerebro. En vivo (dashboard real, app recompilada): el
  panel de Claude muestra 5 h y semanal sin el aviso (captura revisada por el cerebro; git ignora los `.png` de
  evidencia).
  Ejecutado por: gpt-6-luna (mecanico); verificó Opus 5.5
- [x] **PROC.5 — El arranque de sesión lee el lote de `NEXT.md`, no solo PLAN.md.** (Carlos, 2026-12-13: "inicio
  doloroso cada sesión") `/cut` deja el orden del lote en `NEXT.md`, pero el hook `SessionStart` inyecta `bun run
  next` (solo la DB de PLAN.md) y `AGENTS.md`/protocolo no mandan leer `NEXT.md`: cada sesión elige de la lista
  completa. Patrón de Anthropic (*Effective harnesses for long-running agents*): al arrancar, leer progreso + git log
  + lista de pendientes. Arreglo: `bun run next` imprime primero las secciones de lote de `NEXT.md` (Rumbo, Orden,
  Decisiones pendientes) y después los ítems listos; una sola puerta para Claude (hook) y cualquier otro agente
  (`AGENTS.md`, protocolo). Test que falla si la salida no trae el lote.
  Hecho 2026-12-13: `scripts/next.ts` (`batchFromNext`, `nextOutput`) imprime Rumbo/Orden/Decisiones de `NEXT.md`
  antes de los ítems listos; hook, `AGENTS.md` § Regla cero, protocolo paso 1 y preflight apuntan ahí; trampas de
  `NEXT.md` → `docs/reference/gotchas.md`; `/cut` (vault `method/commands/cut.md`) fija esos encabezados. Test
  "bun run next del repo trae el lote" rojo sin el lote, verde con él; `##` dentro de bloque de código (hallazgo de
  qa) con test. `tsc` 0; `next.test` + `session-resume-hook.test` 10/0.
  Ejecutado por: Opus 5.5 (fix chico); revisó gpt (qa)
- [ ] **USO.80 — Ver qué rol actúa: color y animación por rol.** (Carlos, 2026-12-04: "hay trabajo corriendo pero el
  usuario o incluso yo no sé quién está actuando") Fila de fases en la tarjeta: Orquestador → Ejecutor → Checks →
  Revisor; la activa se anima con el color de su rol y nombra el modelo ("Codex · reviewing"). Cada rol con color
  propio elegible en Settings › Model routing (paleta corta, tonos apagados; celeste queda como acento; sin
  degradados, regla de UI.24: color solo como estado). Vale también en modo Solo (muestra la fase). Es la base visual
  de USO.79. Spec con evidencia, prototipo y GO.
- [ ] **VER.2 — El contrato verifica comportamiento, no nombres de archivo.** (La Cosecha, fallo l; problema 8) Para
  cumplir los outputs declarados (`src/pages/*.tsx`) el agente creó reexportaciones de 2 líneas y metió todo en un
  `App.tsx` de 15 KB y un `index.css` de 14 KB escritos en pocas líneas. Los outputs declarados pasan a ser guía; la
  prueba es VER.1 más los checks. Aviso al agente, en su sesión, ante un archivo declarado que solo reexporta y ante
  líneas desmedidas (estilo minificado). Spec con evidencia y GO, escrito con `/effort high` (ver VER.1).
- [ ] **USO.70 — Auditoría de controles: libertad con verificación.** (Carlos, 2026-12-01; GO al rumbo, § "Libertad
  con verificación") Inventario de cada punto donde OrchestOS bloquea, veta, descarta o restringe al agente (chat,
  creación de tarea, harness, contrato, QA, merge, prompts, permisos de CLI, sandbox/red): `archivo:línea`, qué hace,
  si es daño real o calibración, y propuesta (quitar / aviso / corrección en sesión / se queda). Ya recalibrados:
  USO.49 (reintento), USO.50 (QA "no verificado"), USO.51 (lectura), USO.61 (outputs). Salida: mapa en
  `docs/specs/USO.70-mapa.md` (26 filas, `310d53d6`). GO de Carlos (2026-12-01) a A+B+C en ese orden; D va en
  USO.69. Se quedan (filas 11–14, 20, 23, 25, 26): rutas protegidas, symlinks, chat de solo lectura con salida a
  tarea, worktree obligatorio, checks del proyecto, topes de costo, aprobaciones. Va antes de USO.69 y LRN.3.
  USO.59 y USO.60: código hecho, solo falta su gate en vivo.
- [ ] **USO.70.4 — Modelo de Codex sin precio avisa, no bloquea.** (sale de USO.70.2, fila 5) `codex.ts:726-731`
  lanza si el modelo no está en el catálogo. Pasar a aviso con costo desconocido exige `usd: number | null` de punta a
  punta (`RunRecord.usd_cost`, `ExecutorOutcome.usd`, CLI, evals, `graph-runner.ts:531`, UI `—`); la primera vuelta
  de USO.70.2 lo intentó y rompió 9 consumidores. Ítem propio; no daña hoy (solo modelos nuevos sin precio).

## Congelados hasta que NORTE.2 pase

Ni se toman ni se descartan (Carlos, 2026-12-04, GO al plan de la revisión crítica). Al descongelar, cada uno se
revisa contra el norte antes de volver al orden. Fuera del plan, también congelados: Electron (`IDEAS.md` #41), Rust
e `IDEAS.md` entero.

- [ ] **USO.74.2 — Rewind que también revierte los archivos (opción de T3).** (Carlos, 2026-12-02: "con todo lo que
  implica"; sin abrir hasta cerrar USO.74) T3 ofrece al editar `Revert and keep changes` (default) o `Revert files too`
  ("restaura los archivos al checkpoint anterior a ese mensaje, incluidas tus ediciones; solo en threads con worktree y
  sin otro thread o sesión activa en el directorio"); Orca solo conserva los archivos. Implica, y hoy no existe:
  (1) un checkpoint por turno del chat (`snapshot_before/after` van en `null`, `chat.ts:~1820`; el harness de tareas sí
  los tiene y tiene revert local, `docs/done/ERP.7.md:43-47`); (2) decidir qué pasa con las tareas que el turno
  descartado creó (worktrees, commits, runs: se cancelan o se conservan); (3) límites explícitos: sin revertir acciones
  externas (red, `git push`, otros directorios) ni la memoria propia del proveedor; (4) bloquear si otro hilo o sesión
  comparte el directorio; (5) guardar el árbol sucio del usuario antes de revertir (nada se pierde sin copia).
  Primero spec con evidencia de cómo lo hace T3 (`apps/server/src/orchestration-v2/CheckpointCaptureService`) y GO de Carlos.
  GO de Carlos 2026-12-10: "como T3: revertir archivos o conservar cambios". Evidencia 12-10 (`delegate investigar`):
  VS Code al editar revierte los archivos de ese turno y los siguientes (doc oficial); Claude Code `/rewind` ofrece
  conversación+código, solo conversación o solo código; Zed quitó checkpoints (usa git); nadie revierte terminal ni
  efectos externos. Orden: después de NORTE.2.14 y del NORTE.2 en vivo. Falta el spec (puntos 1–5 de arriba).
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
- [ ] **LRN.3.2 — Un fix de producto manda su lección a `review`.** (2026-12-03) Pedido en LRN.3 y cerrado sin hacerlo
  ni preguntar a Carlos.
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
- [ ] **USO.66 — Preview muestra la página que maneja el agente.** (2026-11-30, sale de USO.65 punto 3) `preview_*`
  (`src/mcp/preview.ts:55`) lanza Chromium headless propio; Preview es un iframe aparte. Primero, prueba de
  viabilidad: Chromium con `--remote-debugging-port`, endpoint guardado junto a la URL del preview, el dashboard se
  conecta por CDP y retransmite `Page.screencastFrame` con entrada del usuario. Si no es viable, Chromium visible.
  Rumbo (Carlos, 2026-12-01, GO): no construir lo que ya existe. Primero evaluar Chrome DevTools MCP (Apache-2.0) y
  Playwright MCP frente a `src/mcp/preview.ts`; si cubren navegar/capturar/CDP, reemplazar el nuestro y lanzarlos por
  demanda. Objetivo ampliado: el agente prueba su cambio en la app y entrega capturas (o video) como evidencia; la
  revisión humana es mirar esa evidencia, no cada paso. Referencias: T3 (preview por MCP), Orca (navegador por
  worktree), práctica 4 de Lauren Tan/Grok Bot (teamday.ai, paráfrasis; post original no leído).
- [ ] **LRN.1 — OrchestOS aprende de los errores.** (abierto 2026-11-13; GO de Carlos a D1–D6; va después de SES.1 y
  no bloquea el uso real) Diseño: `docs/specs/LRN-1-opinion-fable.md`. Decisiones: D1 alcance por proyecto, global
  solo por promoción manual; D2 tope 1.000 tokens o 15 lecciones; D3 proponer ante firma repetida ≥2, par
  fallo→arreglo o corrección explícita en chat; D4 graduación a `AGENTS.md` manual con diff; D5 60 días sin uso →
  `review`, nunca borrado; D6 primer lote F0+F1 (cimientos sin LLM + chat recibe y propone).
  Hechos: F0 (LRN.1a), F1 (LRN.1b), F3 (LRN.1c), en `docs/done/bloque-LRN.md`. Falta F2 (propuesta automática desde
  tareas), que espera datos de uso de F0.
- [ ] **LRN.2 — Una lección probada se gradúa a check, no solo a `AGENTS.md`.** (Carlos, 2026-11-17; mismo principio
  que CHK.1, aplicado al producto) LRN.1 gradúa lecciones a texto de `AGENTS.md`
  (`docs/specs/LRN-1-opinion-fable.md:79`). Agregar un segundo destino: si la firma del fallo es detectable en el diff
  o en un test, la graduación propone un test o regla de lint en el repo del usuario, con aprobación humana igual que
  hoy. Va después de LRN.1 F2 (necesita firmas reales). Spec antes de código. Con la esencia del 2026-12-01: el check graduado guía (su fallo vuelve al agente en sesión), se puede desactivar y lleva su origen; nunca veta trabajo.
- [ ] **MUT.1 — Shards de mutación pasan de 3 h.** (nocturnas 2026-11-14 y 2026-11-15 rojas) `runtime-boundaries`
  (2h11 el 11-12), `executors-codex-engines` (2h30), `executors-codex-server-c` (2h35) y `-b` (2h53) crecieron con la
  suite hasta el `timeout-minutes: 180`; uno además perdió el runner. Hecho: reparto por mutantes ejecutables medidos
  en los reportes del 11-12: `runtime-boundaries` → `-sandbox` (467) y `-checks` (415); `codex-engines` → `codex.ts`
  (239) y `-b` `external.ts` (307); `codex-app-server.ts` 346-fin → b 346-492 (182), c 493-645 (203), d 646-882
  (159), e 883-fin (201). Los cortes en 492 y 882 no los cruza ningún mutante ejecutable (en 882 solo 2
  `CompileError`). Test nuevo: los rangos cubren el archivo sin huecos ni solapes (verificado que falla con un hueco).
  Falta: la nocturna del 2026-11-16 en verde con todos los shards bajo ~1h30.
  2026-11-18: nocturna del 11-17 (run 44075536272) 14/15 verdes; `executors-routing-b` cancelado al llegar a 3 h
  (antes 2h14–2h29; 793 mutantes, dry run de 49 s). Esa corrida arrancó antes de MUT.2 (`52c93ccb`), sin muestreo.
  Corte por mutantes ejecutables del reporte del 11-16: `routing-b` = `step-event.ts` (295); `routing-d` nuevo =
  `chat-adapters.ts` (96) + `task-engines.ts` (77). Test de particiones 11/0.

### Windows (etapa 3)

- [ ] **WIN.1 — Prueba de humo en Windows: instalar, arrancar el dashboard, un turno de chat y una tarea.**
  (abierto 2026-11-12; Carlos: "no sé si funcione en Windows") Nunca se corrió en Windows: los 5 workflows de
  `.github/workflows/` usan `ubuntu-latest` y el desarrollo es en macOS. Sospechas por grep del 2026-11-12, sin probar:
  en `src/` (sin tests ni la app) solo `dashboard/handlers/projects.ts:142,164` consulta `process.platform`, y 16
  archivos usan construcciones POSIX (grupos de procesos, `SIGKILL`, modos de archivo, shell, `/dev/null`, `which`),
  entre ellos `run/process-tree.ts`, `dashboard/terminal.ts`, `dashboard/auth-token.ts`, `dashboard/settings-store.ts`,
  `run/sandbox.ts`, `mcp/readonly.ts` y los ejecutores `codex-app-server.ts`, `generic-cli.ts`, `opencode-server.ts`.
  Fase 1: en un Windows real (o `windows-latest`) instalar, correr `orchestos dashboard`, enviar un turno de chat con
  un CLI y correr una tarea; guardar la salida de cada paso que falle. Fase 2: un ítem `WIN.n` por fallo, primero lo
  que impide arrancar. Nada se arregla a ciegas antes de la fase 1. Si lo roto es mucho, publicar "macOS/Linux;
  Windows experimental" lo decide Carlos.
  2026-11-13: confirmado por lectura que la terminal integrada no abre en Windows: usa `$SHELL`, `/bin/zsh` o
  `/bin/sh` como respaldo (`dashboard/terminal.ts:36-39`). La detección de CLIs debería funcionar: arma el PATH con
  `delimiter` y omite el login shell si no hay `$SHELL` (`run/executors/cli-discovery.ts:31-43`). La fase 1 la corre
  Carlos con Claude en su máquina Windows; al cerrar, un job `windows-latest` con `bun run test:coverage` en CI.
  2026-11-15, fase 1 en CI (Carlos aún sin Windows; hará una VM): workflow manual `.github/workflows/windows-smoke.yml`
  (`gh workflow run windows-smoke.yml`, artefacto `win1-smoke`). Primera corrida: `install.ps1` no parseaba en
  PowerShell 5.1 (UTF-8 sin BOM), arreglado en `d834f2b0`. Segunda: el instalador levanta el dashboard, la API
  responde, typecheck y ui-gate `smoke` 7/7 pasan; `bun test` 2737 pass / 216 fail, agrupados en WIN.2–WIN.7.
  Evidencia: `docs/done/evidence/WIN.1-ci.json`. Falta lo que pide un CLI con sesión (turno de chat y tarea): en la VM.
  Unos 30 archivos más con 1–5 fallos sueltos sin ítem: se re-corre el workflow tras WIN.2–WIN.4 (muchos comparten
  esas causas) y lo que quede se reparte.
- [ ] **WIN.6 — CLIs y procesos en Windows.** (WIN.1 fase 1) `providers` 13, `aud22-processes` 10, `chat-sessions` 8,
  `chat-r5-reliability` 6, `aud21-task-execution` 6, `generic-cli`, `process-tree`, `opencode/claude-task-approvals`,
  `cli-health`, `cli-search-path` ("Executable not found in $PATH": `.cmd`/`.exe` de npm). Confirmar en la VM con un
  CLI real antes de arreglar lo que dependa del binario.
  Sonda en windows-latest (`.github/workflows/win-probe.yml`, temporal; runs 43792978378, 43793248008, 43793499256):
  `Bun.which`/`Bun.spawn` encuentran y lanzan `.cmd`; `node:child_process.spawn` de `.cmd` da `EINVAL` (rompe
  `codex-app-server.ts:124` y `generic-cli.ts`); `kill(-pid)` da ESRCH y `proc.kill` deja huérfano al nieto, `taskkill
  /T /F` mata el árbol; Bun **rechaza** (`ERR_INVALID_ARG_VALUE`) todo argumento con `" & % ^ !`, salto de línea, etc.
  hacia un `.cmd`. Consecuencia: con Codex, OpenCode o Claude instalados por npm (`.cmd`) ninguna tarea arranca en
  Windows, porque el prompt va en argv (`codex.ts:141`, `opencode.ts:75`, `external.ts`) y siempre trae esos
  caracteres; además argv de Windows tope 32 767 caracteres.
  Hecho (`09db2b15`): `killTree` usa `taskkill /T /F` en win32 y `codex-app-server` mata por `killTree`.
  2026-11-16, en el Chrome de Carlos tras WIN.6a y WIN.6c (dashboard reiniciado): Codex responde en Chat ("Hola" →
  "¡Hola! ¿En qué te ayudo?", `app-server`, turno 12,8 s) y en Dev (proyecto orchestos, GPT-6-Luna → "DEV-OK").
  El `app-server` con `node:child_process` ya arranca: el timeout de `initialize` venía de `detached` (WIN.6c), no
  hace falta pasarlo a `Bun.spawn` (WIN.6b descartado). Evidencia: `docs/done/evidence/WIN.6-live.json`.
  Falta (cambio de varios motores, espera GO): prompt por stdin donde el CLI lo acepte, o resolver el shim `.cmd` de
  npm a `node script.js`/`.exe`; lanzar con `Bun.spawn` en `codex-app-server` y `generic-cli`; fixtures de test
  multiplataforma (PATH con `delimiter`, CLIs falsos `.cmd`).
  Avance del 2026-11-18: el launcher del catálogo y `codex exec` usan la ruta que detecta el PATH en ejecución.
  Validado con shims de prueba en el clon Windows. Sigue pendiente Claude/OpenCode vía `.cmd`.
- [ ] **WIN.6d — Claude y OpenCode instalados por npm (`.cmd`) arrancan tareas en Windows.** (WIN.6, lo que queda de
  "Falta") Prompt por stdin donde el CLI lo acepte o shim `.cmd` resuelto a `node script.js`/`.exe`
  (`opencode.ts:75`, `external.ts`); `generic-cli` con `Bun.spawn`; fixtures multiplataforma (PATH con `delimiter`,
  CLIs falsos `.cmd`). Espera GO (varios motores).
- [ ] **WIN.7 — Scripts de desarrollo en Windows.** (WIN.1 fase 1, baja prioridad: no los usa el usuario final)
  `adversarial-review`, `mutation-test-shard`, `startup-guard`, `session-status`, `context-adapters`.
- [ ] **WIN.11 — Probar OrchestOS con IA local (Ollama) en Windows.** (Carlos, 2026-11-16: "si tengo una AI local
  quiero ver qué tal funciona") En el PC Windows hay Ollama 0.9.0 con `qwen2.5-coder:7b`. OrchestOS ya tiene la sesión
  de Chat de agente `local`, que exige un modelo `ollama/*` (`dashboard/handlers/chat.ts:1465`, cliente
  `dashboard/llm/clients.ts`). Probar en vivo: (1) que el dashboard detecte Ollama y liste el modelo; (2) un turno de
  Chat local (respuesta, latencia, que se guarde en la sesión); (3) si el rol lo permite, una tarea con el modelo
  local. Anotar qué funciona y qué no (calidad de un 7B frente a Claude/Codex, tiempos); cada fallo, un ítem propio.
- [ ] **WIN.20 — Rojos de Windows que pueden ser producto.** (WIN.17, 2026-11-16) Aislar antes de arreglar:
  `context-update-safety` 3 (`--force` no reemplaza `AGENTS.md`), `action-approvals` 3 (clasificación de comandos y
  diffs de Codex), `worktree-contract` 3 (uno es fixture: `out*.txt` no es un nombre válido en Windows; los otros dos,
  merge con exclusiones y renombres), `contract` "attempts every rollback", `tasks-api-init` 1 (crear la primera
  tarea sin init) y `usage-endpoint` 1 (agrupar por día local). Producto roto → arreglo con test; test POSIX → WIN.18.
  Avance del 2026-11-18: fixtures de aprobación, worktree, rollback, primera tarea y zona horaria corregidos.
  `context --force` pasa aislado y falló durante la cobertura base con exit 0 y sin escribir.
  Falta reproducir esa diferencia. [Verificación focalizada](docs/done/evidence/WIN.18-21-local.md).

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

→ [cerrados de ACT](docs/done/bloque-ACT.md)
→ [cerrados de CHK](docs/done/bloque-CHK.md)
→ [cerrados de CMD](docs/done/bloque-CMD.md)
→ [cerrados de MSG](docs/done/bloque-MSG.md)
→ [cerrados de AT](docs/done/bloque-AT.md)
→ [cerrados de DOC](docs/done/bloque-DOC.md)
→ [cerrados de H](docs/done/bloque-H.md)
→ [cerrados de I](docs/done/bloque-I.md)
→ [cerrados de R](docs/done/bloque-R.md)
→ [cerrados de S](docs/done/bloque-S.md)
→ [cerrados de ERP](docs/done/bloque-ERP.md)
→ [cerrados de CI](docs/done/bloque-CI.md)
→ [cerrados de CX](docs/done/bloque-CX.md)
→ [cerrados de MR](docs/done/bloque-MR.md)
→ [cerrados de GOV](docs/done/bloque-GOV.md)
→ [cerrados de UI](docs/done/bloque-UI.md)
→ [cerrados de CTX-GUARD](docs/done/bloque-CTX-GUARD.md)
→ [cerrados de SEC](docs/done/bloque-SEC.md)
→ [cerrados de OC](docs/done/bloque-OC.md)
→ [cerrados de ADE](docs/done/bloque-ADE.md)
→ [cerrados de AUD](docs/done/bloque-AUD.md)
→ [cerrados de SES](docs/done/bloque-SES.md)
→ [cerrados de USO](docs/done/bloque-USO.md)
→ [cerrados de LRN](docs/done/bloque-LRN.md)
→ [cerrados de DEV](docs/done/bloque-DEV.md)
→ [cerrados de ONB](docs/done/bloque-ONB.md)
→ [cerrados de RUN](docs/done/bloque-RUN.md)
→ [cerrados de UI / Sprint 30](docs/done/sprint-30.md)
→ [cerrados de Sprint 1](docs/done/sprint-01.md)
→ [cerrados de Sprint 2](docs/done/sprint-02.md)
→ [cerrados de Sprint 3](docs/done/sprint-03.md)
→ [cerrados de Sprint 4](docs/done/sprint-04.md)
→ [cerrados de Sprint 5](docs/done/sprint-05.md)
→ [cerrados de Sprint 6](docs/done/sprint-06.md)
→ [cerrados de Sprint 7](docs/done/sprint-07.md)
→ [cerrados de Sprint 8](docs/done/sprint-08.md)
→ [cerrados de Sprint 9](docs/done/sprint-09.md)
→ [cerrados de Sprint 10](docs/done/sprint-10.md)
→ [cerrados de Sprint 11](docs/done/sprint-11.md)
→ [cerrados de Sprint 12](docs/done/sprint-12.md)
→ [cerrados de Sprint 13](docs/done/sprint-13.md)
→ [cerrados de Sprint 14](docs/done/sprint-14.md)
→ [cerrados de Sprint 15](docs/done/sprint-15.md)
→ [cerrados de Sprint 16](docs/done/sprint-16.md)
→ [cerrados de Sprint 17](docs/done/sprint-17.md)
→ [cerrados de Sprint 18](docs/done/sprint-18.md)
→ [cerrados de Sprint 19](docs/done/sprint-19.md)
→ [cerrados de Sprint 20](docs/done/sprint-20.md)
→ [cerrados de Sprint 21](docs/done/sprint-21.md)
→ [cerrados de Sprint 22](docs/done/sprint-22.md)
→ [cerrados de Sprint 23](docs/done/sprint-23.md)
→ [cerrados de Sprint 24](docs/done/sprint-24.md)
→ [cerrados de Sprint 25](docs/done/sprint-25.md)
→ [cerrados de Sprint 26](docs/done/sprint-26.md)
→ [cerrados de Sprint 27](docs/done/sprint-27.md)
→ [cerrados de Sprint 28](docs/done/sprint-28.md)
→ [cerrados de Sprint 29](docs/done/sprint-29.md)
→ [cerrados de SET](docs/done/bloque-SET.md)
→ [cerrados de TRUST](docs/done/bloque-TRUST.md)
→ [cerrados de CHAT](docs/done/bloque-CHAT.md)
→ [cerrados de SKILLS](docs/done/bloque-SKILLS.md)
→ [cerrados de CFG](docs/done/bloque-CFG.md)
→ [cerrados de TCLI](docs/done/bloque-TCLI.md)
→ [decisiones de Carlos](docs/done/decisiones.md#entregable-rapido) — Fase 2
→ [decisiones de Carlos](docs/done/decisiones.md#ruta-erp) — Fase 2
→ [decisiones de Carlos](docs/done/decisiones.md#i-0-el-orden) — Fase 1
→ [decisiones de Carlos](docs/done/decisiones.md#sprint-30-decision) — Fase 1
