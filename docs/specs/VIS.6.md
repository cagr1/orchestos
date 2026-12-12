# VIS.6 · Señalar, pedir y ver el cambio

GO de Carlos, 12-12, para especificar el recorrido y revisar Settings. Implementación pendiente.
Base revisada en `6397245e`. La medida de éxito de NORTE.2 sigue siendo menos de dos minutos
entre señalar y ver el cambio en la web real.

**[Abrir la guía interactiva](VIS.6.html)** en un navegador local. Pulsa ▶, elige «Reservar mesa»,
escribe «Cambia el botón a terracota», amplía con Browser, entra por ⚙ y vuelve. Pulsa ↑.
Prueba ◷ con la página abierta. El ejemplo usa datos en memoria, respuesta y color prefijados.
Solo ilustra estas acciones. Las flechas, la dirección y la navegación lateral restante son decorativas.
La banda de instrucciones pertenece a la maqueta. El producto conserva sus componentes y temas.

## Lo observado

Inspección con Chromium y dashboard real, proyecto temporal cafe-alto, sin sesión previa de usuario.
`gate:evidence` con etiquetas `vis6-look` y `vis6-start`, ancho 1280 y 1440, alto 900.

| Situación | Hallazgo | Decisión |
| --- | --- | --- |
| Proyecto vacío | Una frase en el centro manda a la terminal. | Dejar la dirección disponible y ofrecer recientes. |
| Script dev sin dependencias instaladas | Un Start centrado sobre `npm install && npm run dev`. Con URL, el código lo ubica junto a la dirección. Son variantes excluyentes. | Una sola posición para el control. Mantener visible el coste de instalar. |
| Dev dividido | Dos pestañas parecen activas. El textarea mide 386 y 546 px respectivamente. Sin página cargada no hay iframe que medir. | Separar foco de panel y sesión destinataria. Medir el iframe cargado en el gate. |
| Settings desde Dev | En este ensayo abrió Projects → cafe-alto → Tasks. App agrupa Editor, Chat y Notifications. Chat usa filas compactas y controles a la derecha. | Entrada directa desde Browser, sección buscable junto a Chat y retorno al mismo trabajo. |

## Guía de composición

| Superficie | Izquierda | Centro | Derecha |
| --- | --- | --- | --- |
| Cabecera Dev | Sesiones, archivos y Browser | Espacio flexible | Selector de disposición con tres iconos |
| Navegación | Atrás, adelante, recargar | Dirección flexible | Señalar, menú ⋯ con acceso a ajustes |
| Lienzo vacío | | Hasta cinco sitios recientes, alineados por dominio | |
| Lienzo activo | | Web sin superposiciones permanentes | Composer solo al pedirlo en Browser |
| Pie del Browser | ▶ o ■ y estado del servidor | Espacio libre | ◷ con página abierta |
| Pie global | Uso y actualizaciones | | Controles globales existentes |

El pie local pertenece al panel, encima del global. Reservar 36–38 px en el flujo normal. No cubrir el
último botón de la web ni la bandeja. Iconos Lucide de 14–16 px en blancos de al menos 28 × 28 px,
márgenes de 8–12 px, separación de 4–8 px. Foco visible, tooltip también al teclado y nombre accesible
con verbo. Una sola acción acentuada por grupo. En ejecución, ■ neutro, con énfasis al enfocar.
En un panel estrecho cede primero la información secundaria. Mantener dirección, selector y servidor
operables. Mostrar el comando completo en el detalle accesible si se trunca.

Usar tokens de tema, Button, Tooltip, menús y filas vecinos. En `lib/springs.ts:12` ya hay tres
niveles. Reutilizar fast para respuesta, moderate para popover y slow para cambio de disposición.
Probar visualmente 120/180/240 ms como referencia perceptiva. Evitar retocar los resortes globales
para igualar una curva. Solo opacidad y transformación, sin escalar la web ni animar el ancho del iframe.
Con movimiento reducido, cambio inmediato y una forma estática que comunique el estado.

## Entregas en orden

Rutas de interfaz relativas a `src/dashboard/app/src/`. Abrir un ítem y spec de ejecución por entrega
antes de delegar. Separar evidencia y commit. Mantener este documento como referencia durante el lote.

### 1 · Foco y señales

- `components/dev/DevSessionTabs.tsx:197,255–276`, `App.tsx:2487,2633`. Browser responde a clic,
  Enter y Espacio. En Split lleva el foco al panel sin recargar ni cambiar el destinatario. Elegir
  sesión devuelve el foco a su editor. Una sola pestaña seleccionada por tablist, también por teclado,
  asociada a su panel. En Split distinguir el panel con foco de la sesión que recibe el mensaje.
  Cerrar Browser devuelve el foco a la sesión y conserva el servidor.
