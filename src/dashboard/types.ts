import type { BrowserInstallState } from '../browser/install.ts'
import type { BrowserStatus } from '../browser/launch.ts'
import type { RunFailureKind, TaskAttemptSpend } from '../db/runs.ts'
import type { TaskLaunchSettled } from '../db/task-launches.ts'
import type { DeadClick } from '../verify/dead-clicks.ts'
import type { ScenarioOutcome } from '../verify/scenarios.ts'
import type { CutReport } from './cut-check.ts'
/**
 * src/dashboard/types.ts — S36.1
 *
 * API contract for the OrchestOS local dashboard.
 *
 * Route map:
 *   GET  /                          → index.html  (static)
 *   GET  /dashboard.js              → dashboard.js (static)
 *   GET  /api/runs                  → RunRow[]
 *   GET  /api/tasks                 → TaskRow[]
 *   GET  /api/instincts             → InstinctRow[]
 *   POST /api/instincts/:id/approve → MutationResult
 *   POST /api/instincts/:id/reject  → MutationResult
 *   POST /api/instincts/:id/status  → MutationResult
 *   POST /api/instincts/:id/graduate → { ok, path, added, created }
 *   GET  /api/specs                 → SpecRow[]
 *   GET  /api/memory                → MemoryRow[]
 *   GET  /api/tasks/:id/diagnose   → DiagnoseRow
 *   POST /api/run/graph            → MutationResult (launches in background, 409 if already running)
 *   GET  /api/run/graph/status     → GraphRunStatusResponse
 *   GET  /api/health               → HealthResponse
 *   GET  /api/session/status       → SessionStatusResponse
 *   GET  /api/providers/local      → LocalProviderResponse
 *   POST /api/chat/upload          → ChatUploadResponse
 *   GET  /api/chat/sessions        → ChatSessionRow[]
 *   POST /api/chat/sessions        → ChatSessionRow
 *   GET  /api/chat/sessions/:id/messages → ChatMessageRow[]
 *   PATCH /api/chat/sessions/:id   → ChatSessionRow
 *   DELETE /api/chat/sessions/:id  → MutationResult
 *   POST /api/setup/api-key        → ApiKeyValidationResponse
 *
 * All GET endpoints return JSON arrays sorted by most-recent first.
 * All POST endpoints return MutationResult.
 * Errors return { error: string } with a 4xx/5xx status.
 *
 * Design rules:
 *   - No authentication (local-only tool)
 *   - No pagination on first version (dashboard reads full tables; YAGNI)
 *   - JSON columns (cost_breakdown_json, context_warnings_json) are parsed
 *     server-side so the client receives structured data, not raw strings
 *   - instinct.verified is stored as INTEGER 0/1 in SQLite;
 *     the API always returns it as boolean
 */

import type { AgentChoice } from '../config/schema.ts'
import type { ChatSessionMode } from '../db/chat-sessions.ts'
import type { PlanItemStatus } from '../db/plan-items.ts'
import type { TaskClass } from '../router/classify.ts'

export interface PlanItemRow {
  id: string
  sprint: string
  block: string | null
  title: string
  status: PlanItemStatus
  position: number
  commitSha: string | null
  closedAt: string | null
  dependsOn: string[]
  blockedBy: string[]
  ready: boolean
  /** A done row remains pending until its stored SHA proves this item's transition in Git. */
  commitPending: boolean
}

export interface PlanListResponse {
  items: PlanItemRow[]
  unavailable?: 'plan-not-per-project'
}

export interface PreparePlanCloseResponse {
  item: PlanItemRow
  commitPending: true
}

export interface ChatSessionRow {
  id: string
  projectId: string | null
  agent: AgentChoice
  mode: ChatSessionMode
  title: string
  createdAt: string
  updatedAt: string
  archivedAt: string | null
  running?: boolean
  delegating: boolean
  hasPersistentWork: boolean
  lastPersistentTaskId: string | null
  lastModel: string | null
  lastEffort: string | null
}

