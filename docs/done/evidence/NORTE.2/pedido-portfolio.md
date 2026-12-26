Quiero el portfolio de una desarrolladora ficticia, Noa Vidal, ingeniera de sistemas en tiempo real (streaming de datos, mapas en vivo, audio en
red). Una sola página, en español, con nivel de premio de diseño. La referencia de calidad es https://www.carlosgallardo.dev: recórrela entera antes
de empezar y fíjate en por qué funciona (retícula constante, transiciones entre secciones hechas a medida, SVG propios, un solo color de acento).
No copies nada de ella: ni crema con ámbar, ni portátil, ni placas isométricas, ni disolución en píxeles, ni campo de cruces, ni nombre gigante en
contorno al final. Tiene que verse igual de bien o mejor, y distinta.

La idea: una sola línea recorre toda la página, sin cortarse, y la dibuja el scroll. Empieza escribiendo el nombre, y en cada sección se convierte en
lo que esa sección cuenta. Al subir, se desdibuja.

1. Portada: la línea traza "Noa Vidal" y queda vibrando como una señal; reacciona al puntero. Se entiende en tres segundos quién es y qué hace.
2. Qué hago: la línea pasa por cuatro figuras SVG hechas para esto, una por capacidad: ingesta, procesamiento, sincronización e interfaz en vivo.
   Cada una tiene su movimiento propio y explica la idea, no la decora.
3. Trabajos: cuatro proyectos inventados y creíbles, marcados como ficticios en el pie. Cada uno con una pieza visual animada hecha en código que
   demuestra lo que hace (por ejemplo, flota en un mapa, mezcla de audio, tablero de latencia, editor colaborativo). Sin capturas falsas ni fotos.
   Al abrir uno se ve problema, decisión y resultado, y se cierra con Esc o el botón.
4. Cómo trabajo: una línea de tiempo corta que se recorre con el scroll.
5. Contacto: la línea termina en la firma. Correo con botón de copiar que confirma, y enlaces.

Estilo: tinta verde petróleo profunda, niebla fría y un único acento coral, usado poco. Tipografía con carácter servida desde el proyecto, de licencia
libre. Mucho aire, retícula firme, textos breves y concretos, sin frases de relleno.

Tiene que cumplir:
- Bien compuesta a 390, 768 y 1280 px; en móvil la línea se rediseña, no se encoge. Sin desborde ni texto cortado.
- Fluida al hacer scroll; con "reducir movimiento" se lee completa y sin animación.
- Menú, proyectos y contacto usables con teclado, con foco visible; contraste AA.
- Ningún botón ni enlace muerto, sin errores de consola, sin pantallas vacías entre secciones.
- Funciona con `npm install` y `npm run dev`.

Trabaja sin preguntarme salvo que algo te bloquee. Al terminar dime qué comprobaste y qué no.
