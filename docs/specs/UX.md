# Supervisar el trabajo sin perder el hilo

OrchestOS · Propuesta de producto · 15 dic 2026 · Chat y Dev

**Selección de Carlos · revisión 02.** Incorporar la separación completa del panel derecho con accesos solo por icono, las microanimaciones de actividad y el dictado con onda, Listening y tiempo. Mantener la identidad actual de OrchestOS. La factura es un ejemplo. El mini diff continúa como propuesta anterior. Ajustes es una exploración independiente. Colores, marca, navegación de proyectos, cronología completa y demás detalles de la imagen quedan fuera de esta selección.

**Prueba de éxito.** Pido que corrija el cálculo de una factura. Mientras el agente lee, edita y prueba, puedo ver qué hace, comprobar el cambio exacto y contrastarlo con la factura abierta en Browser. Dicto una corrección sin perder el borrador ni la pantalla. Cada paso funciona también con teclado.

## Evidencia del recorrido

Chromium con Playwright en localhost:4242. Chat → Dev → Prueba4 → Browser → arrastre → ventana estrecha → Browser ampliado → Split → actividad histórica. El aviso de actualización mostraba 3f4b4ff → 80c360f. Referencias de código en el árbol 80c360f3. No se reinició el dashboard ni se lanzó un turno nuevo. El destino local de la vista previa estaba caído. Las transiciones en vivo y el dictado son propuestas.

- **1440 × 900.** El inspector de archivos empezaba en x=1140. Al abrir Browser, el panel empezó en x=998 y su pestaña en x≈492. El separador de 6 px empezaba en y=44. Al arrastrar, el panel creció de 442 a 672 px y al volver de ampliado conservó ese ancho. Mantener esa continuidad.
- **1280 → 1024 × 768.** Tras el arrastre, a 1024 el encabezado reservó 200 px para navegación y el cuerpo 256. Browser ocupó x=616…1080. Perdimos el menú derecho. El aviso de actualización llegó a tapar la URL a 1440. Al fallar la carga apareció un lienzo blanco con “Preview target unavailable” y un comando separado al pie.
- **Historial.** El grupo “Edited 4 files, fetched 3 pages” contiene dos entradas de main.js y dos de styles.css. A 1024 la ruta absoluta consume el espacio antes del nombre. Las otras tres acciones son navegar, hacer clic y capturar. El texto agregado tampoco describe bien esas acciones.

## 01 · P0 — Un solo reparto de espacio

**Contrato visual.** Tres columnas compartidas desde y=0 hasta la barra de estado. Cabecera de 44 px. Izquierda con proyecto, centro con sesiones, derecha con un selector de herramientas solo con iconos. Mantener la barra de dirección inmediatamente debajo. Una sola herramienta activa en esa columna.

**Selector del panel derecho.** Globo para Browser, terminal con cursor para Terminal y carpeta para Archivos, en ese orden. Sin rótulos, pestaña Browser duplicada en el chat ni barra flotante. Iconos de 17 px sobre áreas de 34 × 34 px. Fondo tonal y línea inferior de 2 px para la selección. Alinear al extremo opuesto ampliar y cerrar. Conservar los accesos actuales a cambios desde Archivos. La barra URL pertenece exclusivamente a Browser. Cambiar de herramienta conserva el terminal en ejecución, carpeta expandida, scroll, historial y selección por proyecto. Animar el indicador 150 ms, sin mover el contenido. Usar tablist, tab, aria-selected, nombres localizados, tooltip al foco y tras 400 ms de hover, flechas, Inicio y Fin. Con movimiento reducido el cambio es instantáneo. Gate adicional con recorrido Browser → Terminal → Archivos → Browser por ratón y teclado, verificando continuidad del iframe y del proceso.

**Retorno.** Al cerrar, restaurar el inspector anterior, el foco y la posición de lectura. En ampliado quitar el divisor inactivo y mantener el acceso de regreso a Split.

