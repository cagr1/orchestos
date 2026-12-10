# NORTE.2.8 — La tarea parte de lo que se ve en Dev

Decidido por Carlos (2026-12-10):
- La tarea parte de una foto del árbol actual, incluidos los archivos sin commitear.
- Al aceptarla, si partió de una foto, sus cambios se **aplican sin commit** sobre el árbol del usuario.
- Si partió de HEAD limpio, el merge sigue como hoy.

Ensayo 3, fase C: en Dev se editó sin commitear y la tarea salió de HEAD. Resultado: "no changes" ×2 y paused.

## Hoy (verificado)

- `createWorktree()` (`src/run/sandbox.ts:182`) crea la rama desde `baseBranch` (`:213`).
- Guarda el fork point en `branch.<rama>.orchestosForkPoint` (`:218-226`); lo lee `worktreeForkPoint()`
  (`src/run/executors/worktree-diff.ts:28`).
- `resolveSandboxMode()` (`src/run/sandbox-policy.ts:105-117`) descarta los derivados declarados y solo avisa cuántos
  archivos sucios quedan fuera.
- `harness.ts:263` llama a `createWorktree`. En `:268-269`, `excludedFiles = listDirtyFiles(projectRoot)` alimenta la
  tarjeta: `stillExcluded` en `handlers/task-report.ts:127` y `excludedFiles` en `TaskCard.tsx:224`.
- `mergeWorktreeBackLocked()` (`sandbox.ts:357`):
  - commitea en el worktree lo declarado;
  - guarda lo no declarado en `.orchestos/attempts/...`;
  - con la base checkouteada avanza con `merge --ff-only` o `merge --squash` + commit (`:456-518`).

## Qué cambiar

1. **Foto al crear** (`createWorktree`, o un helper nuevo en `sandbox.ts`). Solo si `baseBranch` es la rama
   checkouteada en `projectRoot` y `listDirtyFiles(projectRoot)` no está vacío:
   - Construir un commit con índice temporal, sin tocar el índice, el árbol ni la rama del usuario:
     `GIT_INDEX_FILE=<tmp>`, `read-tree HEAD`, `add -A` (respeta `.gitignore`; excluir `.orchestos/`), `write-tree`,
     `commit-tree <tree> -p HEAD -m "orchestos: snapshot of working tree"` (con `commitEnv`).
   - La rama de la tarea nace de ese SHA, que también queda como `orchestosForkPoint`. El diff de la tarea sigue siendo
     fork point → final: el revisor ve solo lo de la tarea.
   - Marcar la rama como foto con `git config branch.<rama>.orchestosSnapshot true`. `Worktree` gana
     `snapshot?: boolean`, y `openWorktree` (`:148`) lo lee para reanudar.
   - Sin árbol sucio, o con otra rama checkouteada, todo queda exactamente como hoy.
2. **Aviso y tarjeta**:
   - Con foto, el warning de `sandbox-policy.ts:112-116` deja de decir "not included" y el run no registra
     `excludedFiles` (`harness.ts:269` → `[]`), porque nada quedó fuera.
   - Sin foto (otra rama checkouteada), igual que hoy.
3. **Aplicar sin commit** en `mergeWorktreeBackLocked`, cuando `worktree.snapshot`:
   - Lo declarado y no declarado se trata igual que hoy: se commitea en el worktree y lo no declarado va a
     `attempts/`.
   - Después, en vez de ff/squash: `git diff --binary <forkPoint> <rama>` aplicado en `projectRoot` con
     `git apply --3way` (o `--index` si conviene; decidir leyendo la doc de `git apply`).
   - El resultado queda en el árbol del usuario **sin commit**. La rama del usuario no avanza y
     `mergedBaseSha`/retorno quedan coherentes: devolver `null`, sin SHA nuevo. Revisar quién usa el SHA devuelto
     (`git grep mergeWorktreeBack`) y que la UI no muestre "merged <sha>" vacío.
   - Si el usuario editó algo después de la foto y `apply --3way` deja conflictos: dejar los marcadores en el árbol,
     no perder la rama ni el worktree, y lanzar un error claro como `preserveMergeConflict` (`:41`).
   - Si la rama del usuario avanzó desde la foto, el parche igual aplica sobre el árbol actual.
4. **Limpieza**: al hacer `cleanup()` o descartar, el commit de la foto queda huérfano, y eso basta. No se crea ninguna
   ref nueva fuera de la rama de la tarea.

## No tocar

- El merge de tareas que parten de HEAD limpio.
- El modo manual y su "pending + Commit & Run" (`handlers/tasks.ts:695`). Si queda inalcanzable en el modo automático,
  se deja.
- `src/dashboard/app/**`, salvo que el retorno `null` rompa un texto visible.
- `PLAN.md`, `NEXT.md` y los commits.

## Verificación

- Tests nuevos en el test existente de `sandbox` (buscar `createWorktree` en `src/__tests__`), con repo temporal e
  identidad propia (`git -c user.name=… -c user.email=…`):
  a. Archivo rastreado modificado + no rastreado: el worktree los contiene, `git status` del usuario queda idéntico
     (mismo índice) y la rama del usuario no avanza.
  b. La tarea edita otro archivo y se acepta: el usuario tiene sus cambios + los de la tarea sin commit, y
     `git rev-parse HEAD` no cambió.
  c. El usuario edita después de la foto la misma línea que la tarea: conflicto reportado y nada perdido.
  d. Árbol limpio: comportamiento actual (ff), los tests existentes siguen verdes.
  Cada test tiene que fallar contra el código actual.
- `bunx tsc --noEmit`, `bun run test:coverage`, `bunx biome check <archivos>`.