- `components/common/AgentStatusIcon.tsx:70–108`, rama `indicator` de render. Conservar los arcos de trabajo
  y delegación. Listo sin ver usa punto, aprobación rombo, fallo X. Reservar 9–10 px para los glifos
  si 6 px no bastan. Revisar en gris al 100 %, en sidebar, proyecto y pestaña. Mantener nombres y tooltip.
- `components/layout/CliUpdatesEntry.tsx:64–90`, `ShellStatusBar.tsx:182`. Aprovechar el contador
  existente. Reproducir primero el aviso superpuesto con actualización disponible. Si aparece,
  concentrar allí el aviso pasivo sin ocultar fallos ni el resultado solicitado. No se vio en el ensayo
  aislado. Si no se reproduce, conservar la entrada y registrar el caso como no verificado.

### 2 · Pie de servidor

`components/dev/DevPreviewPanel.tsx:399–466,578–592,783–804`. Sustituir las dos ramas Start y la
frase de terminal. Reutilizar detección, listado y acciones existentes de Dev. Fuente de verdad en
`src/dashboard/dev-processes.ts:39,126,150,207`. Respetar NORTE.2.14 e INS-2026-038.

| Estado real | Pie y acción |
| --- | --- |
| Sin comando ni proceso | Icono de terminal que abre la terminal del proyecto. La dirección admite una URL. Al aparecer comando ofrecer ▶ sin recargar. |
| Listo | ▶ con nombre accesible “Start server” ejecuta una vez el comando detectado. Mostrarlo en una línea. Si incluye instalación, conservar visible esa parte incluso en ancho mínimo. |
| Iniciando | Progreso y “Starting”. Desactivar segundo envío desde el primer gesto. Un proceso ya vivo sin URL sigue en espera, sin ofrecer otro arranque. |
| Activo | ■ “Stop server” detiene solo el proceso gestionado del proyecto. El estado abre su terminal. Usar el puerto si la dirección no lo muestra. |
| URL externa o manual | La URL por sí sola nunca habilita detener. El control siempre identifica al servidor del proyecto, independiente de la página visitada. |
| Salida o error | Una línea con motivo, acceso al log y reintento cuando ya terminó. Si sigue vivo sin URL, permitir inspeccionar y detener. Conservar página y borrador. |

Abrir, restaurar, elegir reciente o entrar en Settings generan **cero POST de arranque**. Usuario y agente
comparten una entrada por proyecto. Seguir el reemplazo vigente e ignorar eventos tardíos del anterior.
No inferir éxito del clic ni del HTTP inicial. No iniciar un bucle de sondeo adicional, introducir un
segundo gestor, ejecutar texto de una URL ni modificar permisos, proxy, sandbox o herramientas del agente.

### 3 · Recientes y Settings → Browser

- `DevPreviewPanel.tsx:71–89,301–334,676–732`. Registrar tras navegación principal confirmada por el
  mecanismo existente. Guardar hasta cinco **orígenes** HTTP(S) únicos por proyecto en almacenamiento
  local, último primero. Usar el origen de destino, nunca el del proxy. Excluir credenciales, URLs
  internas del dashboard, errores, redirecciones intermedias y entradas tecleadas sin visitar.
  Sin ruta, parámetros, fragmentos, títulos, favicons remotos ni capturas. Volver a un sitio abre su raíz.
  Si no se puede confirmar la navegación, omitirla. Ignorar datos corruptos y operar en memoria si falla
  el almacenamiento. Esta lista es independiente de la URL activa y de atrás/adelante.
- Mostrar la lista una vez en el lienzo vacío. Con página abierta, ◷ despliega el mismo listado
  sobre el pie. Flechas, Enter, Escape y devolución de foco. Sin datos, dejar la dirección como
  entrada principal. Quitar una entrada desde su fila. No enviar el historial al modelo ni al servidor.
- `components/settings/OrchestSettingsView.tsx:249–269,880,1955–1962,2412`. Añadir Browser entre Chat
  y Notifications con Globe, al índice EN/ES y al destino inicial. Buscar por navegador, browser,
  servidor, server, recientes e historial. Desde ⋯ abrir directamente la sección. Back to app recupera
  proyecto, sesión, disposición, dirección, selección, borrador y foco. Mantener intactas las entradas
  a Tasks y otras secciones desde sus accesos actuales.

| Ámbito y fila | Valor inicial y efecto |
| --- | --- |
| App · Recent sites | Activo. Al apagar, ocultar y suspender el registro en todos los proyectos. Conservar los datos hasta borrado explícito. |
| Proyecto activo · Server | Comando detectado de solo lectura, o raya si falta. Sin editor de shell ni ejecución desde Settings. |
| Proyecto activo · On launch | Follow server mantiene el seguimiento actual. Keep page conserva una página ya abierta cuando aparece otro servidor y permite abrirlo desde el pie. En vacío mostrar el servidor en ambos casos. |
| Proyecto activo · History | Clear… confirma con nombre del proyecto. Vaciar solo sus recientes, incluso si están desactivados. Preservar sesión, URL activa y datos del sitio. |

