# USO.74 — Editar un mensaje del usuario (rewind desde cualquiera)

Referencias verificadas (gh api, 2026-12-02): T3 Code `docs/user/composer.md` ("Edit from here": rebobina la conversación a
antes del mensaje y lo devuelve al composer; por defecto "Revert and keep changes", archivos opcional) y Orca
`use-native-chat-rewind.ts` ("Discard this message and everything after it? The message returns to the composer so you
can edit and resend it. File changes on disk are kept."). Ambos: conversación sí, archivos se conservan, confirmación,
mensaje de vuelta al composer. Carlos (2026-12-02, corregido): como T3 y Orca, CUALQUIER mensaje del usuario, primero o último. Antes pidió solo el último; el
trabajo parcial que ya está en el árbol (otro intento) se ajusta, no se rehace.

## Qué hace

Bajo cada mensaje del usuario (hover, junto a Copy) aparece `Edit`. Al pulsarlo: confirmación de una línea; al
confirmar se borra ese mensaje y todo lo posterior (respuesta del asistente, su turn) y el texto vuelve al composer de
esa sesión para editarlo y reenviarlo. Los archivos y las tareas ya creadas se quedan.

## Qué cambiar

1. `src/db/chat-sessions.ts` (junto a `deleteChatSession`, l.374): `rewindToUserMessage(sessionId, messageId)`: en transacción,
   valida que `messageId` sea un `chat_messages` `role='user'` de esa sesión, borra ese y los de id mayor y los `chat_turns` de esos
   `turn_id`, y llama `clearClaudeChatSession` (l.350) y el equivalente para Codex (`codex_thread_id`,
   `codex_context_hash`, l.299-310) para que el CLI no recuerde lo borrado (`decideClaudeResume` ya reenvía la
   transcripción si no hay sesión). Devuelve `{ content }` del mensaje borrado o `null` si no hay.
2. Rechazar con 409 si hay un turno en curso en la sesión (`chat_turns` con estado no terminal) — mensaje de una línea.
3. `src/dashboard/server.ts` (bloque `/api/chat/sessions`, l.652-670): `POST /api/chat/sessions/:id/rewind`; handler en
   `src/dashboard/handlers/chat-sessions.ts` con el mismo patrón de validación de sesión/proyecto que sus vecinos.
4. Frontend: `OrchestChatView.tsx` ~l.404 (`isUser`): acción `Edit` en todo mensaje user, deshabilitada con turno en curso;
   confirmación con el componente de confirmación que ya use la app (no `window.confirm`); texto `Edit message?` (título) y `Discards later messages.` (una línea); al confirmar: llamar la API, recargar los
   mensajes de la sesión y `writeComposerDraft(threadId, content)` (`src/dashboard/app/src/lib/composer-drafts.ts:17`),
   foco al composer. Estilo de botón = el de Copy de los vecinos; una palabra.
5. Adjuntos del mensaje: si el mensaje tenía adjuntos, no se restauran (decir en el reporte si el modelo de datos los
   guarda); el texto sí.

## Qué no tocar

Regenerar, fork, borrar mensaje suelto, revertir archivos o tareas (ítem aparte si Carlos lo pide).

## Verificación

- Test de DB: borra el user elegido + posteriores y sus turns; limpia claude/codex; con 3 pares, rebobinar el 1.º deja vacío y el 2.º deja 1 par; id que no es user o de otra sesión → null/404.
- Test de handler: 409 con turno en curso; 404 sesión inexistente.
- Test del componente: `Edit` en cada mensaje user y en ningún mensaje del asistente.
- `bunx tsc --noEmit`, `bun run lint`, `ui:text-gate`, `bun run test:coverage`.
- Gate en vivo (navegador, Playwright): enviar un mensaje, esperar respuesta, `Edit` → confirmar → el texto está en el
  composer, el hilo termina en el mensaje anterior, reenviar funciona y el siguiente turno no ve lo borrado (comprobar
  que el CLI/mocks reciben transcripción sin el mensaje descartado). Captura revisada. Evidencia `.json`.

## Estado del árbol al re-delegar

Un intento anterior (solo "último mensaje") quedó a medias en el árbol: `src/db/chat-sessions.ts`, `chat-sessions.ts`
(handler), `server.ts`, `api/chat.ts`, `App.tsx`, `OrchestChatView.tsx` y los tests/flow nuevos. Es del lote. Léelo, conserva lo
que sirva y generalízalo a `messageId` (cualquier mensaje user); no lo reescribas desde cero. Archivos y tareas NO se
revierten (eso es USO.74.2, no tocar).
