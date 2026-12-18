**Confirmo parcialmente la tesis: OrchestOS elimina capacidades nativas y hay un daño concreto atribuido al harness. No está demostrado que todos sus controles perjudiquen ni que los otros ADE “no pierdan nada”.** La decisión recomendada es conservar el runtime del proveedor y añadir aislamiento, coordinación, evidencia y revisión humana; cada desviación del comportamiento nativo debe justificar qué protege y demostrar que no rompe capacidades.

No edité archivos, delegué ni repetí las pruebas de generación.

**Qué respalda la investigación externa**

| Fuente | Evidencia y consecuencia para OrchestOS |
|---|---|
| [OpenAI: Codex App Server](https://openai.com/index/unlocking-the-codex-harness/) | Recomienda App Server para integrar Codex y compartir su harness entre clientes. OrchestOS ya usa esa vía: el problema observado está en cómo la configura, no en necesitar otro motor. |
| [Anthropic: harnesses para tareas largas](https://www.anthropic.com/research/effective-harnesses-for-long-running-agents) | Añade inicialización, objetivos incrementales, estado persistente y verificación. Refuta “todo prompt añadido sobra”: la guía puede mejorar resultados cuando resuelve un fallo medido. |
| [Claude Agent SDK: prompts](https://code.claude.com/docs/en/agent-sdk/modifying-system-prompts) | Ofrece instrucciones de proyecto, extensión del preset y prompts personalizados. Para un ADE generalista recomiendo extender lo indispensable, conservando el comportamiento base. Es una decisión de arquitectura, no una prohibición del proveedor. |
| [Codex: AGENTS.md](https://learn.chatgpt.com/docs/agent-configuration/agents-md) y [skills](https://learn.chatgpt.com/docs/build-skills) | La configuración global, instrucciones del proyecto y skills forman parte de las capacidades del agente. Ocultarlas altera el entorno que el usuario espera. |
| [T3 Code](https://t3.codes/docs?trk=public_post_comment-text) y [configuración de herramientas](https://t3.codes/docs/tools) | Se presenta como interfaz de harnesses existentes; descubre herramientas desde configuraciones de los agentes. Es evidencia favorable a preservar configuración, no una prueba de paridad completa. |
| [Conductor](https://www.conductor.build/docs/reference/harnesses) | Distingue explícitamente runtime del agente y capa de workspaces, sesiones, diffs y checks. Es la separación de responsabilidades que recomiendo. |
| [Orca](https://orca.dev/docs) y [agentes soportados](https://orca.dev/docs/agents/supported?__orca_moved=1) | Usa worktrees y agentes existentes, pero documenta Agent Teams desactivado por defecto. “Casi nativo” no equivale a ausencia de decisiones propias. |
| [Vibe Kanban](https://github.com/BloopAI/vibe-kanban/blob/main/docs/configuration-customisation/agent-configurations.mdx) | Expone perfiles con modelos y permisos. Respalda hacer explícitas las diferencias de configuración en vez de imponerlas silenciosamente. |

Consulté también los insights **INS-2026-015**, **INS-2026-029** e **INS-2026-010** del vault: diagnosticar el harness, proteger mediante controles técnicos y exigir reversibilidad con evidencia. Son criterios internos; no los uso como demostración causal de las pruebas.

**Auditoría y decisión**

Las referencias siguientes son relativas al worktree auditado. “Quitar” significa retirar el valor impuesto por defecto; una restricción explícita solicitada por el usuario sigue siendo válida.

| Imposición | Decisión | Evidencia y fundamento |
|---|---|---|
| Prompts adicionales | **Reemplazar parcialmente por contrato y checks** | `src/run/executors/task-prompt.ts:43` concatena contexto, skills, memoria, progreso e instrucciones. Conservar objetivo, criterios, capacidades y estado; retirar duplicaciones y prescripciones sin beneficio demostrado. El volumen 4,7–28,8 k procede del spec, no lo medí de nuevo. Longitud por sí sola no demuestra daño. |
| Guía de alcance | **Quedarse** | `src/prompts/task/cli-scope.md:2` dice expresamente que los outputs son guía, permite editar lo necesario y pide evidencia final. Este texto favorece autonomía; no respalda la tesis de que todo el prompt aprieta. |
| Prohibición general de escrituras Git | **Reemplazar por controles concretos** | `src/prompts/task/cli-git.md:1` agrupa commit con reset, checkout, rebase y push. Son riesgos distintos. Mantener protección frente a publicación y pérdida de trabajo; resolver ownership del historial mediante política explícita. El prompt no constituye una frontera de seguridad. |
| Claude `--tools` cerrado | **Quitar como catálogo fijo; mantener permisos efectivos** | `src/run/executors/external.ts:311` y `:659`; `src/agent-policy/turn-policy.ts:40` limita las tareas a edición, lectura y Bash. Excluye capacidades nativas y futuras. Tener Bash tampoco convierte esa lista en aislamiento suficiente. No verifiqué un fallo de Prueba6 causado específicamente por esta lista. |
| `--disallowedTools Agent` | **Quitar por defecto** | `src/run/executors/cli-registry.ts:58`; chat lo aplica en `external.ts:658`. Bloquea una estrategia de ejecución. Si la razón es coste o permisos, esos límites deben propagarse a los hijos y comprobarse antes de habilitarlos. No basta con retirar el flag sin verificar esa propagación. |
| `--strict-mcp-config` | **Quitar el aislamiento obligatorio de configuración** | `external.ts:311` y `:657`. Excluye servidores del entorno del usuario salvo los suministrados. Recomiendo configuración heredada con procedencia visible y aprobación de capacidades externas. Un MCP puede producir efectos fuera del worktree: heredarlo no significa autorizarlo indiscriminadamente. |
| `--settings` propio | **Reemplazar por una capa mínima de seguridad** | `external.ts:72` contiene protección de secretos, pero también `allowWrite: ['//']`, red `'*'` y `failIfUnavailable: false`. No debe borrarse entero ni presentarse como confinamiento estricto sin probar su efecto. Mantener protección de secretos y verificar límites reales con sondas. |
| Claude modo manual | **Quedarse cuando corresponde a la elección del usuario** | `external.ts:320` lo aplica cuando existe adaptador de aprobación y el modo no es `full`. No es una imposición universal. Debe permitir aprobar, rechazar y continuar sin perder trabajo. |
| Codex plugins desactivados | **Quitar por defecto** | `src/run/executors/codex.ts:90` desactiva plugins y remote plugin; el motivo escrito es ahorrar unos 116 MB por proyecto. Eso justifica una opción de optimización, no retirar capacidades silenciosamente. No atribuyo la pérdida de imágenes a estos flags. |
| Codex `ephemeral: true` | **Quitar para tareas normales** | `src/run/executors/codex-app-server.ts:1341`. Es la desviación con evidencia causal aportada: cambia la disponibilidad de la ruta de la imagen. Usar sesiones persistentes y una política explícita de retención. |
| Sandbox y aprobaciones Codex | **Quedarse, con equivalencia comprobada por modo** | `codex-app-server.ts:1322`, `:1337` y `:1375`. Son fronteras de acción, no prescripciones de cómo resolver. En otra ruta aparece `approvalPolicy: 'never'` (`:1128`): no afirmar paridad entre superficies sin probarlas. |
| Política por superficie | **Reemplazar restricciones incidentales por capacidades y autorizaciones explícitas** | `src/agent-policy/turn-policy.ts:109` en adelante deriva herramientas, escritura y red de chat/general/dev/cut. Separar una conversación de solo lectura es válido; que el mismo permiso implique capacidades distintas según proveedor exige explicación y gate. |
| Worktree y preservación | **Quedarse** | `src/prompts/task/cli-scope.md:4` promete conservación; `src/run/harness.ts:870` preserva intentos y pausa al agotarlos. La recuperación real tras caída sigue requiriendo prueba: worktree no aísla red, secretos ni efectos externos. |
| Build, tests y lint | **Quedarse como verificación independiente** | `src/run/verification.ts:21` define esos checks y `:41` registra salida, timeout y fallo del verificador. Distinguir fallo del producto de infraestructura; un timeout no prueba que el producto esté mal. |
| QA y criterios | **Quedarse** | `src/run/qa.ts:308` exige cantidad de resultados y `:355` comprueba evidencia literal. La evidencia textual no sustituye ejecución o inspección visual. |
| Integridad | **Reemplazar bloqueo heurístico por diagnóstico verificable cuando no sea una invariante** | `harness.ts:1285` calcula señales y `:1294` decide reintento según historial y presupuesto. Mantener señales; reservar rechazo obligatorio para propiedades demostrables. No medí falsos positivos. |
| Tres intentos | **Reemplazar número universal por presupuesto recuperable** | `src/run/qa.ts:388` fija tres; `harness.ts:1847` pausa al agotarlos. La pausa protege recursos y ya evita un fallo terminal en esa rama. Recomiendo presupuesto configurable y motivos distintos para defecto, infraestructura y juez. |

**Daño demostrado y límites**

**Sí: pérdida del flujo normal de entrega de imágenes.** El spec aporta el contraste nativo / `ephemeral:false` / `ephemeral:true` y el rodeo de 48 fragmentos base64: `docs/specs/DIAG-harness-macro.md:15–18`.

La inspección de los artefactos existentes corrobora partes del contraste:

- `/tmp/diag-img/native.jsonl:18–19`: el agente copia desde `generated_images` a `assets/gen/hero.png`.
- `/tmp/diag-img/stdin.jsonl:3`: lanzamiento con `ephemeral:false`.
- `/tmp/diag-img/stdin.jsonl:7`: lanzamiento con `ephemeral:true`, conservando `approvalPolicy:on-request`.
- `/tmp/diag-img/stdin.jsonl:11`: variante efímera con `untrusted`.
- `src/run/executors/codex-app-server.ts:1341`: configuración actual responsable según el diagnóstico aportado.

**Límite:** no repetí el experimento ni audité íntegramente cada evento; el resultado de los 48 fragmentos y la conclusión causal completa se apoyan en la medición suministrada. Los directorios `prueba5/runs` y `prueba6/runs` no estaban disponibles en las rutas del worktree consultadas. No atribuyo a reglas concretas los demás fallos de `NEXT.md` —desbordamiento de contexto, PATH del juez o actividad invisible— sin reconstruir sus trazas.

Tampoco verifiqué MonoCode ni una matriz funcional completa de los competidores. La afirmación “no se pierde nada” queda **no demostrada**.

**Principios verificables y orden recomendado**

1. **Preservar capacidades nativas salvo una restricción explícita y justificada.** Cada diferencia debe aparecer en la configuración efectiva y tener contraprueba. Fundamento: App Server de OpenAI y pérdida observada por `ephemeral`.
2. **Separar autorización de aceptación.** Sandbox y aprobaciones deciden qué acciones pueden ocurrir; checks y QA deciden si el resultado cumple. Fundamento: INS-2026-029, `external.ts:72` y `qa.ts:308`.
3. **Dar objetivo, contexto y evidencia exigida; permitir iteración.** Las prescripciones de proceso necesitan beneficio medido. Fundamento: guía de Anthropic y `cli-scope.md:2`.
4. **Toda pausa conserva trabajo y permite continuar.** Un fallo de infraestructura o del juez debe identificarse como tal. Fundamento: INS-2026-010 y preservación existente en `harness.ts:870`.

| Orden | Cambio propuesto | Gate que debe demostrarlo |
|---|---|---|
| 1 | Retirar efimeridad en tareas Codex | Mismo pedido y configuración que la reproducción: imagen válida en el proyecto, referenciada por la web y visible en captura; reiniciar servidor y reanudar la sesión. |
| 2 | Precisar y comprobar la frontera efectiva antes de ampliar herramientas | Sondas de escritura fuera del workspace, rutas protegidas, secretos y symlinks; aprobación, rechazo y continuación. Probar también cuando el sandbox no esté disponible. |
| 3 | Restaurar herramientas, plugins y MCP autorizados | Comparación nativo/ADE con misma versión y configuración: skill, MCP, web, imagen y subagente. Las capacidades permitidas funcionan; las denegadas siguen denegadas, incluidos los hijos. |
| 4 | Reducir instrucciones añadidas y unificar políticas entre superficies | Comparación sobre tareas representativas con criterios idénticos. Medir cumplimiento, intervención humana y capacidades disponibles; no aceptar solo una reducción de tokens. |
| 5 | Ajustar recuperación, integridad y presupuesto | Inyectar defecto real, falso positivo, juez indisponible y agotamiento. Cada caso conserva el diff, informa causa correcta y permite continuar; ninguno obtiene aprobación sin evidencia. |

Estas son propuestas de decisión y gates pendientes, no cambios ejecutados ni resultados verificados.