export interface ChatMessageRow {
  changes?: import('../chat/turn-checkpoints.ts').TurnChanges
  sessionMessage?: {
    id: string
    toSessionId: string
    toTitle: string
    toAgent: string
    content: string
    status: 'pending' | 'approved' | 'discarded'
  }

  documents?: import('../chat/documents.ts').ChatDocument[]
  id: number
  sessionId: string
  role: 'user' | 'assistant'
  content: string
  model: string | null
  taskId: string | null
  // R.4-bis — sobrevive recarga: distingue una tarea "held" (creada, sin
  // correr, esperando confirmación inline) de una tarea normal ya en curso.
  taskHeld: boolean
  existingFiles: string[]
  turnId: string | null
  // ERP.4.13 — datos estructurados de un reporte de fin de tarea (ausente en mensajes normales)
  cutReport?: CutReport
  taskReport?: {
    outcome: string
    approvalMode?: 'supervised' | 'auto-edit' | 'full'
    requestedApprovalMode?: 'supervised' | 'auto-edit' | 'full'
    approvalCli?: string
    dirtyFiles?: string[]
    attempt?: number
    maxAttempts?: number
    provider?: string
    model?: string
    summary?: string
    review?: { sameModel: boolean; reviewer?: string; alternative?: { id: string; label: string } }
    unreviewed?: boolean
    notes?: string[]
    designOnly?: boolean
    excludedFiles?: number
  }
  createdAt: string
}

export interface ProjectRow {
  id: string
  path: string
  displayName?: string | null
  icon?: string | null
  baseBranch?: string | null
  setupScript?: string | null
  stackProfile: string
  lastUpdated: string
  branch?: string
}

// ── /api/runs ─────────────────────────────────────────────────────────────────

export interface CostBreakdownEntry {
  label: string
  model: string
  inputTokens: number
  outputTokens: number
  costUsd: number
  source?: 'reported' | 'estimated' | 'unknown'
}

export interface ContextWarningEntry {
  code: string
  severity: 'warning' | 'critical' | 'notice'
  message: string
}

interface SessionRateLimitWindow {
  id: string
  usedPct: number
  remainingPct?: number
  windowMinutes: number | null
  resetsAt: number | null
}

export interface SessionStatusResponse {
  available: boolean
  clis: Array<{
    id: 'claude' | 'codex' | 'opencode' | 'deepseek' | 'gemini' | 'kimi' | 'glm'
    label: string
    binary: string
    icon: string
    installed: boolean
    functional: boolean
    quotaSource: boolean
    available: boolean
    observedAt: string | null
    usageTokens5h?: number | null
    context: {
      used: number
      window: number
      model: string | null
      pct: number
      level: 'ok' | 'warn' | 'critical'
      source: string
    } | null
    rateLimits: {
      source: string
      windows: SessionRateLimitWindow[]
      resetCredits?: { available: number; nextExpiresAt: number | null } | null
    } | null
  }>
}

// v0.12/C — visor de diff por run (docs/done/design/diff-review-design.md). Solo presente en runs
// 'done' (los caminos de fallo revierten el contenido, no hay nada que revisar).
export interface FileDiffEntry {
  path: string
  status: 'added' | 'modified'
  diff: string
  additions: number
  deletions: number
}

