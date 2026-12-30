# PUL.2 — Base visual: superficies, botones y controles propios

Criterio: elegir valores de color por tema y el detalle de los estados de cada control pide ojo, no solo copiar.

Carlos, 2026-12-30: "siento que los select, selector, etc. y cualquier otra cosa también debe mejorar"; vale para Chat, Dev y Settings.
Ruta base: `src/dashboard/app/src/`. No commitear ni tocar `PLAN.md`/`NEXT.md`. No usar `git stash` ni `prettier`.

## Problema medido

- Fondo/panel 1.06, panel/tarjeta 1.10 y borde/panel 1.27 (oscuro); claro igual. `SettingsGroup` pinta `bg-app-surface` sobre una página
  `bg-app-surface`: la tarjeta no existe a la vista.
- Dos azules: acento `--app-accent` (celeste) y `checked:bg-blue-500` en los interruptores.
- Tres botones de acción distintos: celeste (`SettingsPrimaryAction`), blanco (`variant="primary"`), gris (`variant="secondary"`, `--tint` al 25 %).
- 4 `<select>` nativos: `SettingsSelect` (`components/settings/OrchestSettingsView.tsx:168`), `components/settings/ProjectGeneralSettings.tsx:95`,
  `components/plan/PlanBoardView.tsx:197`, `components/skills/SkillsView.tsx:105`. Su menú abierto es el del sistema operativo.
- El interruptor es la misma cadena de clases copiada en cada `<input role="switch">`.

## Cambios

1. **Superficies** (`index.css`, los 4 temas): token nuevo `--app-card` (con su `--color-app-card` en `@theme inline`), entre `--app-surface` y
   `--app-surface-elevated`. Ajustar `--app-surface-elevated` y `--app-border` para que el orden fondo → panel → tarjeta → elevado se vea.
   Meta: `|ΔL*|` ≥ 3 entre niveles vecinos, y borde contra tarjeta ≥ 6; texto y texto apagado ≥ 4.5:1 sobre tarjeta y elevado. En `light` la
   tarjeta es blanca y el panel gris muy claro. Conservar el carácter de cada tema: orchestos azul noche, graphite gris frío, carbon neutro.
   `--app-bg`, `--app-text` y `--app-accent` no cambian. Literales por tema, sin `color-mix()` en variables.
   Usan `bg-app-card`: `SettingsGroup`, tarjetas de Settings/Usage/Storage, `StatGrid` de `layout/page.tsx`, tarjeta de tarea y compositor del chat.
2. **Botón** (`components/ui/button.tsx`): `primary` toma el acento en toda la app, con texto legible en los 4 temas; `SettingsPrimaryAction` se borra
   si queda sin función. `secondary` pasa a fondo `app-elevated` con borde `app-border`, sin el gris al 25 %. Destructivo: texto de error y borde
   al pasar. Alturas y radios iguales entre botón, `Select`, campo y segmentado de la misma fila.
3. **`components/ui/select.tsx`**: con `@radix-ui/react-select` (la familia Radix ya está en `package.json`). API: `value`, `onChange(value)`,
   `options: { value, label, icon?, hint?, disabled? }[]`, `ariaLabel`, `placeholder?`, `disabled?`, `className?`. Menú con `bg-app-elevated`, borde, sombra,
   marca en la opción activa, ancho mínimo el del botón, alto con scroll. Teclado: flechas, escribir para buscar, Enter, Esc.
   Reemplaza los 4 nativos. Radix no admite `value=""`: traducir dentro del componente. Escape cierra el menú sin cerrar Settings
   (`App.tsx:2806` ya mira `[role="listbox"]`).
4. **`SettingsSwitch`** en `components/settings/primitives.tsx`: un `<input type="checkbox" role="switch">` (conservar el elemento: `OrchestSettingsView.tsx:1780` y los
   gates dependen de él), color del acento. Reemplaza todas las copias.
5. **`SettingsSegmented`**: la opción activa se distingue por fondo elevado, texto fuerte y borde fino; igual en los 4 temas.
6. **Menús del chat** (`components/common/AgentComposer.tsx:1660-1912`: modelo, esfuerzo, permisos) y `ActionMenuButton.tsx`: misma superficie, radio, relleno,
   resaltado y marca que `Select`. Extraer las clases comunes a una constante en `components/ui/select.tsx`. No cambiar su comportamiento ni sus textos.
   Los botones del compositor van en la fuente de la interfaz, no monoespaciada.
7. **Foco**: anillo visible del acento en botones, `Select`, segmentado, interruptor, campos y filas.

## No tocar

Textos, orden de secciones, handlers, llamadas a la API, `--role-*`, colores de diff ni la disposición de Settings (es PUL.3).

## Verificación

- Test nuevo `src/dashboard/app/src/theme-surfaces.test.ts`: lee `index.css`, y para los 4 temas comprueba las metas del punto 1. Probar en rojo con los valores
  de hoy y dejar constancia en el reporte.
- `rg "<select" src/dashboard/app/src` y `rg "bg-blue-500" src/dashboard/app/src/components/settings` sin resultados.
- Flujos que usan `selectOption`: `scripts/ui-gate/flows/{project-settings,settings-shell,appearance,terminal-settings}.mjs`. Pasarlos a un ayudante `chooseOption(trigger, name)`
  en `scripts/ui-gate/lib.mjs`. No correr `ui:gate` (falla en el sandbox): lo corre el cerebro.
- `bun run typecheck`, `bun run lint` y los tests de lo tocado, con exit 0.
- Caso no cubierto: lo más simple, y anotarlo en el reporte.
