# USO.119 — Notas del Browser (2026-12-26)
Editor con forma de chat al señalar o dibujar, fichas numeradas en el composer y un solo envío.
- `ui:gate`: `browser-draw` 35/35, `browser-tabs` 27/27, `browser-pick-layers` 10/10. Tests de `components/dev`: verdes.
- Revisión independiente (Codex): 6 hallazgos; corregidos editor visible en otro chat, comparación con la captura de otro elemento, Reselect que apagaba
  Select, clic perdido sin chat abierto (Select se deshabilita) y ancho en panel estrecho; el gate de capas ya guarda sus notas.
- Diseño contrastado con Astra. Sin probar: un envío real a un agente con varias notas (el POST del gate es simulado).