export interface RunRow {
  scenarios?: ScenarioOutcome[]
  deadClicks?: DeadClick[]
  projectId: string | null
  prompt: string
  allowedOutputs: string[]
  filesAttempted: string[]
  filesAuthorized: string[]
  filesBlocked: string[]
  checks: Array<{
    cmd: string
    exitCode: number
    elapsedMs: number
    timedOut?: boolean
    stderr?: string
    stdout?: string
  }>
  readAudit?: import('../run/read-audit.ts').ReadAudit
  id: string
  taskId: string | null
  status: 'done' | 'blocked' | 'failed'
  failureKind: RunFailureKind | null
  qaVerdict: 'pass' | 'fail' | 'skipped' | null
  qaReason: string | null
  /** ERP.4.8 — `runs.result` (motivo del fallo/bloqueo). */
  result: string | null
  /** ERP.4.8 — último mensaje del ejecutor en runs fallidos/bloqueados; null si no hay. */
  executorReply: string | null
  qaModel: string | null
  screenshots: string[]
  qaCriteria: Array<{
    text: string
    pass: boolean
    unverified?: boolean
    kind?: string
    source?: 'judge'
    reason?: string
    design?: boolean
    evidence?: { file: string; excerpt: string } | { source: 'check' | 'browser'; detail: string }
  }>
  model: string
  provider: string
  skillId: string | null
  inputTokens: number
  outputTokens: number
  costUsd: number | null
  knownCostUsd?: number
  costSource: 'reported' | 'estimated' | 'unknown'
  elapsedMs: number
  costBreakdown: CostBreakdownEntry[] // parsed from cost_breakdown_json
  contextWarnings: ContextWarningEntry[] // parsed from context_warnings_json
  /** G.4 / B.2 — derived from costBreakdown[0].label. 'single-shot' | 'agentic' | id de motor del registro de tareas | null (no breakdown persisted). */
  engine: 'single-shot' | 'agentic' | (string & {}) | null
  /** G.4 / B.2 — derived from costBreakdown[0].label (e.g. "agentic (N rounds)" → N). 1 for single-shot/external, null if unknown. */
  iterations: number | null
  /** v0.12/C — parsed from file_diffs. [] si el run no lo produjo (fail/blocked, o previo al cambio). */
  fileDiffs: FileDiffEntry[]
  integrity_json?: string | null
  /** ERP.7.2a: commit de la tarea en la rama base, y el commit que la deshizo. */
  commitSha: string | null
  revertedSha: string | null
  revertedAt: string | null
  /** O.3 — parsed from skill_gates_json. null si el run nunca llegó al stage de QA (distinto de [] "ninguna gate aplicaba"). */
  skillGates: SkillGateEntry[] | null
  createdAt: string
}

/** O.3 (Bloque O) — resultado de resolveGates() para un run puntual. */
export interface SkillGateEntry {
  id: string
  candidate: boolean
  applied: boolean
  reason: string
}

// ── /api/tasks/:id/diagnose ───────────────────────────────────────────────────

export type FailurePatternLabel =
  | 'deterministic_check'
  | 'qa_specific_criterion'
  | 'parse_error'
  | 'rate_limit'
  | 'scope_creep'
  | 'unknown'

export interface DiagnoseRow {
  taskId: string
  pattern: FailurePatternLabel
  confidence: 'high' | 'medium' | 'low'
  suggestion: string
  details: string
  lastErrorResult?: string
}

// ── /api/tasks ────────────────────────────────────────────────────────────────

export interface TaskRow {
  resume?: { worktree: string; branch: string; session_id?: string }
  launch: { id: string; startedAt: string; settled: TaskLaunchSettled } | null
  phaseSkills: string[]
  id: string
  title: string | null
  description: string
  status: string // 'pending' | 'running' | 'done' | 'failed' | 'failed_permanent' | 'blocked'
  retryReason: string | null
  spend: TaskAttemptSpend[]
  skill: string | null
  /** Resuelto desde la config (rol Executor o modelo de la tarea); `null` si no hay ruta. */
  assignedAgent: string | null
  assignedModel: string | null
  retryCount: number
  failureKind: RunFailureKind | null
  qaVerdict: 'pass' | 'fail' | 'skipped' | null
  designNotesOnly?: boolean
  pendingApprovals: number
  sessionId: string | null
  runId: string | null // link to latest run in /api/runs
  /** `created_at` del run `runId`; `null` sin run o sin fila en `runs`. */
  lastRunAt: string | null
  /** G.4 / B.2 — 'single-shot' | 'agentic' | id de motor del registro de tareas | null (undefined → inherit from orchestos.config.yaml, default 'single-shot') */
  engine: 'single-shot' | 'agentic' | (string & {}) | null
  output: string[]
  dependsOn: string[]
  acceptanceCriteria: string[]
  executorModel: string | null
}

