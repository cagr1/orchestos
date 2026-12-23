# UX.3 — Dictado en Chat y Dev

Criterio: ciclo de captura con carreras (cancelar, cambiar de sesión, resultado tardío) y ejecución de un binario con datos del navegador.
Producto: `docs/specs/UX.md` § 04 y las decisiones de Carlos en `PLAN.md` (UX.3). Donde difieran, manda `PLAN.md`.

## Medido (macOS M5, 12-23, whisper.cpp 1.9.6, voz sintética es)
- `base` falla palabras; `small` y `small-q5_1` (190 MB) aciertan casi todo en 0,5–1 s; `large-v3-turbo-q5_0` tarda 1,2–2 s y no mejora.
- Modelo: `ggml-small-q5_1.bin`, sha256 `ae85e4a935d7a567bd102fe55afc16bb595bdb618e11b2fc7591bc08120411bb`.
- **En silencio todos inventan texto** ("¡Suscríbete!"): sin voz no se llama al motor.
- Windows (CI, sin GPU): `small-q5_1` 8,2 s, `small` 6,2 s, `large-v3-turbo-q5_0` 37 s; las tres aciertan la frase.
- `-f -` lee el WAV de stdin; el texto solo sale por stdout con `-otxt -of -`.

## Contrato (fijo; lo usan las dos partes)
- `GET /api/dictation` → `{ ready: boolean, missing: ('engine'|'model')[], canInstall: boolean, requirement: string|null, install: { state:'idle'|'running'|'done'|'failed', message?: string } }`
- `POST /api/dictation?lang=es|en|auto`, cuerpo WAV PCM16 mono 16 kHz, `Content-Type: audio/wav` → `{ text }`. Errores `{ error }`: 400 WAV o idioma inválido, 413 más de 10 MB (~5 min), 422 `No speech detected`,
  429 otra transcripción en curso, 503 falta motor o modelo, 500 fallo o tope de 60 s.
- `POST /api/dictation/install` → el estado de `install`.

## Motor abierto mientras se habla (12-23, pedido de Carlos: rápido sin castigar 8 GB de RAM)
`POST /api/dictation/prepare?lang=&id=` abre `whisper-cli` al empezar a escuchar: carga el modelo y espera el audio por stdin. La respuesta queda pendiente; abortarla (Escape, cambio de
sesión, recarga, pestaña cerrada) mata el motor. `POST /api/dictation` usa el abierto con su mismo `id` o, si no hay, abre uno. Uno como máximo (429 si otro dictado está transcribiendo: ese abrirá el suyo al confirmar); tope 6 min; termina al entregar el texto.
Medido en M5: espera tras ✓ de 0,52–0,66 s a 0,33–0,37 s; ~430 MB solo mientras se habla, pico ~560 MB (igual que antes) y 0 después. Descartado: motor residente 5 min (440 MB retenidos).

## Parte A — servidor
Nuevos `src/dictation/{engine,install,wav}.ts` con sus tests, `src/dashboard/handlers/dictation.ts`, rutas en `src/dashboard/server.ts` junto a `/api/system/browser/install`.
1. `engine.ts`: motor = `whisper-cli` en PATH o en `<orchestosHome()>/.orchestos/whisper/`; modelo en esa misma carpeta. Disponibilidad por `ToolchainProbe` inyectable (`src/detect/roadmap-profile.ts`); ningún test
   lanza el binario real. Spawn con array de argumentos, sin shell; audio por stdin; **nada de audio en disco ni texto dictado en logs o errores**. Al abortar la petición o pasar 60 s, se mata el proceso.
2. `wav.ts`: valida la cabecera (PCM16, mono, 16 kHz, tamaño real) y `hasSpeech`: al menos 150 ms de tramos de 30 ms con RMS ≥ 0,015. Silencio y ruido de amplitud 0,01 → false.
3. `install.ts`: patrón de `src/browser/install.ts` (una a la vez, runner inyectable). Solo por clic. macOS: `brew install whisper-cpp` si hay `brew`; sin él, `canInstall:false` y `requirement:'Homebrew'`.
   Windows x64: `https://github.com/ggml-org/whisper.cpp/releases/download/b5907/whisper-bin-x64.zip`, sha256 `ecca07b277d943e9b9f4712856a144b857271a6b333104e511e1988e80db582b`. Otros: `requirement:'whisper-cli'`.
   Se descomprime con `%SystemRoot%\System32\tar.exe` (el `tar` de Git no abre zip).
   Modelo: `https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small-q5_1.bin`. Descarga a `.partial`, comprueba sha256 y renombra; si no coincide, borra y falla. Lo ya instalado no se baja otra vez.

## Parte B — interfaz
Nuevos en `src/dashboard/app/src/`: `api/dictation.ts`, `lib/dictation-audio.ts` (captura, medición, WAV), `lib/use-dictation.ts` (estados), `components/common/DictationBar.tsx`; tests de la lógica pura. Se tocan
`AgentComposer.tsx` (sirve a Chat y Dev), `lib/chat-settings.ts` y su página de Settings (`dictationLanguage: 'es'|'en'|'auto'`, por defecto `es`, etiqueta "Dictation").
1. Botón micrófono junto a enviar, `aria-label="Dictate"`; oculto en modo shell. Al pulsar: primero `GET /api/dictation`; si no está listo, "Setup" con lo que falta y botón Install (o el requisito); solo si está listo se pide permiso.
2. Estados `idle → requesting → listening → transcribing → idle`, más `setup` y `error`. "Listening", reloj m:ss desde el primer audio (monotónico, `aria-hidden`), onda, X y ✓ aparecen solo con audio activo. Se paran solos a los 5 min.
3. Fila sobre el texto dentro del mismo recuadro; en ancho compacto la onda baja a una segunda línea. Durante el dictado no se ve enviar, el borrador sigue visible y Enter no envía. Tras ✓: "Transcribing".
4. Onda: hebras finas con `var(--app-accent)`, amplitud por RMS real (ataque 60 ms, caída 220 ms); en silencio, línea basal. Movimiento reducido: medidor discreto. El `requestAnimationFrame` se cancela al salir.
5. Texto: se inserta en la selección guardada al empezar, con un espacio si hace falta, y queda el foco al final. Un solo Ctrl/Cmd+Z lo quita (`document.execCommand('insertText')` sobre el textarea enfocado; si devuelve false, `setInputText`).
   Si el borrador cambió, se inserta en el cursor actual. **Nunca envía.**
6. Escape o X cancela y conserva borrador, adjuntos y modelo. Cambiar de sesión o proyecto, desmontar o perder el dispositivo: se paran las pistas, se cierra el `AudioContext`, se aborta la petición y se ignora lo tardío (token por intento, también
   si el permiso llega después de cancelar).
7. Errores en una línea con acción: permiso denegado, sin micrófono, sin voz, fallo del motor. El teclado sigue disponible siempre.

## No tocar
Envío, cola, adjuntos y comandos del composer; `src/verify`, `src/run`, `scripts/norte` (otra sesión). Sin dependencias nuevas. Textos de UI de 1–2 palabras. No commitear.

## Se verifica
- Ejecutor: `bun run typecheck`, Biome y sus tests.
- Cerebro: `ui:gate dictation` con el WAV `scripts/ui-gate/fixtures/dictation/factura-es.wav` como micrófono de Chromium y el motor real: inserta "número de factura", cero envíos, Escape conserva el borrador, silencio, permiso
  denegado, cambio de sesión y pistas `ended`, en Chat y Dev. Windows: hecho, run 51385878554 (la sonda ya se borró). Micrófono físico: Carlos.
