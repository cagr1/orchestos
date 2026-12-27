# Bloque CUPO — cerrados

- [x] **CUPO.1.7 — El veredicto del juez se lee aunque lleve una frase delante.** (Cerrado 2026-12-27; pedido de Carlos)
  `parseCompleteJson` (`src/run/qa.ts`) acepta narración en líneas anteriores al veredicto. Sigue rechazando JSON truncado, dos objetos, texto posterior y
  narración con comillas dobles, corchetes o llaves. Casos: las tres respuestas reales del 12-18 y 12-21 (reconstruidas: la base guarda solo su inicio).
  Rojo con el código anterior (1 fallo), verde después: 127 pruebas en tres archivos, 0 fallos; `tsc` y lint limpios. Revisión qa (Codex): dos respuestas
  ambiguas que aprobaban, sangría sin leer y una expresión regular cuadrática → corregidas, sin segunda vuelta de qa.
  Ejecutado por: claude-opus-5-6 (fix chico)
