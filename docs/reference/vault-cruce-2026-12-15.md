# Vault ↔ OrchestOS — skills y herramientas (2026-12-15)

Cruce de las 24 fuentes de `MemoriesMD/raw/ai/skills/` y las 62 fichas de `MemoriesMD/wiki/tools/` contra el producto
(`skills/`, `~/.orchestos/skills/`, `src/`) y el método (`~/.agent-method/`). Análisis: Codex Sol (`analizar`); muestreo
verificado por Opus (Impeccable en `skills/frontend-design.yaml:29` y `~/.orchestos/skills/impeccable.yaml`). Rutas de
fichas relativas a `MemoriesMD/wiki/tools/`.

### Skills

| Fuente | Qué aporta (≤10 palabras) | Estado | Dónde | ¿Vale la pena? |
|---|---|---|---|---|
| `andrej-karpathy-skills` · `wiki/concepts/claude-code-skills.md:51` | Pautas para verificar supuestos y reducir cambios innecesarios | ADOPTADO | Biblioteca local `~/.orchestos/skills/karpathy-guidelines.yaml:114`; importación verificada en SK.1, `docs/done/bloque-SKILLS.md:34` | — |
| Impeccable · `impeccable.md:13` | Reglas y auditorías contra interfaces genéricas | ADOPTADO | Reglas destiladas en `skills/frontend-design.yaml:29`; importación local en `~/.orchestos/skills/impeccable.yaml:216`, con auxiliares pendientes según `docs/done/next-hasta-2026-12-04.md:296` | — |
| Claude Design Skillstack · `claudedesignskills.md:14` | Skills de animación 3D, WebGL y gráficos interactivos | EN MÉTODO | El método prescribe `core-3d-animation` para trabajos 3D. `~/.agent-method/claude-only/docs/diseno/design-base.md:196` | — |
| Emil Kowalski · `emilkowalski-design-skills.md:13` | Criterio de animación, easing y revisión de movimiento | EN MÉTODO | Guía de pulido de animaciones existentes. `~/.agent-method/claude-only/docs/diseno/design-base.md:194` | — |
| Google `DESIGN.md` · `wiki/concepts/claude-code-skills.md:25` | Formato persistente para describir identidad visual | PARCIAL | Se usa su filosofía para documentar decisiones visuales. `skills/design-brief-inference.yaml:23`, `skills/design-brief-inference.yaml:69` | — |
| Fable Method · `fable-method.md:16` | Verificación adversarial y evidencia exigida en cada decisión | PARCIAL | K.1 conserva evidencia literal por criterio; ERP.5.2 retiró el segundo juez. `docs/done/sprint-22.md:1085`, `src/run/qa.ts:284`, `docs/done/bloque-ERP.md:589` | — |
| `mattpocock/skills` · `wiki/concepts/claude-code-skills.md:54` | Revisión, TDD, interrogación de specs y traspaso | PARCIAL | Reglas de revisión, adaptación de handoff e imports locales de TDD, grilling y to-spec. `skills/pro/code-review.yaml:3`, `scripts/handoff.ts:5`, `~/.orchestos/skills/tdd.yaml:84`, `~/.orchestos/skills/grilling.yaml:59`, `~/.orchestos/skills/to-spec.yaml:128` | — |
| Taste Skill · `taste-skill.md:10` | Dirección visual y variación contra diseños genéricos | PARCIAL | Inferencia de dirección visual destilada en `skills/design-brief-inference.yaml:22` | — |
| UI UX Pro Max · `ui-ux-pro-max.md:10` | Sistemas visuales, tokens y reglas de usabilidad | PARCIAL | Tokens y reglas UX destilados en `skills/design-tokens.yaml:22`, `skills/ux-guidelines.yaml:22` | — |
| Vercel `npx skills` · `vercel-skills-cli.md:14` | Descubre, instala y actualiza skills de agentes | PARCIAL | Usa el índice curado de `skills.sh` vía Autoskills y un importador propio. `src/skills/fetch.ts:3`, `src/dashboard/handlers/skills.ts:319` | — |
| `addyosmani/agent-skills` · `addyosmani-agent-skills.md:10` | Flujo de ingeniería completo con criterios de calidad | NO ADOPTADO | — | No. El paquete duplica etapas del flujo actual. `AGENTS.md:52` |
| `awesome-design-md` · `awesome-design-md.md:8` | Referencias visuales `DESIGN.md` por marca | NO ADOPTADO | N.5.1 lo registró como candidato para importar por tarea. `docs/done/sprint-25.md:160`, `docs/done/ideas-2026-07.md:1152` | Sí. Probar una referencia autorizada en una sola tarea web. |
| `awesome-skills-security` · `awesome-skills-security.md:14` | Colección de skills para pruebas de seguridad | NO ADOPTADO | — | No. La revisión defensiva actual tiene una skill propia. `skills/security-review.yaml:4` |
| Nano Banana Parallax · `google-nano-banana-parallax.md:14` | Genera capas 2.5D y verifica contraste en scroll | NO ADOPTADO | — | A futuro. Activarla si una portada requiere capas generadas. `google-nano-banana-parallax.md:18` |
| UI Skills e `ibelick/ui-skills` · `ui-skills-directory.md:15` | Directorio y selector de skills de diseño | NO ADOPTADO | — | A futuro. Evaluar una comprobación de accesibilidad si aparece una brecha concreta. `ui-skills-directory.md:56` |
| `jakubkrehel/skills` · `jakubkrehel-skills.md:14` | Guías de animación, tipografía, layout y color | NO ADOPTADO | — | A futuro. Probar una guía ante un defecto visual repetido. `jakubkrehel-skills.md:20`, `NEXT.md:29` |
| Maintainer Orchestrator · `maintainer-orchestrator.md:14` | Coordina mantenimiento multirrepo con un agente por repositorio | NO ADOPTADO | — | No. Está ligado al flujo del autor. `share/repos-y-skills.md:145` |
| Marketing Skills · `marketingskills.md:14` | CRO, copy, SEO, analítica y crecimiento | NO ADOPTADO | — | A futuro. Usar una skill puntual para una landing con objetivos de conversión. `marketingskills.md:18` |
| MengTo Skills · `mengto-skills.md:14` | Convierte referencias en video en instrucciones de diseño | NO ADOPTADO | — | Sí. Probar el flujo cuando una referencia dependa de movimiento. `mengto-skills.md:18`, `NEXT.md:27` |
| Obsidian Skills · `obsidian-skills.md:10` | Automatiza Markdown, Bases, Canvas y CLI de Obsidian | NO ADOPTADO | — | No. Su aplicación directa es el vault. `share/repos-y-skills.md:117` |
| Ponytail · `ponytail.md:13` | Empuja al agente a la solución más simple | NO ADOPTADO | — | No. La poda ya es una regla del método y tiene decisiones verificables. `~/.agent-method/rules.md:22`, `docs/done/bloque-PROC.md:5` |
| Scrolltide AI Studio · `scrolltide-ai-studio.md:15` | Ejemplos funcionales de animación vinculada al scroll | NO ADOPTADO | — | Sí. Usar un ejemplo puntual para implementar y verificar movimiento. `scrolltide-ai-studio.md:17` |
| SkillOpt · `skillopt.md:13` | Optimiza instrucciones de skills con evaluaciones controladas | NO ADOPTADO | — | A futuro. Primero medir cuáles aportan con muestras suficientes. `docs/done/bloque-SKILLS.md:11` |
| Vercel Agent Skills · `vercel-agent-skills.md:19` | Buenas prácticas de React, accesibilidad y rendimiento web | NO ADOPTADO | — | Sí. Probar `react-best-practices` bajo demanda ante un defecto medible. `vercel-agent-skills.md:19`, `docs/done/bloque-SKILLS.md:28` |
| Mutation Testing Skill · `mutation-testing-skill.md:14` | Mide la calidad de tests introduciendo mutaciones | DESCARTADO | Inspiró la evaluación original, INS-2026-004; PROC.1 retiró la infraestructura y PROC.2 condicionó su vuelta. `insights/mutation-testing-measures-test-quality.md:2`, `docs/done/ideas-2026-07.md:1164`, `docs/done/bloque-PROC.md:11`, `docs/done/bloque-PROC.md:32` | — |
| RiskRadar + TraceMap AI · `riskradar-tracemap-ai.md:14` | Revisa riesgo y traza requisitos hasta los tests | DESCARTADO | Idea #54, descartado porque agregaba reportes sin comprobación mecánica. `docs/done/ideas-2026-07.md:1207` | — |

