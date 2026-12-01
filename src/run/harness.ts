/**
 * src/run/harness.ts
 *
 * Ejecuta una tarea individual. Recibe contexto ya preparado por cli.ts y
 * devuelve un TaskResult sin lanzar - cualquier excepcion queda en status: 'failed'.
 *
 * Flujo: enrichment chain (S31) → LLM call → parse → enforceContract →
 *        checks (deterministic) → QA → revert (si fail) → insertRun → TaskResult
 *
 * El enrichment chain reemplazó el pipeline inline previo. Cada paso es
 * un MiddlewareFn independiente en src/run/middlewares/.
 *
 * Si checks fallan: revert + return retry SIN llamar al LLM de QA (ahorra tokens).
 *
 * cli.ts es responsable de: cargar la tarea, verificar dependencias, marcar
 * 'running', abrir el logger, llamar runTask y mapear TaskResult a updateTaskStatus.
 */

import { createHash, randomUUID } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { parseJson, z } from '../boundary/index.ts'
import { loadOrcheConfig, RoleUnassignedError } from '../config/load.ts'
import type { OrcheConfig } from '../config/schema.ts'
import { readUserProfile } from '../config/user-profile.ts'
import { estimateTokens } from '../context/compress.ts'
import { getProject } from '../db/projects.ts'
import { clearRunSteps, insertRunStep } from '../db/run-steps.ts'
import { insertRun, listRunsByTaskId } from '../db/runs.ts'
import type { ContextWarning } from '../hooks/context-monitor.ts'
import { checkContextHealth, type RunState, shouldCheck } from '../hooks/context-monitor.ts'
import { getProvider } from '../providers/index.ts'
import { supportsToolCalling } from '../providers/tool-call.ts'
import { autoRoute } from '../router/auto-route.ts'
import { classifyTask } from '../router/classify.ts'
import {
  contextWindowFor,
  ensureCatalogLoaded,
  knownMaxOutputTokensFor,
} from '../router/model-catalog.ts'
import { knownCost } from '../router/pricing.ts'
import { clientFromAssignment, roleClient } from '../router/role-runner.ts'
import { loadInstalledSkill, resolveGates } from '../skills/catalog.ts'
import { loadSpec } from '../spec/store.ts'
import type { Task } from '../tasks/schema.ts'
import { createApprovalRun, finishApprovalRun } from './approvals.ts'
import {
  type CheckResult,
  defaultChecksFor,
  formatCheckFailure,
  roadmapChecksFor,
  runChecks,
} from './checks.ts'
import {
  enforceContract,
  type LLMFileResponse,
  normalizeRelPath,
  snapshotHashes,
} from './contract.ts'
import { isBuildArtifact, isProtectedPath, resolveEffectiveOutputs } from './effective-outputs.ts'
import { agenticEngine } from './executors/agentic.ts'
import { actionApprovalPolicy } from './executors/cli-registry.ts'
import { ExecutorParseError, singleShotEngine } from './executors/single-shot.ts'
import {
  cliForTaskEngine,
  requireTaskEngineForAgent,
  taskEngineById,
} from './executors/task-engines.ts'
import type { ExecutorEngine, ExecutorOutcome } from './executors/types.ts'
import {
  isHostToolingArtifact,
  listCommittedWorktreePaths,
  listWorktreeChanges,
  readGitBaseline,
  worktreeForkPoint,
  worktreeSetupArtifacts,
} from './executors/worktree-diff.ts'
import { providerFailureKind } from './failure-kind.ts'
import { withGitLock } from './git-lock.ts'
import type { RunLogger } from './logger.ts'
import { createChain, createRunContext, type RunContext } from './middleware.ts'
import { contextInject, instinctApply, roadmapContext, skillRoute } from './middlewares/index.ts'
import { resolveProjectPath } from './path-policy.ts'
import { buildPrompt, previousFailureForTask } from './prompt.ts'
import { computeFileDiffs, MAX_RETRIES, restoreContents, runQA, snapshotContents } from './qa.ts'
import type { Worktree } from './sandbox.ts'
import { createWorktree, MergeConflictError, mergeWorktreeBack, openWorktree } from './sandbox.ts'
import { resolveSandboxMode, type SandboxMode } from './sandbox-policy.ts'
import { costBreakdownToJson } from './transcript-parser.ts'

// -- public types --------------------------------------------------------------

/** `runs.snapshot_before/after`: ruta → hash (o `absent`). */
const SnapshotSchema = z.record(z.string(), z.string().nullable())

export interface HarnessOpts {
  readProfile?: typeof readUserProfile
  /** Ruta absoluta al proyecto objetivo */
  projectRoot: string
  /** Contenido de AGENTS.md + context.json renderizado como texto (de loadContext) */
  contextText: string
  /** Tarea ya validada, con dependencias verificadas */
  task: Task
  /** Proyecto guardado en SQLite, requerido para sugerir contexto desde el grafo */
  projectId?: string
  /** Logger ya abierto para esta tarea */
  logger: RunLogger
  /** Si true, construye el prompt pero no llama al LLM ni escribe archivos */
  dryRun?: boolean
  /** Sobrescribe el modelo inferido por el router (highest priority) */
  modelOverride?: string
  /** Config loaded from orchestos.config.yaml — used by autoRoute */
  orcheConfig?: OrcheConfig
  /** True if an orchestos.config.yaml file was actually found (vs defaults) */
  orcheConfigFound?: boolean
  /** Sandbox mode resolved by sandbox-policy */
  sandboxMode?: SandboxMode
  /** Base branch to use when creating worktree */
  sandboxBranch?: string | null
  /** If true, keep worktree on failure for debugging */
  keepWorktree?: boolean
  /**
   * Monotonically increasing call count across the caller's session — used by
   * the context-monitor debounce (S23.0.2).  0 or undefined → always check.
   * Pass a call index so health is checked every
   * 5th invocation instead of every single one.
   */
  monitorCallCount?: number
}

export interface TaskResult {
  status: 'done' | 'retry' | 'failed' | 'blocked' | 'pending'
  /** ID del run insertado en SQLite (vacio si dryRun o fallo antes de insertar) */
  runId: string
  qaVerdict?: 'pass' | 'fail' | 'skipped'
  qaReason?: string
  /** Razon del fallo o retry - para pasarla a updateTaskStatus como retry_reason */
  retryReason?: string
  resume?: Task['resume']
  filesWritten: string[]
  filesBlocked: string[]
  cost: { inputTokens: number; outputTokens: number; usd: number }
  elapsedMs: number
  /** S27.4 — context-monitor warnings fired during this run */
  contextWarnings: ContextWarning[]
}

// -- main ----------------------------------------------------------------------

