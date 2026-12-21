# Prueba6 — resultado (2026-12-21)

Proyecto `prueba6b` (carpeta nueva: 4 fotos y config). Lanzada desde el dashboard real, supervisada por el cerebro.

**La web cumple; el flujo no pasó solo.** Hubo tres intervenciones: arreglar el veredicto, parar y reanudar por el
cuelgue. Otra parada fue para cambiar el ejecutor a Sonnet 5.6 por pedido de Carlos.

- Duración: 15:09 → 15:43. Costo registrado: 2,31 USD (Opus 5.5 1,83; Codex 0,38; Sonnet 5.6 0,10).
- Reparto: Codex `gpt-6.2-sol` generó las imágenes; Sonnet 5.6 hizo la web; Codex la revisó.
- Comprobado aparte a 1280 y 390 px: sin errores de consola, imágenes rotas ni desborde; secuencia de 6 pasos completa.
  Web integrada en `prueba6b` (`e51f6f3`); las capturas no se versionan.
- Lo que funcionó: el orquestador volvió solo tras cada resultado y no gastó un tercer intento en un fallo del sistema.

| Fallo de OrchestOS | Arreglo | Verificado |
|---|---|---|
| Codex narra antes del JSON: un "pass" pausaba la tarea (2 de 2) | `fbd3d86f` | En esta corrida |
| La segunda tarea del turno corría sin tarjeta, franja ni Stop; el chat decía "en paralelo" | `900b7a97` | Tarjeta terminada, en el dashboard real; en cola y corriendo, solo por prueba |
| `verify_web` colgado más de 4 min, con 30 permitidos | `1178b2f8` | Solo por prueba |
| En un turno automático el orquestador no puede abrir la web: faltaba el puerto del dashboard | commit de este archivo | Solo por prueba |

Abierto: las imágenes las revisó el mismo modelo que las hizo, y su criterio visual quedó "unverified" porque una tarea
sin web no tiene capturas. El panel Files no mostró `assets/` hasta recargar.
