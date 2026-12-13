# USO.96 — en vivo (2026-12-13)

Dashboard real con el código del ítem (`PORT=4343`, HOME real, `ORCHESTOS_GATE_CAPTURE_DIR`), proyecto OrchestOS,
sesión Claude `de37fccc-8920-4eab-b8ef-b55a2bcc0027`, `claude-haiku-5-5`. Turno 1 "Reply with just OK."; entre turnos, commit `d7819aef`;
turno 2 pide citar el commit nuevo desde el contexto, sin herramientas. Migración 48 aplicada al arrancar `server.ts`.

System completo del chat: 7095 bytes. Entrada real del CLI en el turno 2 (308 bytes):

```
<orchestos-context-update>
Last turn: under 1 min ago
New commits:
  d7819aef feat(chat): al retomar, solo lo que cambió desde el último turno; tareas viejas a un contador (USO.96)
</orchestos-context-update>

From your context only, no tools: which new commit appeared since the last turn? Quote its line.```

Respuesta: "El commit nuevo es: `d7819aef feat(chat): al retomar, solo lo que cambió desde el último turno; tareas viejas a un contador (USO.96)`".