Mostrar el nombre del proyecto una vez sobre el segundo grupo. Ocultarlo si falta proyecto.
Persistir preferencias locales al cambiar y comprobar el consumidor tras recarga. Reutilizar filas de
Chat y su patrón de persistencia. Viewport, recarga fuerte, copiar URL y abrir fuera siguen en Browser.
Evitar otra pantalla, una preferencia por cada botón o reordenar todos los ajustes.

### 4 · Disposición y edición continua

`App.tsx:204–234,913,2390,2487,2633–2641`, `components/dev/dev-browser.ts:3–34`,
`components/dev/OrchestDevWorkspace.tsx:1156–1169`, `lib/composer-drafts.ts:3`, `DevPreviewPanel.tsx:801`.

- Al abrir Browser por primera vez usar Split. Recordar la última disposición abierta por proyecto
  y mantener por separado si está cerrado. Migrar el booleano anterior a Split cuando valga true.
  Chat oculta la web, Split mantiene el divisor y Browser pliega el lateral a unos 52 px. Un gesto
  para volver a Split. Restaurar la anchura previa y el inspector según la regla existente.
- Conservar un único iframe y un único composer por sesión activa al alternar disposición. En Browser,
  señalar abre el composer y enfoca la escritura con el adjunto preparado. Ancho máximo 620 px y margen
  de 16 px. Anclar abajo salvo colisión con la selección, entonces arriba. Si no cabe, reservar espacio
  y desplazar lo mínimo. Escape repliega y permite recuperar. No enviar sin una acción explícita.
- Mantener texto, adjuntos listos y en carga, agente destino y posición de lectura. Al elegir otro agente
  adjuntar la selección a su propio borrador, sin trasladar el texto ajeno. Si falla el envío, permitir
  reintento sin duplicar. Si cambia el DOM y ya no se reconoce el nodo, conservar la captura y ofrecer
  volver a señalar. Al aceptar, retirar la marca enviada y dejar el cambio visible. Estado y acceso a
  aprobación o fallo siguen disponibles con el lateral plegado. El agente puede terminar en cualquier vista.

## Prueba para aceptar el lote

1. Antes de modificar selectores revisar `DevPreviewPanel.test.tsx:147,238–273`, `dev-browser.test.ts`,
   `composer-drafts.test.ts`, `AgentStatusIcon.test.tsx` y `scripts/ui-gate/flows/dev-session-tabs.mjs`.
   Buscar los textos anteriores en producto, tests, flujos y ensayos. Probar por nombre accesible y
   efecto real. Cubrir teclado, movimiento reducido, temas, recientes privados por proyecto y recarga.
2. En dashboard aislado probar proyecto vacío, script con dependencias, sin dependencias, fallo, URL
   externa y dos proyectos. Observar solicitudes, proceso y terminal. Doble clic → un arranque.
   Reemplazo por agente → misma entrada. Cerrar panel → sigue vivo. Stop → termina el proceso correcto.
3. Grabar en 1280 × 800 y 1440 × 900, zoom 100 %. Misma web y tarea en Split y Browser. Medir
   `iframe.clientWidth`, clics, cambios de foco y tiempo hasta el cambio. En Browser con viewport
   adaptable apuntar a ≥90 % del ancho de ventana. Seleccionar un botón inferior, escribir, ir a Settings,
   volver, alternar vista y enviar. Exigir cero pérdidas, cero envíos dobles y elemento visible al escribir.
4. Repetir con dos sesiones y una aprobación. Verificar respuesta del agente real y cambio en la web,
   inspeccionar capturas y confirmar limpieza de procesos y datos de prueba. Typecheck, lint, pruebas
   relevantes y flujos afectados según AGENTS.md. La maqueta nunca sirve como evidencia del producto.

Fuera del lote quedan cambiar el valor inicial, comparación de recortes, numeración avanzada,
configuraciones múltiples de servidor y comunicación entre agentes. La interfaz observa el trabajo
del agente sin añadir pasos al agente para que la interfaz funcione.

## Fuentes y límites

- Vault **INS-2026-038**, candidato. Identidad compartida del servidor y arranque explícito.
- [T3 Code · Browser](https://t3.codes/docs/browser) relaciona hilo, vista previa y preferencias de Browser.
- [Orca · Design Mode](https://orca.dev/docs/browser/design-mode) conecta el elemento con el contexto visual del agente.
- [Claude Code Desktop](https://code.claude.com/docs/en/desktop) documenta la gestión del servidor desde Preview.

La posición inferior, los cinco sitios y la geometría son propuestas para OrchestOS. No se verificó
esa disposición exacta en los escritorios de Orca o Claude.
