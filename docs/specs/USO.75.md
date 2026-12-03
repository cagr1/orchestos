# USO.75 — El panel de archivos queda vacío o con error al cambiar de proyecto

Síntomas (Carlos, 2026-12-03): tras borrar proyectos, al hacer clic en otro proyecto no se ven los archivos; consola:
`Project path no longer exists (410 /api/explorer/tree)`. Diagnóstico de Sol (`analizar`, Playwright, solo lectura) y mía:
- El backend responde bien con `x-orchestos-project-id` válido (orchestos devuelve el árbol).
- `GET /api/projects` ya solo lista `orchestos`; `Demo Agro` y `erp-piloto` están `removed_at` (la carpeta de Demo Agro no existe) y el
  backend responde 410 `Project path no longer exists` (`src/dashboard/project-context.ts:24`) a cualquier petición con su id.
- Causa A (reproducida): `OrcaRightInspector` conserva el árbol y las carpetas abiertas al cambiar de proyecto (`OrcaRightInspector.tsx:178-228`):
  pide rutas del proyecto anterior con el id nuevo, el 404/410 pone `treeError` y oculta TODO el árbol (`:642`) aunque la raíz cargó.
- Causa B: una pestaña con la lista de proyectos vieja sigue usando ids ya eliminados; el error se ve crudo (el arreglo es mostrarlo bien, ver 2).

## Qué cambiar
1. `src/dashboard/app/src/App.tsx:~2532`: `key={currentProject.id}` en `<OrcaRightInspector>` para que cada proyecto estrene árbol, carpetas
   abiertas, filtros y errores.
2. `OrcaRightInspector.tsx`: el error de una carpeta hija (no de la raíz) no oculta el árbol: solo marca esa carpeta. El de la raíz sí
   se muestra. Un 404/410 de la raíz muestra una línea corta `Folder not found` en lugar del texto crudo del servidor
   (mapear en `src/dashboard/app/src/api/explorer.ts`, no en el componente, y sin cambiar los demás errores).
3. NO cambiar de proyecto solo ni quitarlo de la lista: `GET /api/projects` solo excluye `removed_at` (`src/db/projects.ts:140`), un proyecto cuya
   carpeta desapareció sigue listado y es decisión del usuario quitarlo (Remove del sidebar). El panel solo dice `Folder not found`.

## Qué no tocar
`handleDeleteProject`, el backend de proyectos, el resto de errores del explorador.

## Verificación
- Test del componente/API: 410 de la raíz → `Folder not found`; error de una carpeta hija no oculta la raíz; cambio de proyecto reinicia el árbol.
- `bunx tsc --noEmit`, `bun run lint`, `bun run ui:text-gate`, `bun run test:coverage`.
- Gate en vivo (navegador, Playwright, home temporal con 2 proyectos): abrir una carpeta en A, cambiar a B → árbol de B completo y sin
  error; borrar la carpeta de B en disco y recargar → con B activo el panel dice `Folder not found` (B sigue en la lista), y al pulsar A se ve su árbol completo. Capturas
  revisadas. Evidencia `.json`.

## Segunda pasada (2026-12-03): el 410 de B contamina a A — es el síntoma real de Carlos

La primera pasada dejó el árbol con los puntos 1-3 y el gate falló en el último paso: tras borrar la carpeta de B, al volver a A
el navegador recibe 410 con el header de A, mientras `curl` con el mismo header da 200 (`docs/done/evidence/USO.75-live.json`,
`project A recovery diagnostic`). Esto ES lo que ve Carlos. Hipótesis a comprobar, en este orden:
1. Caché HTTP del navegador: la URL `/api/explorer/tree?path=` es idéntica entre proyectos y el proyecto va solo en el header
   `x-orchestos-project-id` (`src/dashboard/app/src/api/explorer.ts:22`); el servidor no manda `Vary` ni `Cache-Control` en
   respuestas de API y un 410 es cacheable por defecto. Arreglo: `cache: 'no-store'` en el `fetch` de `request` de `explorer.ts`
   (y en cualquier otro `fetch` por proyecto del mismo archivo). Comprobar con el gate: A debe recuperarse.
2. Si no basta: registrar en el flujo las peticiones reales (URL, header `x-orchestos-project-id`, estado, `fromCache`) y localizar
   quién envía el id de B para A; arreglar en el origen y decirlo en el reporte.
El gate completo debe pasar (A recuperada con su árbol). No dar por cerrado nada que no pase.
Reparar además los errores de tipo de `src/dashboard/app/src/api/explorer.test.ts` (`as unknown as typeof fetch`) que dejó la primera pasada.
