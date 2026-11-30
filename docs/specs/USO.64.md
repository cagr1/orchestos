# USO.64 — Settings › Storage: ver y liberar el disco que acumulan los CLIs

Rol: `criterio`. GO de Carlos 2026-11-30 ("que su implementación sea amigable, con el cuidado de la interfaz").
Referencias: Docker `system df` / `system prune` (lista → confirmar → borrar), macOS Ajustes › Almacenamiento
(barra por categoría), Orca "Space" (PR stablyai/orca#29513: gráfico + desglose + seleccionar y borrar).
Investigación completa: Claude Code ya caduca solo (`cleanupPeriodDays`, 30 d por defecto); Codex y OpenCode no.

## Comportamiento

1. **Escaneo** `GET /api/storage` → `{ totalBytes, reclaimableBytes, tools: [{ id, label, bytes, categories: [...] }],
   retentionDays }`. Cada categoría: `{ id, label, bytes, files, reclaimable, preselected, note? }`. Solo lee; tope de
   tiempo razonable (tamaños por `lstat`, sin seguir symlinks).
2. **Categorías** (raíces bajo `homedir()` inyectable; `orchestosDir()` para OrchestOS):

   | Tool | Categoría (`id`) | Qué es | Borrable | Preseleccionada |
   |---|---|---|---|---|
   | Codex | `codex-old-versions` | `~/.codex/packages/*/releases/*` excepto el destino de `current` | sí | sí |
   | Codex | `codex-cache` | `~/.codex/cache` | sí | sí |
   | Codex | `codex-sessions` | `~/.codex/sessions/**` con mtime > edad elegida | sí | no |
   | Codex | `codex-images` | `~/.codex/generated_images/**` | sí | no |
   | Codex | `codex-other` | resto de `~/.codex` (sqlite, plugins…) | no | — |
   | Claude | `claude-sessions` | `~/.claude/projects/*/*.jsonl` (+ subcarpetas de sesión) con mtime > edad, **nunca `memory/`** | sí | no |
   | Claude | `claude-other` | resto de `~/.claude`; `note`: "Auto-clean after N days" con el `cleanupPeriodDays` de `~/.claude/settings.json` (30 si falta) | no | — |
   | OpenCode | `opencode` | `~/.local/share/opencode` + `~/.cache/opencode` | no (base sqlite propia) | — |
   | OrchestOS | `orchestos-nightly` | `~/.orchestos/nightly/<AAAA-MM-DD>` de más de 7 días; **nunca `worktree/`** | sí | sí |
   | OrchestOS | `orchestos-chat-cache` | `~/.orchestos/general-chat/cache` | sí | sí |
   | OrchestOS | `orchestos-chat-sessions` | `~/.orchestos/general-chat/sessions/**` y `general-chat/claude/projects/*/*.jsonl` con mtime > edad | sí | no |
   | OrchestOS | `orchestos-other` | resto de `~/.orchestos` | no | — |

   Edad de sesiones para el escaneo: query `?olderThanDays=7|30|90` (por defecto 30). Una herramienta sin carpeta no
   aparece. Nunca borrable, aunque caiga en una categoría: `auth.json`, `*.sqlite*`, `settings*.json`, `config.toml`,
   cualquier `memory/`, el destino de `current`, `nightly/worktree`, y un `.jsonl` modificado en los últimos 10 min
   (sesión viva).
3. **Liberar** `POST /api/storage/clean` `{ categories: string[], olderThanDays }`. El servidor **recalcula** los
   archivos con el mismo escáner y borra solo esos; el cliente nunca manda rutas. Ids desconocidos o no borrables →
   400. Respuesta `{ freedBytes, files }`. Después se borran las carpetas que quedaron vacías dentro de cada raíz
   (nunca la raíz).
4. **Retención automática** (apagada por defecto): `~/.orchestos/storage.json` `{ "sessionRetentionDays": 0|7|30|90 }`,
   `GET` dentro de `/api/storage`, `PUT /api/storage/retention { days }`. Si `> 0`, al arrancar el dashboard y cada 24 h
   limpia `codex-sessions`, `claude-sessions` y `orchestos-chat-sessions` con esa edad. No toca otras categorías.
5. **Borrar un chat borra su transcript.** `handleApiChatSessionDelete` (`src/dashboard/handlers/chat-sessions.ts:653`):
   antes de `deleteChatSession`, leer `claude_session_id` y `codex_thread_id` de la fila; borrar solo archivos cuyo
   nombre sea exactamente `<claude_session_id>.jsonl` (y la carpeta `<claude_session_id>/` hermana) bajo
   `~/.claude/projects/*/` y `~/.orchestos/general-chat/claude/projects/*/`, y rollouts `*<codex_thread_id>.jsonl` bajo
   `~/.codex/sessions/**` y `~/.orchestos/general-chat/sessions/**`. Un fallo al borrar archivos no impide borrar el chat
   (se loguea). Archivar no borra nada.

## UI (Settings › Observe › Storage)

- Entrada nueva en el grupo **Observe** (`OrchestSettingsView.tsx:1919-1924`), después de Usage: `{ id: 'storage',
  label: 'Storage', icon: HardDrive }`; `'storage'` en `SettingsSection` (`:216`); entradas en `SETTINGS_SEARCH_INDEX`
  con keywords `storage, almacenamiento, disk, disco, cache, caché, clean, limpiar, sessions`.
- Componente nuevo `components/settings/StorageSettings.tsx`, montado como `{activeSection === 'storage' && …}` junto a
  Usage (`:3910`). Solo `SettingsPage`, `SettingsGroup`, `SettingsRow`, `SettingsSegmented`, `SettingsPrimaryAction`
  (`primitives.tsx`) y `Button` de `components/ui`. No hay `Checkbox` ni `AlertDialog` en `components/ui`: el check es el
  `input type="checkbox" role="switch"` de "Show git-ignored files" (`OrchestSettingsView.tsx:2127-2137`, className
  literal) y el diálogo copia el de Reset (`:4270-4300`) con borde `border-app/40` en vez de rosa. **Sin CSS nuevo** en `styles.css`; clases
  copiadas de las vecinas (Usage, Danger zone).
- `SettingsPage title="Storage"`, `status` = una línea: `5.8 GB · 1.2 GB reclaimable`.
- Primer bloque: **una barra horizontal** apilada por herramienta (alto 8 px, `rounded-full`, segmentos con
  opacidades del acento `--app-accent` y `--app-muted`, sin degradados), y debajo una leyenda en una línea
  `● Codex 2.7 GB  ● Claude 1.3 GB …`. Nada de párrafos explicativos.
- Un `SettingsGroup` por herramienta (`title` = nombre + tamaño). Cada categoría es un `SettingsRow`: `label` de 1–2
  palabras (`Old versions`, `Cache`, `Sessions`, `Images`, `Nightly runs`, `Other`), a la derecha el tamaño con
  `tabular-nums` y, si es borrable, ese switch (preseleccionadas encendidas). Las no borrables muestran solo tamaño y,
  si hay, `note` como `description`.
- Grupo **Sessions**: fila `Older than` con `SettingsSegmented` `7 d | 30 d | 90 d` (reescanea), fila `Auto-clean`
  con `SettingsSegmented` `Off | 7 d | 30 d | 90 d` (guarda al cambiar).
- Acción: `SettingsPrimaryAction` → `Button` `Free up 1.2 GB` (suma de lo marcado; deshabilitado en 0). Abre
  el diálogo con la lista `categoría — tamaño — N files` y botones `Cancel` / `Delete` (destructivo). Al terminar:
  el estado de la cabecera pasa a `Freed 1.2 GB` hasta el siguiente escaneo, y se reescanea.
- Estados: cargando = el skeleton de `UsageDashboard.tsx` (`animate-pulse`); error = una línea en `text-app-error`. Tamaños formateados `1.2 GB`,
  `340 MB`, `12 KB`. Textos en inglés como el resto de Settings.

## Dónde

- Backend nuevo: `src/storage/scan.ts` (escáner puro con `home`, `orchestosHome`, `now` inyectables),
  `src/storage/clean.ts`, `src/storage/retention.ts`; handler `src/dashboard/handlers/storage.ts`; rutas en
  `src/dashboard/server.ts` junto a `/api/usage` (`:256`). Timer de retención arrancado y parado donde se arrancan y
  paran los demás servicios del dashboard (`stopTerminalSessions`, `server.ts:1028`).
- Front: `src/dashboard/app/src/api/storage.ts` (fetch como `api/chat.ts`), `StorageSettings.tsx`, edición acotada de
  `OrchestSettingsView.tsx` (nav, tipo, índice de búsqueda, montaje).
- Chat: `src/dashboard/handlers/chat-sessions.ts` (borrado) + helper en `src/storage/transcripts.ts`.

## No tocar

- Archivos de USO.63 (Dev, MCP, `chat-context.ts`), `styles.css`, temas, el escáner de consumo
  (`src/usage/cli-transcripts-reader.ts`).
- Ninguna ruta del cliente llega al borrado. Ningún borrado sigue symlinks (`lstat`; un symlink se borra como enlace).

## Verificación

1. `bun test src/storage src/dashboard/handlers` con fixtures en un HOME temporal: cada categoría mide bien; `memory/`,
   `auth.json`, `*.sqlite`, destino de `current`, `nightly/worktree` y `.jsonl` < 10 min **sobreviven** al clean;
   symlink a fuera de la raíz no se sigue; id desconocido → 400; borrar chat borra exactamente sus dos transcripts y
   nada más; retención 0 no borra nada.
2. `bunx tsc --noEmit`, `bun run lint`, `bun run test:coverage`.
3. Gate en vivo con navegador: `bun run gate:evidence -- --label USO.64-storage -- <script playwright>` con HOME y
   `ORCHESTOS_HOME` temporales poblados por el fixture (nunca el HOME real): abrir Settings › Storage, ver barra y
   grupos, marcar Sessions, Free up → confirmar → la cabecera dice `Freed …` y el archivo ya no existe en disco.
   Captura `docs/done/evidence/USO.64-storage.png` (claro y oscuro) para revisión del cerebro.
