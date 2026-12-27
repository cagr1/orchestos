# Qué falla de verdad: 9 trabajos de Carlos en OrchestOS (13-nov a 24-dic)
Método: análisis de errores de Hamel Husain (https://hamel.dev/blog/posts/evals-faq/evals-faq.pdf): leer casos reales, anotar el primer fallo, agrupar,
contar, y crear una prueba solo para los fallos vistos. Fuente: `chat_messages`, `chat_turns` y `runs` de `~/.orchestos/db.sqlite`; juicio de Carlos del 12-27.

| Trabajo | Juicio de Carlos | Primer fallo |
|---|---|---|
| Borrador del composer (11-13) | No se hizo el pedido | El chat propuso cambiar el propio OrchestOS |
| Agro (11-23) | Mal: el agente debe ver por qué falla | Sin rol, sin git; luego el juez rechazó 6 referentes válidos por un detalle |
| La Cosecha 1 (11-29 a 12-01) | Mal: ni la página lista | La tarea no arrancaba; después, mismo rechazo repetido |
| La Cosecha 2 (12-04) | Solo tardó mucho (12 min) | Sin rol y con cambios sin guardar |
| Exosat (12-15) | Dudas: se negó a copiar | Hizo una versión propia y no lo consultó antes; decisión del modelo, sin regla nuestra que lo pida |
| Datalytica (12-16) | Resultado bien | Claude saturado antes del mensaje final |
| Volcán (12-17) | Resultado muy bien; no se veía trabajar | Mismo recorte rechazado 9 veces |
| Bolón (12-18 a 12-21) | Bien tras varios intentos | Arranque con `.orchestos` ignorado; el juez aprobó y no se supo leer |
| Línea dorada (12-24) | Bien | — |

| Tipo de fallo | Estado al 12-27 |
|---|---|
| Repite el mismo arreglo | **Abierto** → CUPO.1.1 |
| No se entiende al juez | A medias: `fbd3d86f` separa los mensajes; frase y JSON en el mismo mensaje aún fallan → CUPO.1.7 |
| La tarea no arranca | Corregido (USO.59, NORTE.2.4, USO.78, NORTE.2.8, `84d15666`); prueba por confirmar → CUPO.1.8 |
| No se ve el resultado ni el avance | Corregido (VIS.1, NORTE.2.10–14, USO.66, USO.93); prueba por confirmar → CUPO.1.8 |
| Respuesta vacía | Cuatro causas distintas: dos paradas a mano, cupo agotado, proveedor saturado |

## Repetición, por criterio rechazado en intentos seguidos
- `chat-f13f1d67` (Volcán): criterio de fotos 5 veces; recorte del barista 9; `cmp` con ruta fuera del proyecto 4.
- `chat-ca534542` (Mateo): el mismo criterio visual 5 de 5.
- `chat-2a2daa02` (La Cosecha): build y tests "no acreditados" 4 veces; choque de ramas 6.
- `chat-a06b3aee` (FAQ de prueba): el mismo criterio visual 3 veces.

Volcán se destrabó cuando Carlos dio la causa (Codex no recorta a una persona de una foto existente) y otro método. Límite de la muestra: elegida, no al azar.
