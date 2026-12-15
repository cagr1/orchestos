# Cerrados de BRAND

Movidos desde `PLAN.md` el 2026-12-13.

- [x] **BRAND.2 — Instalar Ensamble en la cabecera y el favicon.** GO de Carlos. Respetar los temas y mantener transparente el favicon.
  Hecho: geometría exacta de Ensamble en `assets/brand/orchestos.svg`, `BrandMark.tsx` (currentColor, hereda el tema)
  y favicon (`index.html`: solo el símbolo, sin fondo, #0f172a / #f4f4f5 según prefers-color-scheme). Build, typecheck
  y lint; Chromium: cabecera en 4 temas y favicon transparente a 16/32 px (`docs/done/evidence/BRAND.2-live.json`).
  `ui:gate shell-look` FALLA (popover de contexto "15K / 1.1M" con ventana 1M, gpt-6-luna) igual en copia limpia de
  `5c7705a1` sin la marca: fallo previo, ajeno a BRAND.2, sin corregir.
  Ejecutado por: GPT (Codex, worktree `codex/ensamble`) · Spec: docs/specs/BRAND.2.md

**Codo a codo (Carlos, 2026-12-08, GO):** una web buena no sale de un one-shot sin intervención (da lo genérico,
AI slop); sale de verla en vivo, señalar con el puntero la parte a cambiar, mandarla al chat y ver el cambio. Lo
hacen Orca (Design Mode), Claude desktop (Preview + selección), Cursor, Lovable y Bolt (`docs/done/specs/VIS-referencias.md`).
Orden: VIS.1 → VIS.2 → VIS.3, luego VER.1.1/1.2. NORTE.1 ("0 intervenciones", copia de La Cosecha) se retira:
lo reemplaza NORTE.2. El norte de abajo (2026-12-04) sigue en lo que no contradiga esto.

**Norte (Carlos, 2026-12-04, GO al plan de la revisión crítica `MemoriesMD/outputs/2026-12-04-orchestos-revision-critica.md`):
de un prompt a una web funcionando y verificada, sin salir del chat.** Quien lo usa sabe qué quiere construir y no
programa bien: ve el chat, el preview, las capturas, los criterios con su evidencia y qué rol está actuando (USO.80);
el diff queda para quien quiera revisarlo. La UI se conserva; Settings se simplifica, no se borra. Hasta que NORTE.1
pase 3 veces seguidas solo entra lo que ese recorrido toca; lo demás está en § "Congelados", no descartado.

Medido el 2026-12-04 (`docs/done/specs/PODA-1-medicion.md`): de 1.194 runs, 659 son gates del propio OrchestOS; en
proyectos reales hubo 15 tareas desde octubre (10 `done`); en La Cosecha QA aprobó una web sin imágenes. Pruebas,
`scripts/` y docs (≈138k líneas) pesan más que el producto (82k).

Antes (2026-11-12 → 2026-12-04): uso normal → uso real en el navegador → Windows → Electron, con "Etapa 2 — uso real"
abierta y la auditoría sin reabrir salvo fallo visto. Windows (etapa 3) y Electron (etapa 4, `IDEAS.md` #41) quedan
congelados. Rumbos anteriores: `docs/done/plan-historico-2026-11-09.md`.
- [x] **BRAND.1 — Marcas de proveedores, escala y fuente de terminal en Settings.**
  Hecho: marcas de OpenRouter y Ollama, separación entre escala y Reset y selector compacto de fuentes.
  Gate en vivo: navegador Playwright, `settings-shell` 29/29 y `terminal-settings` 19/19 en `docs/done/evidence/BRAND.1-live.json`.
  Ejecutado por: Codex · Spec: docs/specs/BRAND.1.md
  Texto visible: nombres de las fuentes para elegirlas.
