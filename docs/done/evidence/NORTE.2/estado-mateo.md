# Portfolio de Mateo — parado por Carlos el 2026-12-26 por el cupo
No cuenta como corrida de NORTE.2: hubo intervenciones (git, corte del bucle). Proyecto `portfolio-mateo`, pedido en `pedido-mateo.md`.
- **Hecho:** web entera y tres sistemas (14 min); 15 archivos ya en `public/fotos/`. **Todo sin commit** en el proyecto; no borrarlo ni su copia de trabajo
  (`.orchestos/worktrees/chat-ca534542-…`, con las fotos originales y las capturas).
- **A medias:** el turno que integraba las fotos se canceló; su código puede estar incompleto. Falta, en ese orden: foto vertical entera en móvil, interruptor
  según `medidas.json`, titular lejos de la ventana, borde del cliente, repetir pruebas, commit. Después, revisión propia y una crítica de Astra.
- **Sin generar más imágenes.** Las horizontales valen; las capas verticales se descartan.
- **Cupo (ventana de 5 h, medidor del dashboard; incluye también el trabajo del cerebro):** Claude 12 % → 88 %; Codex 14 % → 99 %, de 38 a 99 en la tarea de fotos.

Fallos de OrchestOS vistos:
1. La tarea de fotos se repitió 5 veces, 4 de ellas con el mismo motivo de rechazo o parecido, sin avisar del cupo ni parar.
2. Stop cancela el turno, pero el aviso de tarea en espera arranca otro turno enseguida: hubo que parar dos veces.
3. Una carpeta con archivos y sin git se registra igual, y las tareas la necesitan.
