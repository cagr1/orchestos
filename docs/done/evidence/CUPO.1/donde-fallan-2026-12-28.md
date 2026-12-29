# CUPO.1.9.2 — En qué paso fallan las tareas (2026-12-28)
Fuente: `runs` de `~/.orchestos/db.sqlite`, tareas de proyectos de Carlos del 11-23 al 12-26: 73 corridas, 60 sin aprobar (la misma línea base de
`raiz-reintentos-2026-12-27.md`). El paso sale de `failure_kind` y del mensaje guardado; no lo revisó Carlos.
Fuente del método: PDF de Hamel, p. 60-61. https://www.anthropic.com/engineering/demystifying-evals-for-ai-agents pide leer corridas, no solo contarlas.

| Último paso bueno → primer fallo | Fallos | Min perdidos | Desde 12-21 |
|---|---|---|---|
| nada → arranque (modelo inexistente, carpeta ignorada) | 2 | 0 | 0 |
| arranque → agente (`git-desaparece`, momento exacto sin saber) | 1 | 34 | 0 |
| agente → entrega (falta archivo 4, formato 2, fuera de lo declarado 1) | 7 | 40 | 0 |
| entrega → checks | 13 | 24 | 3 |
| checks → juez (27 rechazos, 3 que no pudo juzgar) | 30 | 101 | 8 |
| unión con la rama (el veredicto previo no quedó guardado) | 7 | 12 | 0 |

- **La mitad de los fallos y del tiempo está en el juez**, con los checks ya en verde. Las últimas semanas lo confirman: 8 de 11.
- 19 de las 27 filas de rechazo están anotadas por el agente como trabajo malo de verdad. Si el juez acertó solo lo dice Carlos.
- Decide: lo siguiente es medir al juez (CUPO.1.9.1 y 1.9.3), no tocar más pasos. Los otros pasos ya tienen arreglo en el banco (59/60).
- Límites: ninguna corrida es posterior a los arreglos del 12-27, así que esto no mide si funcionaron. 26 de los 60 fallos son de prueba5 o
  de Mateo, la mayoría de fotos: pesan más que un caso normal.