export async function runTask(opts: HarnessOpts): Promise<TaskResult> {
  const {
    projectRoot,
    task: t,
    projectId: _projectId,
    logger: log,
    dryRun,
    modelOverride,
    orcheConfig,
    sandboxMode,
    sandboxBranch,
    keepWorktree,
    monitorCallCount,
  } = opts
  const approvalRunId = randomUUID()
  let approvalRunStarted = false
  const t0 = performance.now()
  const runProjectId = _projectId ?? getProject(projectRoot)?.id ?? null

  let worktree: Worktree | null = null
  let retained = false
  let effectiveRoot = projectRoot
  let failureCtx: RunContext | null = null
  let runInserted = false
  let outcome: ExecutorOutcome | null = null

  const preserveAttempt = (reason: string, exhausted: boolean) => {
    if (!worktree) return { retryReason: reason }
    retained = true
    try {
      const fork = worktreeForkPoint(worktree.path)
      if (fork && listWorktreeChanges(worktree.path, fork).length === 0) {
        retained = false
        t.resume = undefined
        return { retryReason: reason }
      }
    } catch (error) {
      log.info(`sandbox: cannot inspect attempt; preserving worktree: ${error}`)
    }
    const resume = {
      worktree: worktree.path,
      branch: worktree.branch,
      base: worktree.baseBranch,
      session_id: outcome?.cliSessionId ?? t.resume?.session_id,
    }
    return {
      resume,
      retryReason: exhausted
        ? `${reason}\nTrabajo conservado en la rama ${worktree.branch}.`
        : reason,
    }
  }

  try {
    // -- spec gate ---------------------------------------------------------------
    // Antes vivía fuera de este try: un throw acá (o en resolveSandboxMode/
    // createWorktree más abajo) tumbaba el proceso de `task run --id` entero sin
    // pasar por el catch-all de abajo — la tarea quedaba en `status: running` para
    // siempre, sin fila en `runs`, sin diagnóstico (solo "START" en el log). Bug
    // real encontrado dogfooding el flujo chat→tarea con un working tree sucio
    // (resolveSandboxMode lanza "Uncommitted changes..." en ese caso).
    if (orcheConfig?.requireSpec) {
      const spec = loadSpec(projectRoot, t.id)
      if (spec?.frontmatter.status !== 'approved') {
        throw new Error(
          `Task '${t.id}' requires an approved spec. Run: orchestos spec approve ${t.id}`,
        )
      }
    }

    // Mes 22/E.6 — resolveSandboxMode() (git status --porcelain) y createWorktree()
    // (git branch + worktree add) tienen que correr bajo el MISMO lock que
    // mergeWorktreeBack() y los auto-commits de tasks.yaml (E.5) — sin esto,
    // un auto-commit a medio camino (git add hecho, git commit todavía no) deja
    // una ventana donde `git status --porcelain` ve el árbol sucio de forma
    // transitoria y esta corrida aborta con "Uncommitted changes" aunque el
    // auto-commit ya iba a completar un instante después. Reproducido en vivo
    // (retry_reason: "M tasks.yaml" sin ningún archivo ajeno sucio). Solo se
    // bloquea esta sección corta (chequeo + creación de worktree), no la
    // corrida completa — el LLM/QA/checks corren SIN el lock tomado.
    const { policy, worktree: createdWorktree } = withGitLock(projectRoot, () => {
      const p = dryRun
        ? { mode: 'cwd' as const, branch: null, warnings: [] as string[] }
        : sandboxMode
          ? { mode: sandboxMode, branch: sandboxBranch ?? null, warnings: [] as string[] }
          : resolveSandboxMode(projectRoot)
      const project = getProject(projectRoot)
      const resumed =
        !dryRun && p.mode === 'worktree' && t.resume
          ? openWorktree(
              projectRoot,
              t.resume.worktree,
              t.resume.branch,
              t.resume.base ?? p.branch ?? undefined,
            )
          : null
      if (t.resume && !resumed && !dryRun) t.resume = undefined
      const wt =
        resumed ??
        (p.mode === 'worktree' && p.branch && t.id
          ? createWorktree(t.id, p.branch, projectRoot, project?.setup_script)
          : null)
      return { policy: p, worktree: wt }
    })
    for (const w of policy.warnings) log.info(w)

    if (createdWorktree) {
      worktree = createdWorktree
      effectiveRoot = worktree.path
      retained = Boolean(t.resume)
      log.info(`sandbox: worktree created at ${worktree.path} (branch: ${worktree.branch})`)
    } else if (policy.mode === 'worktree') {
      log.info('sandbox: worktree mode selected but no branch/task id — falling back to cwd')
    }

    // -- enrichment chain (S31) ------------------------------------------------
    const ctx = createRunContext(opts)
    failureCtx = ctx
    ctx.effectiveRoot = effectiveRoot
    ctx.worktree = worktree

    // classify-route (inline — not yet a middleware)
    ctx.taskClass = t.task_class ?? classifyTask(t.description)
    const effectiveConfig = orcheConfig ?? loadOrcheConfig(projectRoot)
    const route = autoRoute(t, effectiveConfig)
    if (!route && !modelOverride) {
      const engineCli = cliForTaskEngine(t.engine)
      if (engineCli && effectiveConfig.roles.executor)
        throw new Error(
          `task ${t.id} runs on ${engineCli} but has no executor_model, and the Executor is ${effectiveConfig.roles.executor.agent}`,
        )
      throw new RoleUnassignedError('executor')
    }
    const reviewer = roleClient(effectiveConfig, 'reviewer', {
      cwd: effectiveRoot,
      projectRoot,
      timeoutMs: effectiveConfig.external?.timeoutMs,
    })
    ctx.model = modelOverride ?? route!.model
    ctx.providerName = route?.provider ?? t.executor
    const routeAgent = route?.agent ?? cliForTaskEngine(t.engine) ?? 'api'
    ctx.provider =
      routeAgent === 'api'
        ? getProvider(ctx.providerName)
        : {
            ...clientFromAssignment(
              'executor',
              { agent: routeAgent, model: ctx.model, effort: route?.effort },
              { cwd: effectiveRoot, projectRoot },
            ).provider,
            name: routeAgent,
          }
    ctx.cliEffort = ctx.task.cli_effort ?? route?.effort

    const chain = createChain<RunContext>()
    chain.use(skillRoute).use(roadmapContext).use(contextInject).use(instinctApply)

    await chain.run(ctx)

    // build prompt
    const previousFailure = ctx.task.resume
      ? ctx.task.retry_reason
      : previousFailureForTask(ctx.task)
    const { system, userContent } = buildPrompt(
      ctx.task,
      ctx.effectiveContext,
      projectRoot,
      ctx.skillInstructions,
      ctx.instinctBlock,
      previousFailure,
      ctx.roadmapInstructions,
    )
    ctx.prompt = {
      system,
      userContent: t.resume
        ? `${userContent}\nEl worktree ya contiene tu intento anterior.`
        : userContent,
    }

    // -- dry run ---------------------------------------------------------------
    if (dryRun) {
      const routeInfo = route ? ` [${route.agent}/${route.model} (${route.source})]` : ''
      console.log(
        `[harness] dry-run - provider: ${ctx.providerName}, model: ${ctx.model}${routeInfo}, reviewer: ${reviewer.agent}/${reviewer.model}, system: ${system.length} chars`,
      )
      return {
        status: 'done',
        resume: t.resume,
        runId: '',
        filesWritten: [],
        filesBlocked: [],
        cost: { inputTokens: 0, outputTokens: 0, usd: 0 },
        elapsedMs: Math.round(performance.now() - t0),
        contextWarnings: [],
      }
    }

    // -- snapshot before -------------------------------------------------------
    const before = snapshotHashes(ctx.effectiveRoot, ctx.task.output)
    const beforeContent = snapshotContents(ctx.effectiveRoot, ctx.task.output)

    // -- context budget pre-flight (BEFORE calling the LLM) --------------------
    // Decisión 2026-06-30: dejamos de perseguir `max_tokens` — el catálogo de
    // OpenRouter publica `top_provider.max_completion_tokens` como 0/ausente para
    // muchos modelos (ej. deepseek-v4-flash), así que esa ruta caía silenciosamente
    // al default hardcodeado de cada provider (8192) sin avisar — eso fue lo que
    // truncó crear-web-local-comercial a mitad de generación. El dato que sí publica
    // el catálogo de forma confiable es `contextLength` (ventana de contexto real).
    // Lo usamos como única fuente de verdad: max_tokens se DERIVA de
    // (contexto disponible − prompt estimado), nunca de un número adivinado o
    // catalogado por separado. Si ni siquiera entra el prompt con margen razonable
    // para generar algo, la tarea queda `pending` automáticamente — no se intenta
    // ni se gasta una llamada que sabemos de antemano que no va a entrar.
    await ensureCatalogLoaded()
    const promptTokens = estimateTokens(system) + estimateTokens(userContent)
    const contextWindow = contextWindowFor(ctx.model)
    const MIN_OUTPUT_BUDGET = 2048
    // estimateTokens es una aproximación (chars/4), no la tokenización real del
    // proveedor — sin margen, prompts cerca del límite exacto de contextWindow
    // devuelven 400 "maximum context length exceeded" (visto en vivo: estimado
    // 556, real ~46 tokens más, overflow contra ventana de 1048576).
    // Mes 22/E.4 (2026-07-16): 1024 no alcanza cuando el engine agéntico usa
    // tool-calling — los schemas de las tools NO están contados en `promptTokens`
    // (estimateTokens solo ve system+userContent, nunca la lista de tools que
    // runToolLoop adjunta al request real). Reproducido en vivo: prompt
    // estimado ~2001, real 2733 texto + 611 de tool schemas = 3344 → overflow
    // de 400 en un modelo de ventana 1M. Esto NO es el clamp-al-catálogo
    // prohibido por [[feedback-context-no-max-tokens]] (E.1) — sigue siendo
    // 100% derivado de `contextWindow − prompt`, solo con un margen realista
    // para la fuente de error conocida (tool schemas + drift de estimación).
    const SAFETY_MARGIN = 8192
    const availableForOutput = contextWindow - promptTokens - SAFETY_MARGIN
    if (availableForOutput < MIN_OUTPUT_BUDGET) {
      const reason = `context insuficiente: prompt ~${promptTokens} tokens deja sólo ~${Math.max(availableForOutput, 0)} tokens de margen en una ventana de ${contextWindow} (modelo ${ctx.model}) — se necesitan al menos ${MIN_OUTPUT_BUDGET}`
      log.info(`context budget: ${reason} — dejando pending sin llamar al LLM`)
      return {
        status: 'pending',
        ...preserveAttempt(reason, false),
        runId: '',
        filesWritten: [],
        filesBlocked: [],
        cost: { inputTokens: 0, outputTokens: 0, usd: 0 },
        elapsedMs: Math.round(performance.now() - t0),
        contextWarnings: ctx.contextWarnings,
      }
    }
    // Base = `contextWindow − prompt` (decisión de User 2026-06-30, "no reabrir":
    // max_tokens NUNCA sale de un tope de catálogo poco confiable; ver
    // feedback-context-no-max-tokens). El único uso legítimo del tope de catálogo
    // es un clamp de SEGURIDAD hacia abajo cuando el proveedor SÍ publica un límite
    // real menor que la ventana (gpt-4o-mini: ventana 128K pero salida real 16384 →
    // sin clamp pedía ~122K y devolvía 400). `knownMaxOutputTokensFor` devuelve 0
    // cuando el catálogo NO lo publica (ej. deepseek-v4-flash) — en ese caso NO se
    // clampa: presupuesto completo de la ventana. Mes 22/E.1: el bug era que la
    // versión anterior usaba `maxOutputTokensFor` (que colapsa 0→8192), topando
    // TODA salida a 8192 y truncando páginas premium a mitad de generación —
    // regresión de la decisión de arriba reintroducida por G.5.
    const providerRealCap = knownMaxOutputTokensFor(ctx.model)
    const maxTokens =
      providerRealCap > 0 ? Math.min(availableForOutput, providerRealCap) : availableForOutput

    // MR.1.b: an explicit task engine wins. Otherwise the executor role selects
    // the CLI engine; API assignments use apiMode. The top-level agent field no
    // longer selects task engines. Historical reason: BB.1 fixed the mismatch
    // where agent:claude affected chat-created tasks but not manual runs.
    // Model selection stays independent from engine selection, per User's rule.
    const routeEngine =
      requireTaskEngineForAgent(route?.agent)?.engineId ?? effectiveConfig.apiMode ?? 'single-shot'
    const requestedEngine = ctx.task.engine ?? routeEngine
    let engine: ExecutorEngine = singleShotEngine
    if (requestedEngine === 'agentic') engine = agenticEngine
    else engine = taskEngineById(requestedEngine)?.engine ?? singleShotEngine
    if (requestedEngine === 'agentic' && !supportsToolCalling(ctx.providerName, ctx.model)) {
      log.info(
        `agentic engine requested but ${ctx.providerName}/${ctx.model} does not support tool-calling — falling back to single-shot`,
      )
      engine = singleShotEngine
    }
    const maxIterations = effectiveConfig.agentic?.maxIterations ?? 15
    const externalTimeoutMs = orcheConfig?.external?.timeoutMs

    // -- executor engine run (G.2/G.3) ------------------------------------------
    // single-shot extraído a executors/single-shot.ts — mismo comportamiento,
    // mismo mensaje de error, mismo cálculo de costo. El harness distingue "la
    // llamada al proveedor falló" (costo 0, sin respuesta) de "el proveedor
    // respondió pero el parseo falló" (ya gastó tokens reales) porque F3 exige
    // una fila de evidencia distinta para cada caso — ver comentario en
    // single-shot.ts. El engine agéntico (executors/agentic.ts) nunca lanza
    // ExecutorParseError (no hay paso de parseo — write_file ya entrega
    // FileChange[] directo), así que ese path solo aplica a single-shot.
    let llmResponse: {
      inputTokens: number
      outputTokens: number
      cacheReadTokens: number
      cacheWriteTokens: number
    }
    let cost: number
    let parsed: LLMFileResponse
    let elapsed: number
    // G.4 — persistir cost_breakdown_json en cada fila para que el detalle del run
    // exponga engine + iteraciones. Se setea solo en el success path del try; los
    // dos throws de abajo (parse/LLM call catch) no producen outcome, no hay
    // costByIteration que persistir. Los 4 paths de fallo de abajo (contract,
    // missing, check, QA) sí tienen `outcome` y por eso ya pasan breakdownJson.
    try {
      // G.3.3 — limpia pasos de una corrida previa del mismo task_id antes de
      // arrancar (evita que el dashboard muestre steps viejos si se relanza),
      // y persiste cada evento en vivo vía onStep. Solo external/opencode lo
      // usan (ver comentario de tipos.ts) — single-shot/agentic lo ignoran.
      clearRunSteps(ctx.task.id, runProjectId)
      const policy = actionApprovalPolicy(requestedEngine, t.approvalMode)
      ctx.task = { ...ctx.task, approvalMode: policy.approvalMode }
      const approvals =
        policy.approvalMode !== 'full'
          ? createApprovalRun(approvalRunId, t.id, runProjectId, policy.approvalMode)
          : undefined
      approvalRunStarted = !!approvals
      const runOutcome: ExecutorOutcome = await engine.run(ctx, {
        approvals,
        maxTokens,
        maxIterations,
        timeoutMs: externalTimeoutMs,
        onStep: (event) => {
          try {
            insertRunStep(ctx.task.id, event, runProjectId)
          } catch (error) {
            console.error('Failed to persist run step', {
              task_id: ctx.task.id,
              type: event.type,
              error,
            })
          }
        },
      })
      outcome = runOutcome
      llmResponse = {
        inputTokens: runOutcome.inputTokens,
        outputTokens: runOutcome.outputTokens,
        cacheReadTokens: runOutcome.cacheReadTokens ?? 0,
        cacheWriteTokens: runOutcome.cacheWriteTokens ?? 0,
      }
      cost = runOutcome.usd
      parsed = { files: runOutcome.files }
      elapsed = Math.round(performance.now() - t0)
    } catch (e: any) {
      if (e instanceof ExecutorParseError) {
        elapsed = Math.round(performance.now() - t0)
        log.error(`parse error: ${e.message}`)
        const runId = insertRun({
          failure_kind: 'parse',
          ...(approvalRunStarted ? { id: approvalRunId } : {}),
          project_id: runProjectId,
          cli_session_id: outcome?.cliSessionId ?? null,
          executor_reply: outcome?.finalText ?? null,
          prompt: ctx.task.description,
          task_class: ctx.taskClass,
          model: ctx.model,
          provider: ctx.provider.name,
          skill_id: ctx.task.skill ?? null,
          phase_skills_json: ctx.phaseSkills.length ? JSON.stringify(ctx.phaseSkills) : null,
          instinct_ids_json: JSON.stringify(ctx.instinctIds ?? []),
          task_id: ctx.task.id,
          allowed_outputs: JSON.stringify(ctx.task.output),
          files_attempted: null,
          files_authorized: null,
          files_blocked: null,
          snapshot_before: JSON.stringify(before),
          snapshot_after: null,
          qa_verdict: null,
          qa_reason: null,
          context_source: ctx.contextSource,
          context_tokens: ctx.contextTokens,
          context_warnings_json: ctx.contextWarnings.length
            ? JSON.stringify(ctx.contextWarnings)
            : null,
          status: 'failed',
          input_tokens: e.inputTokens,
          cache_read_tokens: 0,
          cache_write_tokens: 0,
          output_tokens: e.outputTokens,
          usd_cost: e.usd,
          elapsed_ms: elapsed,
          result: e.message,
        })
        runInserted = true
        return {
          status: 'failed',
          runId,
          ...preserveAttempt(`parse error: ${e.message}`, true),
          filesWritten: [],
          filesBlocked: [],
          cost: { inputTokens: e.inputTokens, outputTokens: e.outputTokens, usd: e.usd },
          elapsedMs: elapsed,
          contextWarnings: ctx.contextWarnings,
        }
      }
      // ExecutorLLMCallError (o cualquier otro throw inesperado del engine) — la
      // llamada al proveedor nunca respondió, costo y tokens en cero.
      const elapsedLLM = Math.round(performance.now() - t0)
      log.error(`LLM call failed: ${e.message}`)
      const runId = insertRun({
        failure_kind: providerFailureKind(e),
        ...(approvalRunStarted ? { id: approvalRunId } : {}),
        project_id: runProjectId,
        cli_session_id: outcome?.cliSessionId ?? null,
        executor_reply: outcome?.finalText ?? null,
        prompt: ctx.task.description,
        task_class: ctx.taskClass,
        model: ctx.model,
        provider: ctx.provider.name,
        skill_id: ctx.task.skill ?? null,
        phase_skills_json: ctx.phaseSkills.length ? JSON.stringify(ctx.phaseSkills) : null,
        instinct_ids_json: JSON.stringify(ctx.instinctIds ?? []),
        task_id: ctx.task.id,
        allowed_outputs: JSON.stringify(ctx.task.output),
        files_attempted: null,
        files_authorized: null,
        files_blocked: null,
        snapshot_before: JSON.stringify(before),
        snapshot_after: null,
        qa_verdict: null,
        qa_reason: null,
        context_source: ctx.contextSource,
        context_tokens: ctx.contextTokens,
        context_warnings_json: ctx.contextWarnings.length
          ? JSON.stringify(ctx.contextWarnings)
          : null,
        status: 'failed',
        input_tokens: 0,
        output_tokens: 0,
        usd_cost: 0,
        elapsed_ms: elapsedLLM,
        result: e.message,
      })
      runInserted = true
      return {
        status: 'failed',
        runId,
        ...preserveAttempt(e.message, true),
        filesWritten: [],
        filesBlocked: [],
        cost: { inputTokens: 0, outputTokens: 0, usd: 0 },
        elapsedMs: elapsedLLM,
        contextWarnings: ctx.contextWarnings,
      }
    }
    const breakdownJson = outcome ? costBreakdownToJson(outcome.costByIteration) : null
    const saveRejected = (paths: string[]) => {
      const relative = `.orchestos/attempts/${approvalRunId}`
      for (const path of paths) {
        const source = resolveProjectPath(ctx.effectiveRoot, path, 'read')
        if (!existsSync(source)) continue
        const target = resolveProjectPath(projectRoot, `${relative}/${path}`, 'write')
        mkdirSync(dirname(target), { recursive: true })
        copyFileSync(source, target)
      }
      return `; rechazado guardado en ${relative}`
    }

    const declaredOutputs = ctx.task.output
    const forkPoint = worktree ? worktreeForkPoint(worktree.path) : null
    const setupArtifacts = new Set(worktree ? worktreeSetupArtifacts(worktree.path) : [])
    const deletedPaths =
      worktree && forkPoint
        ? listWorktreeChanges(worktree.path, forkPoint)
            .filter(
              ({ path, deleted }) =>
                deleted &&
                (!setupArtifacts.has(path) || declaredOutputs.includes(path)) &&
                !isHostToolingArtifact(path, declaredOutputs) &&
                !isBuildArtifact(path, declaredOutputs),
            )
            .map(({ path }) => path)
        : []
    const effective = resolveEffectiveOutputs(declaredOutputs, [
      ...parsed.files.map((file) => file.path),
      ...deletedPaths,
    ])
    parsed.files = parsed.files.filter((file) => !isBuildArtifact(file.path, declaredOutputs))
    ctx.task = { ...ctx.task, output: effective.outputs }

    // -- contract enforcement --------------------------------------------------
    let worktreeBlocked: string[] = []
    let qaChangedPaths: string[] | undefined
    let worktreeViolation = false
    let contractResult: ReturnType<typeof enforceContract>
    try {
      if (effective.protectedHits.length) {
        worktreeBlocked = effective.protectedHits
        worktreeViolation = true
        throw new Error(
          `CONTRACT VIOLATION — protected paths: ${effective.protectedHits.join(', ')}`,
        )
      }
      for (const path of effective.outputs) {
        if (Object.hasOwn(beforeContent, path)) continue
        resolveProjectPath(ctx.effectiveRoot, path, 'write')
        if (worktree && !forkPoint) throw new Error('fork-point: missing')
        const previous = readGitBaseline(ctx.effectiveRoot, path, forkPoint ?? 'HEAD')
        const existed = previous.content !== null
        beforeContent[path] = {
          existed,
          content: previous.content ?? '',
          // Without git there is no original for extra paths: mark absent, leave untouched on rollback.
          ...(previous.git ? {} : { restore: false }),
        }
        before[path] = previous.content
          ? createHash('sha1').update(previous.content).digest('hex')
          : 'absent'
      }
      contractResult = enforceContract(ctx.effectiveRoot, parsed, ctx.task.output)
      if (worktree) {
        const forkPoint = worktreeForkPoint(worktree.path)
        worktreeViolation = true
        if (!forkPoint) {
          worktreeBlocked = ['fork-point: missing']
          throw new Error('fork-point: missing')
        }
        const allowed = ctx.task.output.map(normalizeRelPath)
        const committed = new Set(listCommittedWorktreePaths(worktree.path, forkPoint))
        const changes = new Map(
          listWorktreeChanges(worktree.path, forkPoint).map((change) => [change.path, change]),
        )
        // A working-file revert must not hide an undeclared committed path.
        for (const path of committed) {
          if (!changes.has(path)) changes.set(path, { path, deleted: false })
        }
        const violations = [...changes.values()].filter(({ path }) => isProtectedPath(path))
        worktreeBlocked = violations.map(({ path }) => normalizeRelPath(path))
        if (violations.length) {
          throw new Error(`CONTRACT VIOLATION — protected paths: ${worktreeBlocked.join(', ')}`)
        }
        worktreeViolation = false
        // USO.55: QA recibe el conjunto real de rutas (git), ya validado contra los outputs.
        qaChangedPaths = [...changes.keys()]
          .map(normalizeRelPath)
          .filter((path) => allowed.includes(path))
          .sort()
      }
    } catch (e: any) {
      const attempted = parsed.files.map((f) => f.path)
      const blocked = [
        ...new Set([...attempted.filter((p) => !ctx.task.output.includes(p)), ...worktreeBlocked]),
      ]
      log.contractViolation(blocked)
      const runId = insertRun({
        failure_kind: 'contract',
        ...(approvalRunStarted ? { id: approvalRunId } : {}),
        project_id: runProjectId,
        cli_session_id: outcome?.cliSessionId ?? null,
        executor_reply: outcome?.finalText ?? null,
        prompt: ctx.task.description,
        task_class: ctx.taskClass,
        model: ctx.model,
        provider: ctx.provider.name,
        skill_id: ctx.task.skill ?? null,
        phase_skills_json: ctx.phaseSkills.length ? JSON.stringify(ctx.phaseSkills) : null,
        instinct_ids_json: JSON.stringify(ctx.instinctIds ?? []),
        task_id: ctx.task.id,
        allowed_outputs: JSON.stringify(declaredOutputs),
        files_attempted: JSON.stringify(attempted),
        files_authorized: JSON.stringify(attempted.filter((p) => ctx.task.output.includes(p))),
        files_blocked: JSON.stringify(blocked),
        snapshot_before: JSON.stringify(before),
        snapshot_after: null,
        qa_verdict: null,
        qa_reason: null,
        context_source: ctx.contextSource,
        context_tokens: ctx.contextTokens,
        context_warnings_json: ctx.contextWarnings.length
          ? JSON.stringify(ctx.contextWarnings)
          : null,
        cost_breakdown_json: breakdownJson,
        status: 'blocked',
        input_tokens: llmResponse.inputTokens,
        cache_read_tokens: llmResponse.cacheReadTokens,
        cache_write_tokens: llmResponse.cacheWriteTokens,
        output_tokens: llmResponse.outputTokens,
        usd_cost: cost,
        elapsed_ms: elapsed,
        result: e.message,
      })
      runInserted = true
      return {
        status: 'failed',
        runId,
        ...preserveAttempt(
          `contract violation: ${worktreeViolation ? e.message : blocked.join(', ')}`,
          true,
        ),
        filesWritten: [],
        filesBlocked: blocked,
        cost: {
          inputTokens: llmResponse.inputTokens,
          outputTokens: llmResponse.outputTokens,
          usd: cost,
        },
        elapsedMs: elapsed,
        contextWarnings: ctx.contextWarnings,
      }
    }

    const after = snapshotHashes(ctx.effectiveRoot, ctx.task.output)

    // -- no effective writes (BEFORE QA — no tokens spent) ---------------------
    const preservedOutputs = new Set<string>()
    for (const run of listRunsByTaskId(ctx.task.id, runProjectId)) {
      if (run.failure_kind !== 'output_missing') continue
      // Un snapshot inválido no prueba que un intento anterior escribiera el output.
      const previousBefore = parseJson(SnapshotSchema, run.snapshot_before ?? '')
      const previousAfter = parseJson(SnapshotSchema, run.snapshot_after ?? '')
      if (!previousBefore.ok || !previousAfter.ok) continue
      for (const [path, hash] of Object.entries(previousAfter.data)) {
        if (typeof hash === 'string' && hash !== 'absent' && hash !== previousBefore.data[path]) {
          preservedOutputs.add(normalizeRelPath(path))
        }
      }
    }
    const hasPreservedOutputs = [...preservedOutputs].some((path) =>
      existsSync(join(ctx.effectiveRoot, path)),
    )
    if (contractResult.written.length === 0 && deletedPaths.length === 0 && !hasPreservedOutputs) {
      // USO.52 — lo escrito se conserva (como Orca, que no revierte): el reintento solo completa lo que falta.
      const keptPaths = contractResult.written.map((f) => f.path)
      const commitSha = null
      const commitBaseSha = null
      const reason = 'no changes'
      const elapsedMissing = Math.round(performance.now() - t0)
      const runId = insertRun({
        failure_kind: 'output_missing',
        commit_sha: commitSha,
        commit_base_sha: commitBaseSha,
        ...(approvalRunStarted ? { id: approvalRunId } : {}),
        project_id: runProjectId,
        cli_session_id: outcome?.cliSessionId ?? null,
        executor_reply: outcome?.finalText ?? null,
        prompt: ctx.task.description,
        task_class: ctx.taskClass,
        model: ctx.model,
        provider: ctx.provider.name,
        skill_id: ctx.task.skill ?? null,
        phase_skills_json: ctx.phaseSkills.length ? JSON.stringify(ctx.phaseSkills) : null,
        instinct_ids_json: JSON.stringify(ctx.instinctIds ?? []),
        task_id: ctx.task.id,
        allowed_outputs: JSON.stringify(declaredOutputs),
        files_attempted: JSON.stringify(contractResult.filesAttempted),
        files_authorized: JSON.stringify(contractResult.filesAuthorized),
        files_blocked: JSON.stringify(contractResult.filesBlocked),
        snapshot_before: JSON.stringify(before),
        snapshot_after: JSON.stringify(after),
        qa_verdict: 'fail',
        qa_reason: reason,
        context_source: ctx.contextSource,
        context_tokens: ctx.contextTokens,
        context_warnings_json: ctx.contextWarnings.length
          ? JSON.stringify(ctx.contextWarnings)
          : null,
        cost_breakdown_json: breakdownJson,
        status: 'failed',
        input_tokens: llmResponse.inputTokens,
        cache_read_tokens: llmResponse.cacheReadTokens,
        cache_write_tokens: llmResponse.cacheWriteTokens,
        output_tokens: llmResponse.outputTokens,
        usd_cost: cost,
        elapsed_ms: elapsedMissing,
        result: `${reason} — kept ${contractResult.written.length} file(s)`,
      })
      runInserted = true
      log.qaFail(reason, ctx.task.retry_count + 1, MAX_RETRIES)
      const missingExhausted = ctx.task.retry_count + 1 >= MAX_RETRIES
      return {
        status: missingExhausted ? 'failed' : 'retry',
        runId,
        qaVerdict: 'fail',
        qaReason: reason,
        ...preserveAttempt(reason, missingExhausted),
        filesWritten: keptPaths,
        filesBlocked: [],
        cost: {
          inputTokens: llmResponse.inputTokens,
          outputTokens: llmResponse.outputTokens,
          usd: cost,
        },
        elapsedMs: elapsedMissing,
        contextWarnings: ctx.contextWarnings,
      }
    }

    // -- context-monitor (S27) — post-write, pre-QA --------------------------
    if (shouldCheck(monitorCallCount ?? 0)) {
      // Carga el catálogo real de OpenRouter (cacheado en disco, TTL 24h) para
      // que la ventana de contexto sea la que el proveedor publica, no una
      // adivinanza por nombre. Cae a la tabla de familias si está offline.
      await ensureCatalogLoaded()
      const monitorState: RunState = {
        promptTokens: llmResponse.inputTokens,
        modelContextWindow: contextWindowFor(ctx.model),
        cumulativeCostUsd: cost,
        recentToolCalls: [], // harness is single-shot; no tool loop
        filesModified: contractResult.written.length,
      }
      for (const w of checkContextHealth(monitorState)) {
        ctx.contextWarnings.push(w)
        log.info(`[context-monitor] ${w.severity.toUpperCase()} ${w.code}: ${w.message}`)
      }
    }

    if (worktree) {
      const conflictRoot = worktree.path
      const conflicts = listWorktreeChanges(conflictRoot, forkPoint ?? 'HEAD')
        .filter(
          ({ path, deleted }) =>
            !deleted &&
            /^<<<<<<< |^>>>>>>> /m.test(
              readFileSync(resolveProjectPath(conflictRoot, path, 'read'), 'utf8'),
            ),
        )
        .map(({ path }) => path)
      if (conflicts.length)
        throw new MergeConflictError(
          conflicts,
          worktree.baseBranch,
          `Quedan marcadores de conflicto en: ${conflicts.join(', ')}`,
        )
    }

    // -- deterministic checks (BEFORE QA — no tokens spent if check fails) -----
    // D3 finding: a task with no explicit `checks:` only got the LLM QA judge,
    // which approved code that didn't even compile. defaultChecksFor() fills in
    // tsc/bun test for code-output tasks that don't declare their own checks —
    // explicit `checks:` always takes precedence over the defaults.
    const declaredChecks = ctx.task.checks && ctx.task.checks.length > 0 ? ctx.task.checks : []
    const baseChecks =
      declaredChecks.length > 0
        ? declaredChecks
        : defaultChecksFor(ctx.task.output, ctx.effectiveRoot)
    const declaredCommands = new Set(baseChecks.map((check) => check.cmd))
    const effectiveChecks = [
      ...baseChecks,
      ...roadmapChecksFor(ctx.task.output, ctx.effectiveRoot).filter(
        (check) => !declaredCommands.has(check.cmd),
      ),
    ]
    let checksResults: CheckResult[] = []
    if (effectiveChecks.length > 0) {
      checksResults = await runChecks(effectiveChecks, ctx.effectiveRoot, log)
      const firstFail = checksResults.find(
        (r) =>
          r.exitCode !== (effectiveChecks.find((c) => c.cmd === r.cmd)?.expect_exit ?? 0) ||
          r.timedOut,
      )
      if (firstFail) {
        const saved = worktree ? '' : saveRejected(contractResult.written.map(({ path }) => path))
        if (!worktree) restoreContents(ctx.effectiveRoot, beforeContent)
        const expectedExit =
          effectiveChecks.find((check) => check.cmd === firstFail.cmd)?.expect_exit ?? 0
        const reason = saved
          ? `${saved.slice(2)}\n${formatCheckFailure(firstFail, expectedExit)}`
          : formatCheckFailure(firstFail, expectedExit)
        const elapsedCheck = Math.round(performance.now() - t0)
        const runId = insertRun({
          failure_kind: 'check',
          id: approvalRunId,
          project_id: runProjectId,
          cli_session_id: outcome?.cliSessionId ?? null,
          executor_reply: outcome?.finalText ?? null,
          prompt: ctx.task.description,
          task_class: ctx.taskClass,
          model: ctx.model,
          provider: ctx.provider.name,
          skill_id: ctx.task.skill ?? null,
          phase_skills_json: ctx.phaseSkills.length ? JSON.stringify(ctx.phaseSkills) : null,
          instinct_ids_json: JSON.stringify(ctx.instinctIds ?? []),
          task_id: ctx.task.id,
          allowed_outputs: JSON.stringify(declaredOutputs),
          files_attempted: JSON.stringify(contractResult.filesAttempted),
          files_authorized: JSON.stringify(contractResult.filesAuthorized),
          files_blocked: JSON.stringify(contractResult.filesBlocked),
          snapshot_before: JSON.stringify(before),
          snapshot_after: JSON.stringify(after),
          qa_verdict: 'fail',
          qa_reason: reason,
          checks_json: JSON.stringify(checksResults),
          context_source: ctx.contextSource,
          context_tokens: ctx.contextTokens,
          context_warnings_json: ctx.contextWarnings.length
            ? JSON.stringify(ctx.contextWarnings)
            : null,
          cost_breakdown_json: breakdownJson,
          status: 'failed',
          input_tokens: llmResponse.inputTokens,
          cache_read_tokens: llmResponse.cacheReadTokens,
          cache_write_tokens: llmResponse.cacheWriteTokens,
          output_tokens: llmResponse.outputTokens,
          usd_cost: cost,
          elapsed_ms: elapsedCheck,
          result: `check fail — ${worktree ? 'preserved' : 'reverted'} ${contractResult.written.length} file(s)${saved}`,
        })
        runInserted = true
        log.qaFail(reason, ctx.task.retry_count + 1, MAX_RETRIES)
        // D3 follow-up: this unconditionally returned 'retry' regardless of how many
        // times the task had already failed — a persistently failing check (e.g. tsc
        // never passing) looped past MAX_RETRIES indefinitely (observed: "retry 14/3"),
        // only stopped by the circuit breaker's wall-clock/cost cap, not by exhaustion.
        // Same exhaustion check as the QA-fail path below: cap at MAX_RETRIES so the
        // graph runner can mark it failed_permanent and block the branch like normal.
        const checksExhausted = ctx.task.retry_count + 1 >= MAX_RETRIES
        return {
          status: checksExhausted ? 'failed' : 'retry',
          runId,
          qaVerdict: 'fail',
          qaReason: reason,
          ...preserveAttempt(reason, checksExhausted),
          filesWritten: [],
          filesBlocked: [],
          cost: {
            inputTokens: llmResponse.inputTokens,
            outputTokens: llmResponse.outputTokens,
            usd: cost,
          },
          elapsedMs: elapsedCheck,
          contextWarnings: ctx.contextWarnings,
        }
      }
    }

    // -- QA stage (LLM) --------------------------------------------------------
    // O.3 (Bloque O, 2026-08-05) — gates transversales (security-review, qa-structured)
    // resueltos ANTES de invocar el juez, nunca por el mismo LLM que hizo el trabajo.
    // Registrados en el run (`skill_gates_json`) para distinguir "ninguna aplicaba"
    // de "el selector falló en silencio" — hoy indistinguibles con el escalar `skill_id`.
    const gateEvaluations = resolveGates(ctx.task.description, 'review', projectRoot)
    const userDoesNotCode = (opts.readProfile ?? readUserProfile)().codes === false
    const securitySkill = userDoesNotCode
      ? loadInstalledSkill('security-audit', projectRoot)
      : undefined
    const gateRecords = gateEvaluations
      .filter((g) => !userDoesNotCode || g.skill.id !== 'security-audit')
      .map((g) => ({
        id: g.skill.id,
        candidate: g.candidate,
        applied: g.applied,
        reason: g.reason,
      }))
    if (userDoesNotCode)
      gateRecords.push({
        id: 'security-audit',
        candidate: !!securitySkill,
        applied: !!securitySkill,
        reason: securitySkill ? 'perfil: el usuario no programa' : 'no instalada',
      })
    const gatesJson = gateRecords.length ? JSON.stringify(gateRecords) : null
    const appliedGateSkills = gateEvaluations
      .filter((g) => g.applied && (!userDoesNotCode || g.skill.id !== 'security-audit'))
      .map((g) => g.skill)
    if (securitySkill) appliedGateSkills.push(securitySkill)

    const qaJudge = { provider: reviewer.provider, model: reviewer.model }
    // ERP.5.1 — el revisor LLM corre solo si hay algo concreto que revisar: criterios de aceptación
    // declarados o un gate de revisión aplicado. Si no, registrar que el juez no corrió.
    const runsReviewer =
      userDoesNotCode ||
      (ctx.task.acceptance_criteria?.length ?? 0) > 0 ||
      appliedGateSkills.filter((s) => s.id !== 'qa-structured').length > 0
    let qa: Omit<Awaited<ReturnType<typeof runQA>>, 'model' | 'verdict'> & {
      model: string | null
      verdict: 'pass' | 'fail' | 'skipped'
    }
    if (!runsReviewer) {
      qa = {
        verdict: 'skipped' as const,
        reason: checksResults.length
          ? `Sin revisión LLM (la tarea no declara criterios). Checks: ${checksResults.length} en verde: ${checksResults.map((check) => check.cmd).join(', ')}`
          : 'Sin revisión LLM y sin checks: nada verificó esta tarea',
        inputTokens: 0,
        outputTokens: 0,
        model: null,
      }
    } else {
      if (route?.agent === reviewer.agent && ctx.model === reviewer.model)
        log.info('qa judge equals executor model — correlated errors risk')
      try {
        qa = await runQA({
          description: [
            ctx.task.description,
            ...(ctx.roadmapMissingChecks?.length
              ? [`Roadmap checks missing (not pass): ${ctx.roadmapMissingChecks.join(', ')}`]
              : []),
          ].join('\n\n'),
          output: ctx.task.output,
          untouchedDeclared: effective.untouchedDeclared,
          deletedPaths,
          written: [
            ...contractResult.written,
            ...[...preservedOutputs]
              .filter((path) => !contractResult.written.some((file) => file.path === path))
              .flatMap((path) => {
                // USO.60 — misma política de rutas que el contrato: un symlink fuera del root no se lee.
                try {
                  const full = resolveProjectPath(ctx.effectiveRoot, path, 'read')
                  return existsSync(full) ? [{ path, content: readFileSync(full, 'utf-8') }] : []
                } catch {
                  return []
                }
              }),
          ],
          model: qaJudge.model,
          acceptance_criteria: ctx.task.acceptance_criteria,
          checksResults,
          provider: qaJudge.provider,
          gateSkills: appliedGateSkills,
          ...(qaChangedPaths ? { changedPaths: qaChangedPaths } : {}),
        })
      } catch (e: any) {
        const reason = `QA no pudo revisar: ${e instanceof Error ? e.message : String(e)}`
        const runId = insertRun({
          failure_kind: 'unexpected',
          id: approvalRunId,
          project_id: runProjectId,
          cli_session_id: outcome?.cliSessionId ?? null,
          executor_reply: outcome?.finalText ?? null,
          task_id: ctx.task.id,
          prompt: ctx.task.description,
          task_class: ctx.taskClass,
          model: ctx.model,
          provider: ctx.provider.name,
          skill_id: ctx.task.skill ?? null,
          allowed_outputs: JSON.stringify(declaredOutputs),
          files_attempted: JSON.stringify(contractResult.filesAttempted),
          files_authorized: JSON.stringify(contractResult.filesAuthorized),
          files_blocked: JSON.stringify(contractResult.filesBlocked),
          snapshot_before: JSON.stringify(before),
          snapshot_after: JSON.stringify(after),
          qa_verdict: null,
          qa_reason: reason,
          qa_model: qaJudge.model,
          checks_json: JSON.stringify(checksResults),
          file_diffs: JSON.stringify(
            computeFileDiffs(beforeContent, contractResult.written, after),
          ),
          cost_breakdown_json: breakdownJson,
          status: 'failed',
          input_tokens: llmResponse.inputTokens,
          output_tokens: llmResponse.outputTokens,
          usd_cost: cost,
          elapsed_ms: Math.round(performance.now() - t0),
          result: reason,
        })
        runInserted = true
        log.info(reason)
        return {
          status: 'pending',
          runId,
          ...preserveAttempt(reason, false),
          filesWritten: contractResult.written.map(({ path }) => path),
          filesBlocked: [],
          cost: { ...llmResponse, usd: cost },
          elapsedMs: Math.round(performance.now() - t0),
          contextWarnings: ctx.contextWarnings,
        }
      }
    }

    const qaModel = qa.model ?? qaJudge.model
    const qaKnownCost =
      qa.usd !== undefined ? qa.usd : knownCost(qaModel, qa.inputTokens, qa.outputTokens)
    const qaCost = qaKnownCost ?? 0
    const finalBreakdownJson = runsReviewer
      ? costBreakdownToJson([
          ...(outcome?.costByIteration ?? []),
          {
            label: 'reviewer',
            model: qaModel,
            inputTokens: qa.inputTokens,
            outputTokens: qa.outputTokens,
            costUsd: qaCost,
            ...(qaKnownCost === null ? { source: 'unknown' as const } : {}),
          },
        ])
      : breakdownJson
    const totalCost = cost + qaCost
    const totalElapsed = Math.round(performance.now() - t0)
    const totalTokens = {
      inputTokens: llmResponse.inputTokens + qa.inputTokens,
      outputTokens: llmResponse.outputTokens + qa.outputTokens,
    }

    if (qa.verdict === 'fail') {
      const saved = worktree ? '' : saveRejected(contractResult.written.map(({ path }) => path))
      if (!worktree) restoreContents(ctx.effectiveRoot, beforeContent)
      const retryCount = ctx.task.retry_count + 1
      const newStatus = retryCount >= MAX_RETRIES ? 'failed_permanent' : 'pending'
      const rejectedDiffs = computeFileDiffs(beforeContent, contractResult.written, after)

      const runId = insertRun({
        failure_kind: 'qa',
        id: approvalRunId,
        project_id: runProjectId,
        cli_session_id: outcome?.cliSessionId ?? null,
        executor_reply: outcome?.finalText ?? null,
        prompt: ctx.task.description,
        task_class: ctx.taskClass,
        model: ctx.model,
        provider: ctx.provider.name,
        skill_id: ctx.task.skill ?? null,
        phase_skills_json: ctx.phaseSkills.length ? JSON.stringify(ctx.phaseSkills) : null,
        instinct_ids_json: JSON.stringify(ctx.instinctIds ?? []),
        task_id: ctx.task.id,
        allowed_outputs: JSON.stringify(declaredOutputs),
        files_attempted: JSON.stringify(contractResult.filesAttempted),
        files_authorized: JSON.stringify(contractResult.filesAuthorized),
        files_blocked: JSON.stringify(contractResult.filesBlocked),
        snapshot_before: JSON.stringify(before),
        snapshot_after: JSON.stringify(after),
        qa_verdict: 'fail',
        qa_reason: qa.reason,
        qa_model: qa.model,
        qa_criteria_json: qa.criteria?.length ? JSON.stringify(qa.criteria) : null,
        skill_gates_json: gatesJson,
        checks_json: checksResults.length ? JSON.stringify(checksResults) : null,
        file_diffs: rejectedDiffs.length ? JSON.stringify(rejectedDiffs) : null,
        context_source: ctx.contextSource,
        context_tokens: ctx.contextTokens,
        context_warnings_json: ctx.contextWarnings.length
          ? JSON.stringify(ctx.contextWarnings)
          : null,
        cost_breakdown_json: finalBreakdownJson,
        status: 'failed',
        input_tokens: totalTokens.inputTokens,
        cache_read_tokens: llmResponse.cacheReadTokens,
        cache_write_tokens: llmResponse.cacheWriteTokens,
        output_tokens: totalTokens.outputTokens,
        usd_cost: totalCost,
        elapsed_ms: totalElapsed,
        result: `QA fail - ${worktree ? 'preserved' : 'reverted'} ${contractResult.written.length} file(s)${saved}`,
      })
      runInserted = true

      if (newStatus === 'failed_permanent') {
        log.failedPermanent(qa.reason)
        return {
          status: 'failed',
          runId,
          qaVerdict: 'fail',
          qaReason: qa.reason,
          ...preserveAttempt(`Opinión del juez QA (${qa.model}): ${qa.reason}${saved}`, true),
          filesWritten: [],
          filesBlocked: [],
          cost: {
            inputTokens: totalTokens.inputTokens,
            outputTokens: totalTokens.outputTokens,
            usd: totalCost,
          },
          elapsedMs: totalElapsed,
          contextWarnings: ctx.contextWarnings,
        }
      }
      log.qaFail(qa.reason, retryCount, MAX_RETRIES)
      return {
        status: 'retry',
        runId,
        qaVerdict: 'fail',
        qaReason: qa.reason,
        ...preserveAttempt(`Opinión del juez QA (${qa.model}): ${qa.reason}${saved}`, false),
        filesWritten: [],
        filesBlocked: [],
        cost: {
          inputTokens: totalTokens.inputTokens,
          outputTokens: totalTokens.outputTokens,
          usd: totalCost,
        },
        elapsedMs: totalElapsed,
        contextWarnings: ctx.contextWarnings,
      }
    }

    // -- success: merge worktree back (if applicable) --------------------------
    let commitSha: string | null = null
    let commitBaseSha: string | null = null
    if (worktree) {
      const mergedBranch = worktree.branch
      commitSha = mergeWorktreeBack(
        worktree,
        'commit',
        `orchestos(${ctx.task.id}): ${ctx.task.description.slice(0, 72)}`,
        ctx.task.output,
      )
      commitBaseSha = commitSha ? (worktree.mergedBaseSha ?? null) : null
      worktree = null
      log.info(`sandbox: merged ${mergedBranch} into ${sandboxBranch ?? ''}`)
    }

    // v0.12/C.2 — visor de diff (docs/done/design/diff-review-design.md): solo en el camino de éxito,
    // los caminos de fallo, salvo output_missing, revierten el contenido (restoreContents) así que "lo que cambió"
    // no sobrevive y no tiene valor de revisión.
    const fileDiffs = computeFileDiffs(beforeContent, contractResult.written, after)

    const runId = insertRun({
      ...(approvalRunStarted ? { id: approvalRunId } : {}),
      project_id: runProjectId,
      cli_session_id: outcome?.cliSessionId ?? null,
      executor_reply: outcome?.finalText ?? null,
      prompt: ctx.task.description,
      task_class: ctx.taskClass,
      model: ctx.model,
      provider: ctx.provider.name,
      skill_id: ctx.task.skill ?? null,
      phase_skills_json: ctx.phaseSkills.length ? JSON.stringify(ctx.phaseSkills) : null,
      instinct_ids_json: JSON.stringify(ctx.instinctIds ?? []),
      task_id: ctx.task.id,
      allowed_outputs: JSON.stringify(declaredOutputs),
      files_attempted: JSON.stringify(contractResult.filesAttempted),
      files_authorized: JSON.stringify(contractResult.filesAuthorized),
      files_blocked: JSON.stringify(contractResult.filesBlocked),
      snapshot_before: JSON.stringify(before),
      snapshot_after: JSON.stringify(after),
      qa_verdict: qa.verdict,
      qa_reason: qa.reason,
      qa_model: qa.model,
      qa_criteria_json: qa.criteria?.length ? JSON.stringify(qa.criteria) : null,
      skill_gates_json: gatesJson,
      checks_json: checksResults.length ? JSON.stringify(checksResults) : null,
      context_source: ctx.contextSource,
      context_tokens: ctx.contextTokens,
      context_warnings_json: ctx.contextWarnings.length
        ? JSON.stringify(ctx.contextWarnings)
        : null,
      cost_breakdown_json: finalBreakdownJson,
      file_diffs: fileDiffs.length ? JSON.stringify(fileDiffs) : null,
      commit_sha: commitSha,
      commit_base_sha: commitBaseSha,
      status: 'done',
      input_tokens: totalTokens.inputTokens,
      cache_read_tokens: llmResponse.cacheReadTokens,
      cache_write_tokens: llmResponse.cacheWriteTokens,
      output_tokens: totalTokens.outputTokens,
      usd_cost: totalCost,
      elapsed_ms: totalElapsed,
      result: `${contractResult.written.length} file(s) written`,
    })
    runInserted = true

    if (qa.verdict === 'pass') log.qaPass(qa.reason)
    else log.info(`QA:skipped  ${qa.reason}`)
    log.done()

    return {
      status: 'done',
      runId,
      qaVerdict: qa.verdict,
      qaReason: qa.reason,
      filesWritten: contractResult.written.map((f) => f.path),
      filesBlocked: contractResult.filesBlocked,
      cost: {
        inputTokens: totalTokens.inputTokens,
        outputTokens: totalTokens.outputTokens,
        usd: totalCost,
      },
      elapsedMs: totalElapsed,
      contextWarnings: ctx.contextWarnings,
    }
  } catch (e: any) {
    // S9.4 - catch-all: cualquier excepcion no prevista -> status failed, nunca lanza
    const elapsed = Math.round(performance.now() - t0)
    const mergeConflict = e instanceof MergeConflictError
    const reason = mergeConflict ? e.message : `unexpected: ${e.message}`
    const preserved = preserveAttempt(reason, false)
    log.error(mergeConflict ? reason : `unexpected error: ${e.message}`)
    let runId = ''
    // Ya existe una fila de esta corrida; evitar duplicarla si algo posterior falló.
    if (!runInserted) {
      try {
        runId = insertRun({
          failure_kind: mergeConflict ? 'merge_conflict' : 'unexpected',
          cli_session_id: outcome?.cliSessionId ?? null,
          instinct_ids_json: JSON.stringify(failureCtx?.instinctIds ?? []),
          ...(approvalRunStarted ? { id: approvalRunId } : {}),
          project_id: runProjectId,
          prompt: t.description,
          task_class: failureCtx?.taskClass || t.task_class || classifyTask(t.description),
          model: failureCtx?.model || modelOverride || 'unknown',
          provider: failureCtx?.provider?.name || 'unknown',
          skill_id: t.skill ?? null,
          task_id: t.id,
          allowed_outputs: JSON.stringify(t.output ?? []),
          files_attempted: null,
          files_authorized: null,
          files_blocked: null,
          snapshot_before: null,
          snapshot_after: null,
          qa_verdict: null,
          qa_reason: null,
          context_source: failureCtx?.contextSource ?? null,
          context_tokens: failureCtx?.contextTokens ?? null,
          context_warnings_json: null,
          status: 'failed',
          input_tokens: 0,
          output_tokens: 0,
          usd_cost: 0,
          elapsed_ms: elapsed,
          result: reason,
        })
        runInserted = true
      } catch (insertError) {
        const message = insertError instanceof Error ? insertError.message : String(insertError)
        log.error(`failed to persist unexpected run: ${message}`)
      }
    }
    return {
      status: mergeConflict && t.retry_count + 1 < MAX_RETRIES ? 'retry' : 'failed',
      runId,
      ...preserved,
      filesWritten: [],
      filesBlocked: [],
      cost: { inputTokens: 0, outputTokens: 0, usd: 0 },
      elapsedMs: elapsed,
      contextWarnings: [],
    }
  } finally {
    if (approvalRunStarted) finishApprovalRun(approvalRunId)
    // cleanup worktree if still alive (not merged, not discarded)
    if (worktree && !keepWorktree && !retained) {
      try {
        mergeWorktreeBack(worktree, 'discard')
      } catch {}
    }
  }
}
