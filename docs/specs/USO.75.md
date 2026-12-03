# USO.75 — El panel de archivos queda vacío o con error al cambiar de proyecto

Causas: (A) `OrcaRightInspector` conserva árbol y carpetas al cambiar de proyecto. (B) La URL `/api/explorer/tree?path=` es
igual entre proyectos (el proyecto va en `x-orchestos-project-id`) y un 410 es cacheable: el 410 de B le llega a A.

## Estado
El código de A y el gate están hechos en `docs/specs/USO.75-parcial.patch` (revisado por el cerebro; gate 4/4 con el
arreglo de B en el cliente). El chat sigue con `Request failed (410)`: B se arregla en el servidor, para toda la API.

## Qué cambiar
1. `git apply docs/specs/USO.75-parcial.patch` (no borrar el patch).
2. `src/dashboard/app/src/api/explorer.ts`: quitar los `cache: 'no-store'` que trae el patch (2) y el assert de test que
   los exija, si existe. Deja de hacer falta con 3 y así el gate prueba el servidor.
3. `src/dashboard/http.ts`: función exportada `withApiNoStore(response, pathname)`: si `pathname` empieza por `/api/` y la
   respuesta no trae `Cache-Control`, pone `no-store`. Comentario de una línea con el porqué.
   `src/dashboard/server.ts:~920`: envolver ahí el resultado de `route(...)`, dentro de `withPageToken`.
4. Test en `src/dashboard/http.test.ts`: 410 de `/api/…` sale con `no-store`; un `Cache-Control` previo se respeta;
   `/app/…` conserva `no-cache`. Más un test por el servidor real (`startDashboard` o el patrón de
   `src/dashboard/auth-token.test.ts`): una respuesta de `/api/` trae `no-store`. Debe fallar sin el cambio de 3.
5. En `scripts/ui-gate/flows/explorer-project-switch.mjs`, paso nuevo: con B borrada y activa, volver a A y comprobar que el
   chat no muestra `Request failed (410)`.
6. `docs/done/evidence/USO.75-live.json`: reescribir con la corrida final (`status: "pass"`), sin los intentos bloqueados.

## Qué no tocar
Nada más. No commitear, no editar `PLAN.md`/`NEXT.md`. No cambiar de proyecto solo ni quitarlo de la lista.

## Verificación
`bunx tsc --noEmit`, `bun run lint`, tests de http/server/explorer, `bun run ui:text-gate`, el gate
`explorer-project-switch` completo (si el sandbox impide el navegador, decirlo; lo corre el cerebro). La suite completa
la corre el cerebro.

## Corrección de QA (2026-12-03): el paso del chat no prueba nada
Todo lo anterior ya está aplicado en el árbol; no volver a aplicar el patch. Solo falta:
1. `scripts/ui-gate/flows/explorer-project-switch.mjs`: el mensaje del chat sale de `GET /api/project/git`
   (`components/thread/ProjectGitNotice.tsx`). Crear los `waitForResponse` (header de A) ANTES de `select(a)`; esperar también
   esa respuesta, exigir 200 y esperar a que sea visible el aviso propio de A ("This folder is not a git repository")
   antes de comprobar que no hay `Request failed (410)`. Con el servidor sin `withApiNoStore` el gate debe fallar:
   probarlo quitándolo un momento, reponerlo y decir en el reporte qué paso falló.
2. `Request failed (410)` sobre el compositor con B activa es ruido: el panel ya dice `Folder not found`. En
   `src/dashboard/app/src/api/project.ts` adjuntar `status` al error de `getJson`; en `ProjectGitNotice.tsx` no mostrar el
   aviso si el estado es 410. Los demás errores siguen igual. Sin texto visible nuevo. El paso de B del gate espera la respuesta
   410 de `/api/project/git` y comprueba que no hay `Request failed`.
3. Actualizar `docs/done/evidence/USO.75-live.json`. No tocar nada más.

## Segunda corrección (2026-12-03): fallo del gate, solo `scripts/ui-gate/flows/explorer-project-switch.mjs`
Todo lo demás está aplicado; no tocarlo. Tras el segundo `page.reload` la app abre en Chat, donde no existe el panel de archivos:
`missing.waitFor()` agota el tiempo. El clic en `Dev` debe ir justo después de ese `reload` (antes de `await
missingGitResponse`), y quitar el clic de `Dev` posterior al paso. Los `waitForResponse` siguen creados antes de la acción que
dispara su petición.
Contraprueba: copia del árbol en un directorio temporal, quitar ahí `withApiNoStore` de `server.ts` y correr el gate: debe fallar al
volver a A. Guardar la salida en `/tmp/USO.75-neg.log`. Si el sandbox no deja abrir el navegador, dejar la copia ya modificada en
`/tmp/uso75-neg` (con `node_modules` enlazado) para que el cerebro solo corra el gate. Si el navegador abre, actualizar la
evidencia; si no, no tocarla.

## Tercera corrección (QA 2, 2026-12-03): carpetas `constructor` y `__proto__`
Solo `src/dashboard/app/src/components/dev/OrcaRightInspector.tsx` y el gate. El resto está aplicado y verificado.
1. `folderErrors[path]` lee propiedades heredadas de `{}`: `constructor` no carga y `__proto__` rompe React. Toda lectura por ruta de
   `folderErrors`, `loadingFolders` y `expandedFolders` (mismo defecto) usa `Object.hasOwn` o un `Map`/`Set`; que no quede ninguna.
   Cuidar también las escrituras con `__proto__` (la clave debe quedar como propia) y los módulos auxiliares que el
   componente use para lo mismo, si están en el mismo archivo.
2. Gate `explorer-project-switch.mjs`: en A, carpetas `constructor/inner.txt` y `__proto__/inner.txt`; paso nuevo: ambas abren y
   muestran su archivo, sin error.
3. `docs/done/evidence/USO.75-live.json`: no tocar; la escribe el cerebro.

## Cuarta corrección (QA 3): `allExplorerFolders`
Solo esa función (`OrcaRightInspector.tsx:~46`) y su test: `Object.assign({}, …)` pierde la clave `__proto__`, y la búsqueda no carga
esa carpeta. Construir con `Object.fromEntries` o spread (conserva claves propias). Test unitario en rojo antes: un árbol con
`__proto__` (y una subcarpeta) devuelve ambas rutas como propias. No tocar nada más.