// ── /api/run/graph, /api/run/graph/status ──────────────────────────────────────

import type { GraphRunResult } from '../run/graph-runner.ts'

export type GraphRunStatusResponse =
  | { phase: 'idle'; tasks: TaskRow[] }
  | { phase: 'running'; tasks: TaskRow[]; startedAt: number }
  | {
      phase: 'done'
      tasks: TaskRow[]
      startedAt: number
      finishedAt: number
      result: GraphRunResult
    }
  | { phase: 'error'; tasks: TaskRow[]; startedAt: number; finishedAt: number; error: string }

// ── /api/instincts ────────────────────────────────────────────────────────────

export interface InstinctRow {
  status: 'active' | 'review' | 'retired'
  statusChangedAt: string | null
  why?: string | null
  evidence?: { runId?: string; turnId?: string; ref?: string } | null
  injectedCount: number
  lastInjectedAt: string | null
  projectId: string | null
  id: string
  trigger: string
  action: string
  confidence: number
  source: 'manual' | 'auto'
  verified: boolean
  createdAt: string
  usagesCount: number
}

// ── /api/specs ────────────────────────────────────────────────────────────────

export type SpecLintStatus = 'pass' | 'fail' | 'unknown'

export interface SpecRow {
  id: string
  status: 'draft' | 'approved' | 'archived'
  clarify: 'pending' | 'resolved' | 'none'
  lintStatus: SpecLintStatus // 'fail' if any findings; 'pass' if 0; 'unknown' if lint errors
  lintFindings: number // count of lint findings (0 = pass)
  deltaIssues: number // S32 delta header issues
  hasCapabilities: boolean // true if capabilities field is set
  createdAt: string
  taskId: string
  title: string
  criteria: Array<{ when: string; then: string }>
  /** AA (IDEAS #6) — undefined = spec simple, cero cambio de comportamiento. */
  design?: 'pending' | 'approved'
}

// ── /api/memory ───────────────────────────────────────────────────────────────

export interface MemoryRow {
  id: string
  projectId: string
  topicKey: string
  scope: 'session' | 'project' | 'global'
  content: string
  updatedAt: string
  hasConflict?: boolean
  conflictDetails?: { conflictId: string; conflictingContent: string; detectedFromRun: string }
}

// ── /api/settings ─────────────────────────────────────────────────────────────

export interface SettingsKeyInfo {
  set: boolean
  masked: string
}

export type SettingsResponse = Record<string, SettingsKeyInfo>

export interface SetupItem {
  id: string
  label: string
  ok: boolean
  critical: boolean
  kind: 'runtime' | 'dependency' | 'credential' | 'project' | 'database'
  hint: string
  actionLabel?: string
  action?: 'save-settings' | 'copy-command' | 'open-wizard'
  command?: string
}

export interface SetupResponse {
  ready: boolean
  criticalMissing: boolean
  envFile: string
  cwd: string
  items: SetupItem[]
}

// ── /api/providers/local ─────────────────────────────────────────────────────

export interface LocalProviderModel {
  id: string
  size: string
}

export interface LocalProviderResponse {
  available: boolean
  models: LocalProviderModel[]
}

// ── /api/chat/upload ─────────────────────────────────────────────────────────

export type ChatFileType = 'image' | 'text'

export interface ChatUploadResponse {
  fileId: string // UUID, valid until server restart or 30-min TTL
  type: ChatFileType
  preview: string // first 200 chars of text, or 'image/png' mime label for images
  filename: string
}

export interface DashboardBuildResponse {
  startedAt: string
  startCommit: string | null
  headCommit: string | null
  behind: number
  version: string | null
  fetchError?: string
  update: { safe: boolean; reason?: string }
}

// ── /api/health ───────────────────────────────────────────────────────────────
// Single endpoint, 5 sections — one round-trip for the Control Center.