- Una sola fuente de anchos para cabecera y cuerpo. Línea de 1 px, zona de arrastre de 10 px centrada, también en la cabecera. Al pasar o enfocar, realce de 2 px en 120 ms sin desplazar contenido. Capturar puntero al arrastrar sobre el iframe. Escape revierte, doble clic restablece, flechas mueven 8 px y Mayús + flecha 32. Separador vertical accesible con valor y límites actualizados.
- Propuesta en píxeles CSS. Navegación inicial 256, mínimo 200. Hilo mínimo 420, Browser mínimo 360. Reservar primero 780 para el par. Si hay al menos 980, limitar la navegación al espacio restante. Entre 780 y 979, plegarla automáticamente. Por debajo de 780 alternar hilo y Browser a ancho completo. Recuperar la preferencia manual al crecer. Incluir bordes en los anchos.
- Al primer uso, Browser toma el 46 % del espacio tras navegación, limitado a [360, mínimo de 1400 y espacio menos 420]. Guardar el ancho elegido al soltar. Al reducir la ventana limitar solo el ancho efectivo. A 1024 con preferencia 256/672 deben quedar 244/420/360. A 1440 vuelven 256/512/672. Si falta espacio, compactar acciones secundarias bajo el menú manteniendo URL, recarga y acceso al menú.
- Al cambiar de disposición conservar instancia, URL, historial, selección, borrador y scroll. No recargar el destino al arrastrar. Aviso de versión pendiente en el área de estado con detalle al pulsar. Ante fallo confirmado del proxy, superficie del tema, destino visible en la URL, estado “Unavailable” y acción “Retry”. Si existe servidor configurado y detenido, “Start” usa USO.106. Durante arranque deshabilitar duplicados. Conservar logs y la URL solicitada. No inferir la caída leyendo el DOM de otra página.

**Dónde.** Rutas de interfaz relativas a src/dashboard/app/src/. App.tsx:2677 y :3081 separan inspector y Browser. components/layout/ShellHeader.tsx:169 consume el ancho del inspector. components/dev/OrcaRightInspector.tsx:523 lo publica y el ResizableAside de Browser tiene almacenamiento propio. Unificar geometría en el contenedor, con components/common/ResizableAside.tsx:96 como interacción. No extender una línea decorativa por encima de controles activos. DevPreviewPanel se monta en App.tsx:3089. Coordinar el aviso con USO.108. Quedan fuera puertos y herramientas del agente de USO.105.1 y USO.107.

**Gate.** A 1440, 1280, 1024, 979, 780 y 779 comprobar borde superior e inferior alineados ±1 px, extremo derecho dentro del viewport, menú pulsable y cero scroll horizontal global. Arrastrar desde y=12 y desde el cuerpo, soltar sobre iframe, regresar de ampliado y recargar. En proyecto de prueba verificar destino caído → Start → página real → seleccionar elemento. Contar cargas del iframe durante arrastre. Repetir con navegación cerrada y al 125 % de zoom.

## 02 · P1 — Qué está haciendo ahora

Una sola línea estable en Chat y Dev. Indicador de 16 px, verbo y objetivo legibles, tiempo con cifras tabulares. Objetivo relativo con nombre completo al final, ruta al enfocar. Conservar el detalle expandible. Ningún movimiento continuo después de terminar.

| Señal confirmada | Texto visible | Movimiento propuesto |
|---|---|---|
| Espera de razonamiento | Thinking | Pulso actual, ciclo de 1,4 s |
| Lectura | Reading · factura.ts | Documento con esquina doblada y haz horizontal que desciende, 900 ms |
| Búsqueda | Searching | Lupa con recorrido corto, 1 s |
| Texto de respuesta | Writing | Cursor que avanza por trazos, 700 ms |
| Escritura de archivo | Editing · factura.ts | Lápiz dibuja una línea, 850 ms |
| Comando o prueba | Running · bun test | Cursor de terminal intermitente, 1 s |
| Vista previa o red | Browsing / Fetching | Arco alrededor del globo, 1,2 s |
| Permiso, error, pausa | Approval / Failed / Paused | Icono fijo y acción existente |
| Fin confirmado | Worked for | Se apaga el movimiento y queda el tiempo una vez |

**Dirección de arte.** Glifos vectoriales con trazo de 1,5 px, caja óptica de 16–20 px y objetivo de texto inmóvil. Al leer, se ilumina el renglón bajo el haz y se desvanece la estela dentro del papel. Al editar, la punta del lápiz deja un trazo. Al responder, el cursor de inserción avanza por segmentos. En terminal parpadea solo el cursor bajo. Diferenciar por silueta aun en captura estática. Confinar el brillo al glifo. Nada de caracteres tipográficos como sustituto del dibujo. Las operaciones terminadas quedan quietas. La demostración muestra estados individuales para evaluar su ritmo.

**Reglas.** Prioridad a bloqueo o error activo, después a herramientas pendientes, texto real y espera. Para concurrencia mostrar la última herramienta activa y +N, expandir para ver las demás. Si falta clasificación, usar “Working”. No deducir pruebas aprobadas de un comando iniciado. Cambiar el texto al recibir el evento y fundir iconos en 120 ms. Agrupar ráfagas de menos de 180 ms solo visualmente. Mantener todos los eventos en el detalle. Al reconectar, reconstruir por turno y paso, sin repetir animaciones de pasos históricos. Respeto a movimiento reducido, anuncio cortés solo del cambio de acción y foco estable. Si el usuario lee arriba, conservar ancla y ofrecer salto al final.

