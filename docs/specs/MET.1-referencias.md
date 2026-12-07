# MET.1 — Cómo resuelven otros ADE el routing por rol (referencias)

Investigación 2026-12-07 (`delegate investigar`, Claude Sonnet, web). Lo marcado "resumen" solo se vio en el
resumen del buscador; lo "no verificado" no se encontró en las fuentes leídas. La aplicación a OrchestOS es
propuesta, no hecho.

**Conclusión:** en las herramientas revisadas, lo normal sin configuración es heredar el modelo del padre sin avisar. Lo más cercano a "sin respaldo silencioso" es Factory Droid con un modelo fijado y bloqueado. En las páginas leídas no vi que ninguna imponga revisión con otro proveedor; eso no prueba que no exista.

## Por herramienta

**Claude Code**
- Orden de resolución: parámetro `model` que pasa Claude al lanzar, `model:` del subagente, `CLAUDE_CODE_SUBAGENT_MODEL`, modelo principal ([docs](https://code.claude.com/docs/en/sub-agents.md)). El orquestador puede elegir por subtarea, solo con alias.
- Si `availableModels` bloquea el modelo, usa un sustituto; en subagentes de primer nivel de sesiones interactivas avisa nombrando ambos ([docs](https://code.claude.com/docs/en/sub-agents.md)).
- Si el modelo cae, la cadena `fallbackModel` es opcional y avisa al cambiar ([model-config](https://code.claude.com/docs/en/model-config)).
- `/tasks` muestra el modelo de cada subagente ([docs](https://code.claude.com/docs/en/sub-agents.md)).

**Codex CLI**
- Orden: archivo de agente propio (manda), valor explícito al lanzar, `agents.default_subagent_model`, modelo del padre ([docs](https://learn.chatgpt.com/docs/agent-configuration/subagents)).
- No verificado: qué pasa si el modelo no está disponible y si la UI muestra cuál corrió.

**Factory Droid**
- `inherit` por defecto. El padre puede pasar `complexity: light|medium|heavy` y cada nivel mapea a un modelo ([custom droids](https://docs.factory.com/cli/configuration/custom-droids)).
- Modelo fijado bloqueado por la organización o sin configuración BYOK: prueba `modelFallbacks`; si no hay, error y el subagente no arranca. Excepción documentada: un ID BYOK sin prefijo `custom:` acaba en otro modelo permitido (misma fuente).
- Missions separa modelo de orquestador, worker y validador ([referencia](https://docs.factory.com/missions/reference)). No exige que difieran.

**Orca**
- `worker-start --model/--effort` por lanzamiento, solo en algunos agentes; el recibo guarda `launch.requested` y `launch.effective` ([docs](https://github.com/stablyai/orca/blob/main/docs/site/content/docs/cli/orchestration.mdx)).
- Regla deliberada: el orquestador pasa `--model` solo si el usuario lo nombró; si no, se usa el default del agente ([PR #19109](https://github.com/stablyai/orca/pull/19109), fusionado).

**Cursor**
- `inherit` o ID. Si el modelo está bloqueado o fuera del plan, cae a uno "compatible"; la tarjeta de la subtarea muestra el que corrió ([docs](https://docs.grok.com/build/agents-window/subagents.md)).
- Reserva: `cursor.com/docs/subagents.md` redirige a ese dominio, con el producto llamado "Grok Build".

**OpenCode**
- Sin `model`, el subagente hereda el de la sesión; el modelo inválido no está documentado ([docs](https://opencode.ai/docs/agents/)).
- Hay reportes de `model:` descartado en silencio ([#50849](https://github.com/anomalyco/opencode/issues/50849), [#50925](https://github.com/anomalyco/opencode/issues/50925); solo vi el resumen del buscador).
- [#68704](https://github.com/anomalyco/opencode/issues/68704) reportó un modelo inesperado y sin rastro; se cerró sin reproducir.

**Kilo / Roo**
- Kilo: modelo por agente; sin él, hereda el del invocador ([docs](https://kilo.ai/docs/customize/custom-subagents)). El modo Orchestrator figura como obsoleto ([novedades](https://kilo.ai/docs/code-with-ai/platforms/vscode/whats-new), solo resumen del buscador).
- Roo: el Orchestrator elige el modo por subtarea ([docs](https://roocodeinc.github.io/Roo-Code/features/boomerang-tasks)); cada modo recuerda su último modelo ([modos](https://docs.roocode.com/basic-usage/using-modes), resumen). Eso causó mezclas inesperadas ([#3615](https://github.com/RooCodeInc/Roo-Code/issues/3615), resumen).

**Aider y Conductor**
- Aider: sin `--editor-model`, elige un editor según el modelo principal ([docs](https://aider.chat/docs/usage/modes.html)).
- Conductor: permite fijar modelo y nivel de razonamiento para revisiones ([changelog 0.22.6](https://www.conductor.build/changelog/0.22.6-conversation-summaries-codex-diffs-and-custom-review-models), resumen).

No investigué T3 Code, Kiro (salvo como worker de Orca), Zed ni Sculptor.

## Tabla

| Herramienta | Cómo asigna | Sin config | Muestra lo que corrió |
|---|---|---|---|
| Claude Code | subagente y llamada | hereda | sí, `/tasks` |
| Codex | agente, lanzamiento, default | hereda | no verificado |
| Factory | droid, nivel, rol de misión | hereda | no verificado |
| Orca | flag por worker | default del agente | sí, en el recibo |
| Cursor | subagente | hereda (según plan) | sí, en la tarjeta |
| OpenCode | por agente | hereda | no verificado |
| Kilo | por agente o modo | hereda | no verificado |
| Aider | main y editor | editor automático | no verificado |

## 3 ideas para OrchestOS

La aplicación a OrchestOS es propuesta mía; las fuentes respaldan el mecanismo.

1. **Rol sin modelo disponible = la tarea no arranca.** El respaldo solo existe si el usuario lo declara, y se anuncia. En la prueba de punta a punta, un rol heredado o sustituido es fallo. Fuentes: [Factory](https://docs.factory.com/cli/configuration/custom-droids), [Claude Code](https://code.claude.com/docs/en/model-config).
2. **Recibo por paso con `solicitado`, `efectivo` y origen** (rol, nivel, heredado, respaldo), visible en la tarjeta. La prueba compara ambos. El `efectivo` conviene sacarlo de la salida del CLI, no de la config. Fuentes: [Orca](https://github.com/stablyai/orca/blob/main/docs/site/content/docs/cli/orchestration.mdx), [Cursor](https://docs.grok.com/build/agents-window/subagents.md).
3. **El orquestador elige un nivel, no un modelo.** Declara `light|medium|heavy` y la config del usuario lo traduce. Encaja con tu método y con no elegir modelos por cuenta propia. Fuentes: [Factory](https://docs.factory.com/cli/configuration/custom-droids), [Orca #19109](https://github.com/stablyai/orca/pull/19109).

Para el QA de otro proveedor tendrás que imponerlo tú: comparar el proveedor efectivo de quien escribió y de quien revisó, y fallar si coinciden. Un [preprint](https://arxiv.org/abs/2610.10961) exige además entrada completa, salida utilizable y estados de fallo explícitos; encontró revisiones dadas por buenas con entrada truncada o con salida distinta de cero.