export interface HealthBlockedTask {
  id: string
  description: string
  retryCount: number
  status: 'failed' | 'failed_permanent' | 'paused'
}

export interface HealthPendingApproval {
  unverifiedInstincts: number // instincts where verified=false
  draftSpecs: number // specs where status='draft'
}

export interface HealthRecentLearning {
  id: string
  trigger: string
  action: string
  createdAt: string
}

export interface HealthResponse {
  /** Section 1 — system prerequisites (reuses SetupResponse structure) */
  system: SetupResponse
  /** Browser used by Preview and web verification, and the state of its one-click install */
  browser: BrowserStatus & { install: BrowserInstallState }
  /** Section 2 — tasks with status failed, failed_permanent or paused */
  blockedTasks: HealthBlockedTask[]
  /** Section 3 — items waiting for human approval */
  pendingApproval: HealthPendingApproval
  /** Section 4 — sum of run costs over the last 7 days (USD) */
  costLast7d: number
  costLast7dPartial: boolean
  /** Section 5 — last 3 auto-learned instincts that were approved */
  recentLearnings: HealthRecentLearning[]
  /**
   * Derived attention count used by C4 for home-screen routing.
   * = blockedTasks.length + pendingApproval.unverifiedInstincts + pendingApproval.draftSpecs
   */
  attentionCount: number
}

// ── /api/setup/api-key ───────────────────────────────────────────────────────

export interface ApiKeyValidationResponse {
  valid: boolean
  error?: string // human-readable, shown directly in the wizard UI
}

// ── /api/skills ────────────────────────────────────────────────────────────────

export interface SkillRow {
  phases: TaskClass[]
  enabled: boolean
  origin: 'project' | 'user-library' | 'built-in'
  id: string
  name: string
  description: string
  version: string
  targets: string[]
  instructionSummary: string
  language: string
  verifierCommand: string
  status: 'compiled' | 'source' | 'remote'
  usageRuns?: number
}

export interface SkillBuildResponse {
  ok: boolean
  paths: string[]
  skillId: string
}

// ── /api/skills/pro ──────────────────────────────────────────────────────────

export interface SkillProRow {
  id: string
  name: string
  description: string
  targets: string[]
  imported: boolean // true if already present in skills/
}

// ── /api/skills/curate ────────────────────────────────────────────────────────

export interface SkillCurateResponse {
  ok: boolean
  skill?: Record<string, unknown> // partial SkillDef — not yet saved
  error?: string
  iterations: number // how many LLM calls were needed (1-3)
}

// ── /api/skills/import ────────────────────────────────────────────────────────

export interface SkillImportResponse {
  ok: boolean
  skill?: Record<string, unknown> // validated/normalized SkillDef
  error?: string
  normalized: boolean // true if AI curator fixed issues
  warnings: string[] // normalization warnings
  iterations: number // LLM calls needed (0 if no normalization)
}

// ── /api/skills/registry ─────────────────────────────────────────────────────

export interface RegistrySkillEntry {
  id: string
  name: string
  description: string
  source: string
  fileCount: number
  bundleHash: string
  reviewStatus: 'approved' | 'pending' | 'rejected'
}

export interface RegistryListResponse {
  ok: boolean
  skills: RegistrySkillEntry[]
  count: number
  generatedAt: string
}

export interface RegistryImportResponse {
  ok: boolean
  id?: string
  error?: string
  normalized: boolean
  warnings: string[]
}

// ── mutations ─────────────────────────────────────────────────────────────────

export interface MutationResult {
  ok: boolean
  error?: string
  id?: string
}

// ── server config ─────────────────────────────────────────────────────────────

export const DEFAULT_PORT = 4242

export interface CliCommand {
  source: 'builtin' | 'custom' | 'skill' | 'plugin'
  plugin?: string
  name: string
  description: string
  cli: 'claude' | 'codex'
  kind: 'prompt' | 'rpc'
}
