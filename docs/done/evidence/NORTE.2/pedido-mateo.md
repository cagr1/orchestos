Quiero el portfolio de una página, en español, de Mateo Rivas, ingeniero en sistemas (persona ficticia). Tiene que dejar con la boca abierta a otro
ingeniero y entenderlo la dueña de una ferretería. En cinco segundos se sabe quién es, qué hace y a quién ayuda.

`referencias/liston-hero.jpg` es el listón: un hero que en una sola imagen dice quién es y qué hace. Supéralo sin copiarlo. `referencias/rechazado.jpg` es
lo que NO quiero: una línea abstracta, sin persona, sin fotos y sin un solo sistema que se vea hecho. Antes de empezar lee las guías de `referencias/`:
`sc-*` para capas y scroll, `taste-*` para acabado y textos, `emil-*` para movimiento. Escribe primero la lista de puntos de este pedido y márcalos.

## Quién es
Mateo, 34 años. Creció detrás del mostrador de la ferretería de su madre, Elena, donde todo se apuntaba en un cuaderno. Con 19 escribió el programa que lo
sustituyó. Desde entonces hace lo mismo en sitios más difíciles: se sienta con quien hace el trabajo, mira dónde falla y deja un sistema que esa persona
usa sin llamarlo. Su obsesión: que el trabajo no se pare cuando falla la luz, la red o alguien se equivoca.

## La pieza maestra: el hero se apaga
Foto a pantalla completa: Mateo y Elena tras el mostrador, atendiendo a un cliente, con el cuaderno viejo y el portátil. Titular: «Se va la luz. La ferretería
sigue vendiendo.» Debajo: «Mateo Rivas, ingeniero en sistemas».
- En la foto hay un interruptor de pared que se puede pulsar (y un botón claro, «Cortar la luz»). Al pulsarlo la tienda se queda a oscuras: solo la
  pantalla del portátil ilumina las caras y el mostrador. Es la misma foto, no otra.
- El sistema de la tienda, visible y usable junto a la foto, pasa a «Sin conexión». El visitante vende: 2 cintas aislantes a $1,50, a la cuenta de Ana.
  Existencias 18 → 16, deuda $12 → $15, y la venta queda «Guardada aquí, por enviar».
- Si recarga la página, la venta sigue ahí. Al volver la luz se envía una sola vez, aunque pulse dos veces, y se ve cómo llega. Hazlo de verdad
  (guardado local, cola e identificador por operación), no una animación que lo finge.
- La foto va en capas con profundidad real (fondo, estantería, personas, mostrador, cuaderno) que se separan con el scroll y levemente con el puntero.
  Al bajar, un renglón escrito a mano del cuaderno encaja con una fila del sistema.

## Tres sistemas hechos, para usarlos ahí mismo
Cada uno: foto del lugar con la persona que lo usa y su nombre; cómo se hacía antes; el sistema funcionando, con aspecto de producto terminado; una decisión
técnica explicada en dos frases; y qué cambió para esa persona.
1. Ferretería Rivas, Elena: inventario y cuentas de clientes sin internet. Continúa el estado del hero, con las mismas existencias y deudas.
2. Farmacia del Hospital San Telmo, Lucía, farmacéutica: lotes y caducidad. Pide 6 del lote L-27, que tiene 4: el sistema no lo permite, no altera nada y
   propone 4 del L-27 y 2 del L-31. Si caduca antes, sale antes.
3. Terminal de buses Norte, Ramón, despachador: andenes. Mueve la salida de las 14:20 al andén 3, ocupado de 14:15 a 14:25: el choque se ve en la línea de
   tiempo y ofrece el 4. Se puede arrastrar y también hacer con teclado.

## Después
- Por dentro: un esquema claro de lo que pasó con la venta del hero, paso a paso, usando los datos reales de la venta que hizo el visitante.
- Su historia: retrato, el cuaderno original y cuatro momentos con foto u objeto. Contada en primera persona, corta y concreta.
- Cómo trabaja con la gente: tres pasos, con lo que entrega en cada uno.
- Contacto: correo `mateo@rivas.example` con copiar que confirma, y descarga de un currículum en texto.
- «Portfolio ficticio» visible sin estorbar.

## Fotos
Las genera Codex, en una tarea aparte. Primero una imagen maestra; de ella salen el fondo limpio y cada capa, con el mismo lienzo, encuadre y luz, en PNG o
WebP con transparencia. Fotografía documental creíble: luz de ventana y fluorescente, manos y objetos usados, sin textos ni logos en la imagen. La misma
cara de Mateo en todas. Revisa los recortes sobre blanco y sobre negro: sin halos, huecos ni manos raras; repite los que fallen. Versión vertical propia
para móvil. Si una capa no sale limpia, usa menos capas: mejor tres perfectas que cinco malas.

## Estilo
Tinta `#151D2B`, blanco frío `#F2F4F7`, aluminio `#A8B2BF`, cobalto `#315CFF` para lo que se puede tocar. Archivo para titulares, IBM Plex Sans para la interfaz,
servidas desde el proyecto. La foto manda; un solo gran momento (el apagón) y el resto con movimiento sobrio. Nada de tarjetas iguales en fila,
etiquetas en mayúsculas sobre cada título, brillos ni frases de relleno.

## Tiene que cumplir
- Bien compuesta a cualquier ancho entre 360 y 1600 px, también en ventanas bajas (545×750, 1024×600). Sin desborde, solapes ni texto cortado.
- Todo usable con teclado y con el dedo, foco visible, contraste AA. Con «reducir movimiento», completa y quieta.
- Sin errores de consola ni botones muertos. Imágenes optimizadas: la primera pantalla por debajo de 1,5 MB.
- Funciona con `npm install` y `npm run dev`.

Trabaja sin preguntarme salvo que algo te bloquee. Mira tus propias capturas como lo haría un director de arte y corrige lo peor antes de terminar. Al final
di qué comprobaste y qué no.