### Herramientas

| Fuente | Qué aporta (≤10 palabras) | Estado | Dónde | ¿Vale la pena? |
|---|---|---|---|---|
| 21st.dev · `21st-dev.md:11` | Catálogo de componentes UI reutilizables | EN MÉTODO | Fuente de componentes. `~/.agent-method/claude-only/METODOLOGIA.md:156` | — |
| Transitions.dev · `transitions-dev.md:14` | Catálogo de microinteracciones y transiciones web | EN MÉTODO | Referencia de movimiento. `~/.agent-method/claude-only/METODOLOGIA.md:154` | — |
| ECC · `ecc.md:7` | Patrones de supervisión, aprendizaje y costos del harness | PARCIAL | Monitor de contexto atribuido a ECC; otros patrones en S33–S35. `src/hooks/context-monitor.ts:2`, `docs/done/ideas-2026-07.md:639` | — |
| Engram · `engram.md:7` | Memoria persistente con búsqueda y deduplicación por tema | PARCIAL | Patrones `topic_key` y BM25 internos; se descartó integrar Engram. `docs/done/ideas-implementadas.md:97`, `src/db/memory.ts:51`, `docs/done/auditorias/2026-11-10.md:96` | — |
| Gentle-AI · `gentle-ai.md:6` | Flujos SDD por fases, contratos y continuidad | PARCIAL | Contratos Read/Write y continuidad adoptados; binario rechazado y refutador retirado. `docs/done/ideas-2026-07.md:645`, `docs/done/auditorias/2026-11-10.md:96`, `docs/done/bloque-ERP.md:589` | — |
| Grok Build · `grok-build.md:13` | Agente de código para terminal y editores | PARCIAL | Catálogo y detección del binario; el gate usa un ejecutable de prueba. `src/dashboard/handlers/providers.ts:284`, `scripts/ui-gate/flows/providers.mjs:33`, `scripts/ui-gate/flows/providers.mjs:193` | — |
| GSAP · `gsap.md:11` | Timelines y animaciones web activadas por scroll | PARCIAL | El verificador recorre páginas con animaciones GSAP; el método lo recomienda para animar. `src/verify/web.ts:182`, `docs/done/bloque-VER.md:19`, `~/.agent-method/claude-only/METODOLOGIA.md:154` | — |
| Kimi CLI · `kimi-cli.md:14` | Agente de código de Moonshot para terminal | PARCIAL | Registrado como `kimi`; TCLI dejó fuera su ejecución real. `src/run/executors/cli-registry.ts:172`, `docs/done/bloque-TCLI.md:26` | — |
| Agent Orchestrator · `agent-orchestrator.md:15` | Agentes paralelos, worktrees y seguimiento de PRs | NO ADOPTADO | Hay worktrees propios; no encontré atribución. `src/run/harness.ts:246` | No. El trabajo web actual pide mejorar Preview. `NEXT.md:25` |
| Agent Reach · `agent-reach.md:13` | Búsqueda y lectura de redes sociales | NO ADOPTADO | — | No. Preview y acceso web cubren el caso inmediato. `NEXT.md:10`, `share/repos-y-skills.md:141` |
| AI Website Cloner Template · `ai-website-cloner-template.md:14` | Reconstrucción web con capturas, estilos y diff visual | NO ADOPTADO | Hay navegador y verificación propios; no encontré atribución. `docs/done/bloque-VER.md:35` | Sí. Probar su comparación visual sobre una referencia autorizada. `ai-website-cloner-template.md:14`, `NEXT.md:30` |
| Anime.js Editor · `animejs-editor.md:17` | Ajusta timelines visualmente y guarda código | NO ADOPTADO | El método lo lista como referencia sin probar. `~/.agent-method/claude-only/docs/recursos.md:15` | A futuro. Probarlo cuando una animación requiera ajustar el timing a mano. `animejs-editor.md:36` |
| Apple Container · `apple-container.md:11` | Ejecuta contenedores Linux ligeros en Apple Silicon | NO ADOPTADO | — | No. Su alcance por host no ayuda a la validación pendiente en Windows. `share/repos-y-skills.md:139`, `NEXT.md:32` |
| Awesome LLM Apps · `awesome-llm-apps.md:13` | Ejemplos de agentes, RAG y voz | NO ADOPTADO | — | A futuro. Consultar un ejemplo cuando se abra un caso concreto. `awesome-llm-apps.md:19` |
| brainless · `brainless.md:8` | Componentes de interfaz para terminales de agentes | NO ADOPTADO | — | A futuro. Revisarlo si aparece una carencia concreta en la terminal. `share/repos-y-skills.md:57`, `NEXT.md:29` |
| code-review-graph · `code-review-graph.md:13` | Grafo incremental para revisar cambios de código | NO ADOPTADO | — | A futuro. Medir costo y contexto frente al flujo de revisión actual. `share/repos-y-skills.md:106` |
| CodeGraph · `codegraph.md:13` | Grafo local de símbolos para recuperar contexto | NO ADOPTADO | — | A futuro. Comparar recuperación y consumo de contexto antes de integrarlo. `share/repos-y-skills.md:106` |
| Codex Security · `codex-security.md:13` | Escaneo defensivo, seguimiento de hallazgos y revisión en CI | NO ADOPTADO | — | A futuro. Evaluarlo para una auditoría de seguridad concreta. `codex-security.md:15`, `codex-security.md:18` |
| Cuadernos Colab IA · `colab-notebooks-ia.md:10` | Material práctico de IA, búsqueda y planificación | NO ADOPTADO | — | No. Su valor aquí es formativo. `colab-notebooks-ia.md:14` |
| official-design-md · `design-md-tracker.md:13` | Índice de archivos de diseño oficiales | NO ADOPTADO | — | Sí. Consultarlo al preparar el `DESIGN.md` de un proyecto. `design-md-tracker.md:21` |
| Hive · `hive.md:15` | Compila objetivos en grafos multiagente persistentes | NO ADOPTADO | Referencia de arquitectura, con estudio pendiente. `docs/done/ideas-2026-07.md:714` | A futuro. Comparar recuperación de ejecuciones cuando haya un caso concreto. `docs/done/ideas-2026-07.md:724` |
| Learn Harness Engineering · `learn-harness-engineering.md:12` | Curso práctico con una auditoría del harness | NO ADOPTADO | INS-2026-015 quedó como candidato. `insights/harness-explains-unreliability-before-model.md:2` | A futuro. Usar el auditor puntualmente si se repite una falla del harness. `learn-harness-engineering.md:66` |
| Meetily · `meetily.md:11` | Transcribe y resume reuniones de forma local | NO ADOPTADO | — | No. Queda fuera del flujo web del lote. `NEXT.md:25` |
| OmniRoute · `omniroute.md:14` | Gateway multiproveedor con fallback por niveles | NO ADOPTADO | Referencia archivada como investigación. `docs/done/memoria-poda-2026-09-11.md:131` | A futuro. Considerarlo si el cupo bloquea repetidamente entregas. `omniroute.md:20`, `NEXT.md:13` |
| Open Design · `open-design.md:14` | Prototipos visuales locales con exportación a varios formatos | NO ADOPTADO | — | A futuro. Usarlo como referencia si aparece una necesidad concreta de exportación. `open-design.md:18` |
| OpenClaw · `openclaw.md:14` | Asistente personal conectado a canales de mensajería | NO ADOPTADO | — | No. Su flujo principal es mensajería personal. `openclaw.md:14` |
| Openship · `openship.md:14` | Despliegue y servicios autohospedados con CI/CD | NO ADOPTADO | — | No. El lote prioriza iteración y verificación local. `NEXT.md:25` |
| OpenWiki · `openwiki.md:13` | Genera y mantiene documentación del código | NO ADOPTADO | — | A futuro. Evaluarlo si mantener documentación demuestra ser un costo repetido. `openwiki.md:13`, `~/.agent-method/rules.md:22` |
| Pixel Perfect · `pixel-perfect.md:11` | Componentes React listos para copiar | NO ADOPTADO | Enlaces de referencia del método. `~/.agent-method/claude-only/docs/recursos.md:82` | A futuro. Elegir un componente cuando una tarea lo pida. `pixel-perfect.md:11` |
| React Bits Pro · `react-bits-pro.md:14` | Componentes premium y plantillas animadas para landings | NO ADOPTADO | El método lista la edición gratuita. `~/.agent-method/claude-only/docs/recursos.md:90` | A futuro. Evaluar una pieza concreta si un proyecto justifica el costo. `react-bits-pro.md:14` |
| Rivet agentOS · `rivet-agentos.md:14` | Aísla agentes en una VM dentro del proceso | NO ADOPTADO | — | A futuro. Compararlo si el aislamiento actual limita casos reales. `NEXT.md:46`, `rivet-agentos.md:14` |
| Cydonia · `cydonia.md:15` | Base de conocimiento por proyecto expuesta vía MCP | DESCARTADO | El vault la dejó como referencia por costo de contexto y solapamiento con el flujo actual. `cydonia.md:35`, `cydonia.md:41` | — |
| Graphify · `graphify.md:8` | Grafo semántico de código y documentación | DESCARTADO | Spike #46 rechazó el binario en runtime; extracción por símbolo quedó como candidata. `docs/done/sprint-26.md:413`, `docs/done/sprint-26.md:419` | — |
| Kitesurf · `kitesurf.md:16` | Motor de navegador experimental para Cloudflare Workers | DESCARTADO | El vault descartó el reemplazo de Chrome; el producto usa Chromium con Playwright. `kitesurf.md:30`, `src/verify/web.ts:380` | — |
| Spec Kit · `spec-kit.md:13` | Toolkit para convertir especificaciones en trabajo ejecutable | DESCARTADO | La evaluación lo declaró redundante frente a los artefactos existentes. `docs/done/ideas-2026-07.md:1690` | — |
| Unlimited OCR · `unlimited-ocr.md:13` | Extrae texto de documentos en una pasada | DESCARTADO | Sprint 19 evaluó GPU y API de Baidu y eligió Tesseract local. `docs/done/sprint-19.md:13`, `docs/done/sprint-19.md:19` | — |

**Mayor valor entre las fuentes no adoptadas**

1. **AI Website Cloner Template**. Probar su diff visual con la misma referencia web autorizada. `ai-website-cloner-template.md:14`, `NEXT.md:30`.
2. **awesome-design-md**. Adjuntar un `DESIGN.md` de referencia a una tarea concreta. `docs/done/ideas-2026-07.md:1152`.
3. **MengTo Skills**. Convertir una grabación de interacciones en instrucciones verificables. `mengto-skills.md:18`, `NEXT.md:27`.
4. **Scrolltide AI Studio**. Usar una escena como referencia y revisar capturas en puntos fijos del scroll. `scrolltide-ai-studio.md:17`.
5. **Vercel Agent Skills**. Probar `react-best-practices` en una tarea React con un problema medible. `vercel-agent-skills.md:19`, `docs/done/bloque-SKILLS.md:28`.
