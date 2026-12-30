# Informe de interfaz — 2026-12-30 (origen de PUL.11 a PUL.15)

Preguntas de Carlos sobre Settings, Work, Context y Skills. Todo spec que salga de aquí enlaza `docs/reference/ui-criterios.md`.

## 1. Base branch (Settings → proyecto → General)

- **Qué hace:** es la rama de la que parte la copia aislada de cada **tarea** y a la que vuelve el trabajo aprobado. Vacía, usa la rama actual del proyecto; si la elegida ya no existe,
  también, con un aviso en el run (`src/run/sandbox-policy.ts:131`, `src/run/sandbox.ts:204`).
- **Qué no hace:** no afecta al chat ni a Dev, que trabajan en la carpeta tal como está.
- **Fallo:** la pantalla no dice nada de esto (`ProjectGeneralSettings.tsx:94`).

## 2. Pestaña Work

- Salió de Settings (elección de Carlos, 12-30) y se abría desde el menú `⋯`. Como no se encontraba, `80e8f2dc` la dejó fija en Dev. Carlos, el mismo día: no tiene sentido que ocupe ese sitio.
- **Fallo:** arreglar "no la encuentro" gastando espacio permanente. Quitar lo fijo en cualquier caso; falta decidir el acceso (PUL.11).

## 3. Context

- Muestra `CONTEXT.md` de la raíz del proyecto y nada más. Lo escribe `orchestos context update` (`src/cli.ts:205`): título, stack y los 5 últimos runs. En este repo se editó a mano y lleva semanas parado.
- **Fallo de fondo** (corregido el 12-30 al preparar PUL.13): si el archivo existe, las tareas lo reciben en lugar del resumen del proyecto que OrchestOS genera y guarda en la DB (`src/run/middlewares/context-inject.ts:9`).
  El `AGENTS.md` real no se pierde con Claude o Codex, que lo leen por su cuenta; el ejecutor por API no lo recibe nunca.
- Uso medido en la DB: 11 runs con `CONTEXT.md`, 873 con `AGENTS.md`, 566 sin dato.

## 4. Skills: probado con los tres enlaces reales

Se pasaron por el importador (`src/skills/markdown-import.ts`), sin guardar nada.

| Enlace | Repo tal cual | Carpeta de la skill |
|---|---|---|
| `rileycx/better-microcopy` | rechazado | entra |
| `gwevans/skills` (deslop-ui) | rechazado | entra |
| `heydamir/unslop` | rechazado | rechazado: 33 510 caracteres el archivo, tope 32 000 (`src/skills/registry.ts:153`) |

- Los archivos `references/` no se importan: solo sale un aviso.
- **No llegan al chat.** Las skills añadidas se aplican a tareas (`src/skills/catalog.ts:200`, `src/run/prompt.ts:90`); al chat solo entra `grilling` (`src/chat/chat-context.ts:464`). Desde CUPO.1.9 el
  chat hace el trabajo él mismo, así que una skill añadida casi nunca actúa. La pantalla dice "When it fits the task" y no lo avisa.

## 5. Settings frente a Orca y T3

Código leído el 12-30: Orca `stablyai/orca` (índices de búsqueda de sus ajustes) y T3 `pingdotgg/t3code` (`packages/contracts/src/settings.ts`). Se leyeron nombres y descripciones; no se probaron las apps.

**Falso hoy: "Language".** Español solo traduce trozos: 6 archivos de la interfaz consultan el idioma. El resto queda en inglés.

| Sección | Tenemos | Falta y vale la pena | Quién lo tiene |
|---|---|---|---|
| General | Language, Do you write code? | agente y modelo de un chat nuevo; permiso por defecto; no dormir el equipo mientras trabaja un agente; seguir al reponerse el cupo; versión y actualizar; abrir en (editor externo) | ambos (no dormir: T3; abrir en: Orca) |
| Appearance | tema, escala, ignorados de git, colores del diff | seguir el tema del sistema; fuente de interfaz y de código; reducir efectos; tamaño de texto del chat; qué cupos salen en la barra | Orca |
| Chat | tecla de envío, cola, dictado, confirmaciones | bajar al enviar; archivos cambiados por turno; compactar chats inactivos | Orca; compactar: ambos |
| Terminal | fuente, tamaño, interlínea, cursor, scrollback | shell; copiar al seleccionar; Option como Alt; ligaduras; contraste; importar de Ghostty | Orca |
| Browser | recientes, servidor, historial | página de inicio; zoom; buscador; dónde se abren los enlaces; permisos por sitio; acceso del agente | Orca; acceso del agente: T3 |
| Editor | autoguardado, ajuste de línea, tamaño, diff | fuente; interlínea; minimapa; blame; ajuste de línea en diffs | Orca |
| Notifications | al terminar, al pedir algo, sonido | callar con la ventana enfocada; volumen; probar | Orca |
| Git (no existe) | — | prefijo de rama; mensaje de commit; traer cambios solo; rama base con su explicación | ambos |
| Proyecto | nombre, icono, rama base, script inicial | variables de entorno; carpeta de copias; script al archivar | Orca |

**Fuera a propósito:** telemetría, móvil, SSH, máquinas virtuales, cuentas múltiples, MCP, mascota. No responden a una necesidad vista en OrchestOS.

**Regla:** un ajuste entra solo si cambia algo comprobable. Cada uno lleva una prueba que falla al desconectarlo, y su texto sale de lo que hace el código.