**Dónde y gate.** components/thread/TurnActivity.tsx:135, :178–216 ya clasifica acciones con un ActivityPulse común. components/dev/OrchestDevWorkspace.tsx:450, :827 y :996. Reutilizar esa clasificación y comprobar el camino de Chat. Grabar un turno real que lea, edite, ejecute y responda. Validar un error, una interrupción, actividad paralela, reconexión y movimiento reducido. Comparar eventos recibidos con la etiqueta en pantalla en menos de 250 ms desde recepción. Verificar que no aparece un segundo Thinking durante el texto.

## 03 · P1 — Revisar el cambio en el mensaje

**Dev.** Debajo de la actividad del turno, una fila por archivo modificado con ruta relativa, +altas y −bajas. Primer cambio con hasta seis líneas de diff visibles, dos de contexto cuando quepan. Hasta tres archivos antes de “Show more”. Expandir en sitio con números de línea anterior y nueva, signos además de color y scroll horizontal local. “Open diff” abre esa misma versión en el inspector. Volver recupera Browser y ancla. La respuesta puede seguir llegando. Chat sin proyecto omite la revisión Git.

**Dos niveles.** El registro conserva cada operación en orden y usa verbos para clic, navegación y captura. El resumen cuenta rutas únicas con evidencia de cambios. Para el caso observado deben figurar dos rutas y cuatro operaciones de edición. Solo mostrar cifras de líneas si hay patch verificable. Una edición fallida no suma. Un cambio revertido en el mismo turno queda en la actividad y aporta cero al neto.

**Contrato de datos propuesto.** Identificar por proyecto, sesión, turno, paso y revisión. Obtener el antes y después de cada escritura atribuible desde el adaptador o checkpoint acotado. Guardar ruta anterior y actual, hashes base y final, tipo de operación, patch unificado y estado de cobertura. Calcular el neto del primer antes al último después por archivo solo si la cadena es continua. La clave de revisión evita duplicar eventos al reconectar. Congelar al finalizar o interrumpir y recuperar tras recarga con los mismos permisos e historial del turno. Sin reconstruir desde el árbol actual.

- Si el motor solo informa una ruta, mostrar la operación sin cifras. Si hay edición externa intercalada, comando opaco o bases incompatibles, mostrar “Partial” y solo fragmentos atribuibles. No adjudicar el diff global al agente. En historial previo sin datos conservar el detalle disponible.
- Nuevo, eliminado y renombrado se distinguen. Binarios solo con metadatos. Límite propuesto de 64 KiB de patch por archivo en el hilo, cargar el resto bajo demanda desde una versión autorizada. Si falta, indicar truncado. Aplicar exclusiones de secretos y rutas protegidas antes de persistir o renderizar. Sin acciones de aplicar, deshacer o publicar.

**Dónde y gate.** components/thread/TurnActivity.tsx:135 y :216, components/dev/OrchestDevWorkspace.tsx:138 y :827, components/dev/DevDiffPanel.tsx:194 y :325. Reutilizar el renderizado del panel separando explícitamente el origen por turno del Git de todo el proyecto. Primer paso técnico, registrar en fixture qué evidencia entrega cada motor y localizar el productor de timeline antes de ampliar persistencia. No asumir paridad entre motores.

Probar en un repositorio temporal con una modificación humana previa, dos ediciones sucesivas de una misma línea, un segundo archivo, un fallo y un cambio posterior de otro turno. Comparar el parche histórico contra el antes/después conocido tras recargar. Debe contar una sustitución como +1 −1 incluso al editarla dos veces. Probar cambios concurrentes, archivo nuevo, binario, renombre, truncado y ausencia de patch. Revisar acceso cruzado entre proyectos.

## 04 · Selección de Carlos — Dictar y corregir

**Composición elegida.** En la fila superior del mismo input, micrófono, “Listening”, reloj m:ss tabular desde 0:00, onda horizontal, cancelar y confirmar con iconos X y ✓. Mantener debajo adjuntos, modelo y permisos. Conservar el borrador en memoria durante el dictado. En compacto pasar la onda a una segunda línea interna y mantener botones accesibles. Reloj monotónico desde la captura efectiva, fijo al detener. No anunciar cada segundo al lector de pantalla. Al confirmar, mostrar “Transcribing” hasta disponer de texto editable. El botón habitual de envío solo reaparece tras resolver el dictado.

