# PROC.7 — El método se cumple por código y se sabe si mejora

Origen: Carlos, 12-23: "¿cómo estoy seguro de que ahora nuestra manera de trabajar corrige más fallos que antes?" y "que esté
escrito no significa que el agente lo cumpla". Fuentes: `MemoriesMD/outputs/2026-12-22-verificar-agentes-fuentes-actuales.md`, INS-2026-037.

**Meta:** un número mensual que Carlos pueda leer y un bloqueo que él pueda ver fallar. Nada nuevo en `rules.md`.

## Paso 1 — El número (primero; sin él no hay "antes")
`scripts/method-report.ts`, solo lectura, menos de 1 min, por mes desde 2026-11:
1. **Fallos escapados por cada 10 ítems cerrados:** ítems `[x]` de `docs/done/` que luego recibieron un arreglo por un fallo suyo.
   Contar commits `fix` no sirve (INS-2026-037): cada caso se lista con ítem, SHA y quién lo encontró (Carlos, CI, agente o `sin dato`).
   Lo ya cerrado se clasifica una vez, a un archivo versionado; una muestra de 10 la contrasta `qa`.
2. **CI rojo en `master`:** % de corridas. Línea base: octubre 4,9 %, noviembre 2,5 %, diciembre 6,4 % (al 12-23). Desde el 11-13 se
   sube antes de la suite: no compara limpio con octubre.
3. **Paradas evitables:** turnos que terminan en una pregunta que una regla ya respondía. Sale de los transcripts; si no se puede
   separar con fiabilidad, se dice y se quita la métrica.
4. **Re-delegaciones:** specs enviados más de una vez al mismo rol. Fuente: registro de `delegate`; si no guarda el ítem, se añade.

En adelante, un arreglo de algo cerrado lleva `Reabre: <ID>` y `Encontrado por: <quién>` en el commit.

## Paso 2 — El bloqueo: no se cierra sin verlo funcionar
Ya existe `scripts/check-live-gate.ts`, pero solo avisa desde el 12-05 (PROC.1) y solo mira dashboard y config. Cambio:
- Aplica al commit que **cierra** un ítem con cambios en código de producto; el resto de commits sigue igual.
- Exige evidencia producida por `bun run gate:evidence` o la línea `No visto en vivo: <motivo>`, que `method-report` cuenta.
- Primera semana: avisa y registra. Después bloquea, si las falsas alarmas son menos de 1 de cada 10; si no, se corrige o se quita.

## Cómo se verifica
- Prueba en rojo delante de Carlos: intentar cerrar un ítem sin evidencia; en modo bloqueo, el commit falla.
- `method-report` corrido dos veces da lo mismo, y tres casos elegidos al azar coinciden con git.
- A las 4 semanas: si los fallos escapados no bajan, el bloqueo se quita.

## Primer caso
Los dos arreglos de NORTE.2.19 cerrados solo con tests: `create_task` corregido en el mismo turno y OpenCode en su carpeta temporal. Verlos en
el dashboard real.

## Fuera, hasta que el número lo pida
Tope de tres rondas en `delegate` y aviso cuando un cambio debilita el test que lo juzga.