**Onda.** Varias hebras finas y translúcidas entre cian, azul y violeta con extremos que se afinan, halo inferior tenue. La energía suavizada del micrófono determina la amplitud y la envolvente reciente modula el perfil. En silencio queda una línea basal, sin pulsación inventada. Detener el render al salir. En movimiento reducido queda el nivel discreto. El mock usa una señal sintética y controles para comprobar silencio, cancelación y confirmación.

**Chat y Dev.** Micrófono junto a enviar, con nombre accesible “Dictate”. Al pulsar pedir permiso. Solo al recibir audio activo mostrar duración, cancelar y confirmar. El resplandor nace del borde inferior del compositor y sigue el volumen real. Mantener texto, controles y altura. Referencia visual [Voice Glow](https://libraries.dev/voice). En silencio vuelve a la base, con movimiento reducido usar medidor discreto. Reservar esta señal al micrófono.

- Propuesta inicial de dictado local en el equipo del dashboard mediante un motor local de transcripción, con español como idioma inicial configurable. Detectar disponibilidad de captura y motor antes de pedir permiso. Si falta motor, mostrar “Setup” con el requisito concreto. Sin descarga automática ni envío a proveedores externos. Validar primero una muestra real en macOS y Windows antes de fijar el motor.
- Capturar al pulsar, medir energía con Web Audio, suavizar ataque de 60 ms y caída de 220 ms. Confirmar detiene pistas y transcribe. Insertar en la selección original como texto editable con una sola operación de deshacer. Si cambió el borrador, ofrecer insertar en la posición actual. Nunca enviar automáticamente. Escape cancela y conserva borrador, adjuntos y modelo.
- Al cambiar de proyecto o sesión, cerrar o perder dispositivo, detener captura, liberar pistas y descartar resultados tardíos. Sin audio persistido ni logs de contenido. Denegación, silencio, dispositivo ausente y fallo del motor dejan el teclado disponible y muestran una causa breve con acción. No capturar desde el iframe.

**Dónde y gate.** components/common/AgentComposer.tsx:1641–1661 y :1944, components/dev/OrchestDevWorkspace.tsx:1246. Separar captura, medición y transcripción. Probar con micrófono físico y señal controlada en ambos modos. Dictar “Agrega el número de factura”, comprobar acentos, inserción y cero envíos. Medir silencio frente a voz, denegar permiso, desconectar y cambiar de sesión. Verificar pistas finalizadas y ausencia de tráfico de audio externo. El prototipo visual solo simula amplitud.

## Exploración · Ajustes con vista previa

**Propuesta pendiente de selección.** En el dashboard revisado, Settings separa Appearance, Chat, Browser y Terminal. Propongo abrir Ajustes sobre el espacio de trabajo, conservar las categorías y mostrar el efecto de una preferencia en una escena del propio producto. El primer corte explora Apariencia. Evitar una página de tarjetas con explicaciones y un segundo panel de navegación permanente.

- Acceso desde el engranaje. Mostrar el alcance “Personal” junto al título. Al cambiar densidad, acento o movimiento, actualizar una muestra con actividad y el mismo compositor de voz. Conservar título, foco, borrador y ejecución del trabajo detrás. Sin datos del proyecto en muestras compartidas.
- Agrupar por efecto visible. Elegir densidad con dos segmentos, acento con muestras marcadas y movimiento con selector. Respetar la reducción del sistema como límite. Vista previa inmediata, restaurar valores predeterminados, cancelar con Escape y aplicar de forma explícita. En pantallas estrechas apilar controles y muestra.
- En una futura entrega verificar persistencia por usuario, restauración al cancelar y contraste en ambos temas. La maqueta solo aplica preferencias a la pestaña actual. Proveedores, claves, permisos y configuración compartida quedan fuera.

## Entrega

Orden propuesto según la selección actual 01 → 02 → 04. Retomar 03 y Ajustes cuando se elijan. Mantener el orden de trabajo vigente en NEXT hasta aprobar el lote. Cada entrega requiere tests del comportamiento, typecheck, lint y gate en dashboard real con hogar temporal. Conservar evidencia de geometría y eventos, revisar capturas claras y oscuras y vídeo de movimiento antes de cerrar. Un mock valida la intención visual. El cierre requiere observar el producto y comprobar los datos.

Fuera de alcance del SPEC están el rediseño de modelos, la cola, el rewind, la modificación de permisos de ejecución y la implementación de un ERP. Criterio de diseño tomado de docs/reference/actividad-dev.md y alcance de INS-2026-005 citado por docs/agent-work-protocol.md. La consulta específica del vault no devolvió otros insights aplicables.
