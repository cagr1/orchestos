import type { TurnPolicy } from '../agent-policy/turn-policy.ts'
import { describeDevStart, startDevProcess } from '../dashboard/dev-processes.ts'
import { render } from '../prompts/render.ts'
import previewIntermediate from '../prompts/shared/preview-intermediate.md' with { type: 'text' }
import verifyWebBeforeFinish from '../prompts/shared/verify-web-before-finish.md' with {
  type: 'text',
}
import previewReference from '../prompts/task/preview-reference.md' with { type: 'text' }
import { toolText } from '../prompts/tool-text.ts'
import mcpText from '../prompts/tools/mcp.md' with { type: 'text' }
import proposeLessonText from '../prompts/tools/propose_lesson.md' with { type: 'text' }
import reportEscapeText from '../prompts/tools/report_escape.md' with { type: 'text' }
import verifyWebText from '../prompts/tools/verify_web.md' with { type: 'text' }
import { CHECK_RESULT_TOOL, CHECK_TOOL_TIMEOUT_SEC } from './check-result.ts'
import { PREVIEW_TOOLS, type PreviewSession, previewToolDefinitions } from './preview.ts'
import { parseTerminalCommand, RUN_IN_TERMINAL_DEFINITION } from './run-in-terminal.ts'
import { VERIFY_PROJECT_TOOL, VERIFY_TOOL_TIMEOUT_SEC } from './verify-project.ts'
/**
 * src/mcp/adapters.ts — AT.20
 *
 * Capa común + adaptador por CLI para ofrecer `create_task` y `run_readonly` (AT.21) al chat. El adaptador
 * de cada CLI se declara en `KNOWN_CLIS[].mcp` (cli-registry.ts); acá vive cómo se
 * le pasa el servidor a cada uno y cómo se reconoce la llamada en su stream.
 *
 * Formatos medidos con los binarios reales (2026-10-17, claude 2.1.302 / codex-cli 0.163.0):
 *  - claude: evento `assistant` con block `tool_use` de nombre `mcp__orchestos__create_task`
 *    (fixture `__fixtures__/claude-create-task-assistant.json`).
 *  - codex app-server: `config.mcp_servers.orchestos` en `thread/start`/`thread/resume` y
 *    notificación `item/completed` con item `mcpToolCall {server, tool, arguments}`
 *    (fixture `__fixtures__/codex-create-task-completed.json`).
 */

import { join } from 'node:path'
import { parseJson, z } from '../boundary/index.ts'
import { orchestosDir } from '../config/orchestos-home.ts'
import type { ToolDef, ToolExecutor } from '../providers/tool-call.ts'
import type { ExecutorStepEvent } from '../run/executors/step-event.ts'
import type { Task } from '../tasks/schema.ts'
import { detectWeb } from '../verify/web.ts'
import { RUN_READONLY_TOOL, readonlyToolDefinition, runReadonly } from './readonly.ts'
import { SEARCH_MEMORY_TOOL } from './search-memory.ts'
import {
  CREATE_TASK_SCHEMA,
  CREATE_TASK_TOOL,
  type CreateTaskArgs,
  createTaskDescription,
  createTaskResponse,
  type EscapeReport,
  type LessonProposal,
  MCP_SERVER_NAME,
  MESSAGE_SESSION_DESCRIPTION,
  MESSAGE_SESSION_RESPONSE,
  MESSAGE_SESSION_SCHEMA,
  MESSAGE_SESSION_TOOL,
  OPEN_IN_DEV_DESCRIPTION,
  OPEN_IN_DEV_RESPONSE,
  OPEN_IN_DEV_SCHEMA,
  OPEN_IN_DEV_TOOL,
  PROPOSE_LESSON_DESCRIPTION,
  PROPOSE_LESSON_RESPONSE,
  PROPOSE_LESSON_SCHEMA,
  PROPOSE_LESSON_TOOL,
  parseCreateTaskArgs,
  parseMessageSessionArgs,
  parseProposeLessonArgs,
  parseReportEscapeArgs,
  parseRunTaskArgs,
  REPORT_ESCAPE_DESCRIPTION,
  REPORT_ESCAPE_RESPONSE,
  REPORT_ESCAPE_SCHEMA,
  REPORT_ESCAPE_TOOL,
  RUN_TASK_DESCRIPTION,
  RUN_TASK_RESPONSE,
  RUN_TASK_SCHEMA,
  RUN_TASK_TOOL,
  type RunTaskProposal,
  type SessionMessageProposal,
  taskNotCreated,
} from './server.ts'
import {
  GET_TASK_STATUS_DEFINITION,
  GET_TASK_STATUS_TOOL,
  getTaskStatus,
  LIST_TASKS_DEFINITION,
  LIST_TASKS_TOOL,
  listTasks,
} from './task-status.ts'

export const CREATE_TASK_STEP_LABEL = `mcp__${MCP_SERVER_NAME}__${CREATE_TASK_TOOL}`
export const RUN_READONLY_STEP_LABEL = `mcp__${MCP_SERVER_NAME}__${RUN_READONLY_TOOL}`

export const PROPOSE_LESSON_STEP_LABEL = `mcp__${MCP_SERVER_NAME}__${PROPOSE_LESSON_TOOL}`

export const REPORT_ESCAPE_STEP_LABEL = `mcp__${MCP_SERVER_NAME}__${REPORT_ESCAPE_TOOL}`

const SERVER_PATH = join(import.meta.dir, 'server.ts')

/** AT.21 — qué herramientas del servidor recibe un turno de chat, y la raíz del proyecto donde corren. */
export interface McpOffer {
  tools: string[]
  root: string
  dashboardPort?: number
  project?: string
  previewDir?: string
  /** Sesión cuyo turno autoriza `verify_project` o `check_result`. */
  session?: string
  /** Sesión Dev que puede mirar en vivo el navegador de Preview. No autoriza nada. */
  previewSession?: string
  taskApproval?: TurnPolicy['taskApproval']
  previewExternal?: boolean
  /** Preview puede correr el build del proyecto: solo un turno que edita. */
  previewBuild?: boolean
  compareUserReference?: boolean
  /** `approve_action` without an approval run: decides by this mode and denies what would ask. */
  approvalMode?: 'auto-edit'
  /** Run where `approve_action` waits for the user. New on every turn: stays out of `mcpOfferKey`. */
  approvalRun?: string
}

/** Solo los motores que reciben la oferta (Claude, Codex) añaden esta línea a su prompt. */
export const VERIFY_WEB_PROMPT_LINE = toolText(verifyWebText, 'prompt', {
  instruction: render(verifyWebBeforeFinish.trim(), {
    call: 'call `verify_web`',
    completion: 'you finish',
  }),
})

export function withVerifyWebLine(text: string, offer: McpOffer | undefined): string {
  if (!offer?.tools.includes('verify_web')) return text
  const hasScroll = offer.tools.includes('preview_scroll')
  const preview = hasScroll
    ? `${render(previewIntermediate.trim(), { tool: '`preview_screenshot`' })}\n`
    : ''
  const reference = hasScroll && offer.compareUserReference ? `${previewReference.trim()}\n` : ''
  return `${text}\n\n${preview}${reference}${VERIFY_WEB_PROMPT_LINE}\n`
}

// A web built from scratch has no index.html yet: its declared outputs are the only signal.
const WEB_OUTPUT = /\.(html|jsx|tsx|vue|svelte|astro)$/i

export function taskMcpOffer(
  task: Pick<Task, 'id'> & Partial<Pick<Task, 'output' | 'user_request'>>,
  effectiveRoot: string,
): McpOffer | undefined {
  const declaresWeb = (task.output ?? []).some((path) => WEB_OUTPUT.test(path))
  if (!declaresWeb && detectWeb(effectiveRoot).kind === 'none') return undefined
  return {
    tools: [...PREVIEW_TOOLS, 'verify_web'],
    root: effectiveRoot,
    previewDir: join(orchestosDir(), 'verify', 'agent', task.id.replace(/[^\w.-]/g, '_')),
    ...(task.user_request ? { compareUserReference: true } : {}),
  }
}

/** Clave estable del conjunto ofrecido; el hilo de Codex se reabre si cambia (herramientas o raíz). */
export function mcpOfferKey(offer: McpOffer | undefined): string {
  return offer?.tools.length
    ? `${offer.root}\0${[...offer.tools].sort().join(',')}\0${offer.previewDir ?? ''}\0${offer.dashboardPort ?? ''}\0${offer.project ?? ''}\0${offer.session ?? ''}\0${offer.taskApproval ?? ''}\0${offer.previewExternal ?? ''}\0${offer.previewBuild ?? ''}`
    : ''
}

/**
 * Codex lanza los servidores MCP con un entorno mínimo: sin esto, `run_in_terminal` lee el token de otro
 * ORCHESTOS_HOME y el dashboard responde "dashboard token required".
 */
function orchestosMcpServerEnv(): Record<string, string> {
  const env: Record<string, string> = {}
  for (const key of ['ORCHESTOS_HOME', 'ORCHESTOS_DASHBOARD_TOKEN']) {
    const value = process.env[key]
    if (value) env[key] = value
  }
  return env
}

export function orchestosMcpServerCommand(offer: McpOffer): {
  command: string
  args: string[]
  env: Record<string, string>
} {
  const dashboardTool =
    offer.tools.includes('run_in_terminal') ||
    offer.tools.includes(VERIFY_PROJECT_TOOL) ||
    offer.tools.includes(CHECK_RESULT_TOOL)
  const dashboardArgs =
    dashboardTool && offer.dashboardPort && offer.project
      ? ['--dashboard-port', String(offer.dashboardPort)]
      : []
  return {
    env: orchestosMcpServerEnv(),
    command: process.execPath,
    args: [
      SERVER_PATH,
      '--tools',
      offer.tools.join(','),
      '--root',
      offer.root,
      ...dashboardArgs,
      ...(offer.project && (dashboardArgs.length || offer.tools.includes(SEARCH_MEMORY_TOOL.name))
        ? ['--project', offer.project]
        : []),
      ...(offer.session ? ['--session', offer.session] : []),
      ...(offer.previewDir ? ['--preview-dir', offer.previewDir] : []),
      ...(offer.previewDir && offer.dashboardPort
        ? ['--preview-owner', String(offer.dashboardPort)]
        : []),
      ...(offer.previewDir && offer.dashboardPort && offer.previewSession
        ? ['--preview-session', offer.previewSession]
        : []),
      ...(offer.taskApproval ? ['--task-approval', offer.taskApproval] : []),
      ...(offer.previewExternal === false ? ['--preview-external', 'false'] : []),
      ...(offer.previewBuild ? ['--preview-build', 'true'] : []),
      ...(offer.approvalMode ? ['--approval-mode', offer.approvalMode] : []),
      ...(offer.approvalRun ? ['--approval-run', offer.approvalRun] : []),
    ],
  }
}

/** `check_result` y `verify_project` nunca se ofrecen a la vez. */
function longToolTimeoutSec(tools: string[]): number | undefined {
  if (tools.includes(CHECK_RESULT_TOOL)) return CHECK_TOOL_TIMEOUT_SEC
  return tools.includes(VERIFY_PROJECT_TOOL) ? VERIFY_TOOL_TIMEOUT_SEC : undefined
}

/** Claude: `--mcp-config` va en CADA invocación (también con `--resume`). Compatible con `--strict-mcp-config`. */
export function claudeMcpArgs(offer: McpOffer): string[] {
  const { command, args, env } = orchestosMcpServerCommand(offer)
  return [
    '--mcp-config',
    JSON.stringify({ mcpServers: { [MCP_SERVER_NAME]: { command, args, env } } }),
    '--allowedTools',
    ...offer.tools.map((tool) => `mcp__${MCP_SERVER_NAME}__${tool}`),
  ]
}

/** Codex app-server: override de config por hilo (`thread/start` y `thread/resume`). */
export function codexMcpThreadConfig(offer: McpOffer): Record<string, unknown> {
  const { command, args, env } = orchestosMcpServerCommand(offer)
  const timeout = longToolTimeoutSec(offer.tools)
  return {
    mcp_servers: {
      [MCP_SERVER_NAME]: {
        command,
        args,
        env,
        default_tools_approval_mode: 'approve',
        ...(timeout ? { tool_timeout_sec: timeout } : {}),
      },
    },
  }
}

/** `codex exec` (respaldo sin app-server): mismo servidor por `-c`; verificado con codex-cli 0.163.0. */
export function codexExecMcpArgs(offer: McpOffer): string[] {
  const { command, args, env } = orchestosMcpServerCommand(offer)
  const prefix = `mcp_servers.${MCP_SERVER_NAME}`
  const timeout = longToolTimeoutSec(offer.tools)
  return [
    '-c',
    `${prefix}.command=${JSON.stringify(command)}`,
    '-c',
    `${prefix}.args=${JSON.stringify(args)}`,
    '-c',
    `${prefix}.default_tools_approval_mode="approve"`,
    ...(timeout ? ['-c', `${prefix}.tool_timeout_sec=${timeout}`] : []),
    '-c',
    `${prefix}.env={${Object.entries(env)
      .map(([key, value]) => `${key}=${JSON.stringify(value)}`)
      .join(',')}}`,
  ]
}

export type TaskProposal =
  | { ok: true; args: CreateTaskArgs }
  | { ok: false; error: string; input?: unknown }

/** Con `root` aplica los mismos rechazos que el servidor MCP: sin él, una propuesta rechazada volvería a contar. */
function withInput(input: unknown, root?: string): TaskProposal {
  const parsed = parseCreateTaskArgs(input, root)
  return parsed.ok ? parsed : { ...parsed, input }
}

/** Misma tarea reintentada: comparte título o archivos. Una tarea distinta no tapa el error de otra. */
export function correctsProposal(rejected: TaskProposal, next: TaskProposal): boolean {
  if (rejected.ok) return false
  const before = (rejected.input ?? {}) as Partial<CreateTaskArgs>
  const after = (next.ok ? next.args : (next.input ?? {})) as Partial<CreateTaskArgs>
  const title = (args: Partial<CreateTaskArgs>) =>
    typeof args.title === 'string' ? args.title.trim() || undefined : undefined
  const same = (a: unknown, b: unknown) =>
    a !== undefined && JSON.stringify(a) === JSON.stringify(b)
  return (
    same(title(before), title(after)) ||
    (Array.isArray(before.outputs) &&
      before.outputs.length > 0 &&
      same(before.outputs, after.outputs))
  )
}

/** Reconoce una llamada a `create_task` en un paso normalizado de cualquier CLI. */
export function taskProposalFromStep(step: ExecutorStepEvent, root?: string): TaskProposal | null {
  if (step.type !== 'tool_use' || step.label !== CREATE_TASK_STEP_LABEL) return null
  let input: unknown
  try {
    input = step.detail === undefined ? undefined : JSON.parse(step.detail)
  } catch {
    return { ok: false, error: 'create_task arguments were not valid JSON' }
  }
  return withInput(input, root)
}

function apiError(message: string): string {
  return toolText(mcpText, 'API error', { message })
}

/** Chat por API (OpenRouter): `create_task` como herramienta nativa, mismo schema y validación que el servidor MCP. */
export function createTaskApiTool(
  onProposal: (proposal: TaskProposal) => void,
  blocker?: (args: CreateTaskArgs) => string | null,
  taskApproval: TurnPolicy['taskApproval'] = 'auto',
  root?: string,
): {
  tool: ToolDef
  execute: ToolExecutor
} {
  return {
    tool: {
      name: CREATE_TASK_TOOL,
      description: createTaskDescription(taskApproval),
      input_schema: CREATE_TASK_SCHEMA as unknown as ToolDef['input_schema'],
    },
    execute: async (_name, input) => {
      const parsed = withInput(input, root)
      const blocked = parsed.ok ? blocker?.(parsed.args) : null
      if (parsed.ok && blocked) {
        onProposal({ ok: false, error: blocked, input })
        return apiError(taskNotCreated(blocked))
      }
      onProposal(parsed)
      return parsed.ok ? createTaskResponse(taskApproval) : apiError(parsed.error)
    },
  }
}

export function listTasksApiTool(root: string): { tool: ToolDef; execute: ToolExecutor } {
  return {
    tool: {
      name: LIST_TASKS_TOOL,
      description: LIST_TASKS_DEFINITION.description,
      input_schema: LIST_TASKS_DEFINITION.inputSchema as unknown as ToolDef['input_schema'],
    },
    execute: async (_name, input) => {
      const out = listTasks(input, root)
      return out.isError ? apiError(out.text) : out.text
    },
  }
}

export function getTaskStatusApiTool(root: string): { tool: ToolDef; execute: ToolExecutor } {
  return {
    tool: {
      name: GET_TASK_STATUS_TOOL,
      description: GET_TASK_STATUS_DEFINITION.description,
      input_schema: GET_TASK_STATUS_DEFINITION.inputSchema as unknown as ToolDef['input_schema'],
    },
    execute: async (_name, input) => {
      const out = getTaskStatus(input, root)
      return out.isError ? apiError(out.text) : out.text
    },
  }
}

/** Chat por API (OpenRouter): `run_readonly` como herramienta nativa; misma validación y ejecución que el servidor MCP. */
export function runReadonlyApiTool(root: string): { tool: ToolDef; execute: ToolExecutor } {
  const definition = readonlyToolDefinition()
  return {
    tool: {
      name: RUN_READONLY_TOOL,
      description: definition.description,
      input_schema: definition.inputSchema as unknown as ToolDef['input_schema'],
    },
    execute: async (_name, input) => {
      const out = await runReadonly(input, root)
      return out.isError ? apiError(out.text) : out.text
    },
  }
}

export function lessonProposalFromStep(step: ExecutorStepEvent): LessonProposal | null {
  if (step.type !== 'tool_use' || step.label !== PROPOSE_LESSON_STEP_LABEL) return null
  const parsed = parseJson(z.unknown(), step.detail ?? '')
  return parsed.ok
    ? parseProposeLessonArgs(parsed.data)
    : { ok: false, error: toolText(proposeLessonText, 'invalid JSON') }
}

export function proposeLessonApiTool(onProposal: (proposal: LessonProposal) => void): {
  tool: ToolDef
  execute: ToolExecutor
} {
  return {
    tool: {
      name: PROPOSE_LESSON_TOOL,
      description: PROPOSE_LESSON_DESCRIPTION,
      input_schema: PROPOSE_LESSON_SCHEMA as unknown as ToolDef['input_schema'],
    },
    execute: async (_name, input) => {
      const parsed = parseProposeLessonArgs(input)
      onProposal(parsed)
      return parsed.ok ? PROPOSE_LESSON_RESPONSE : apiError(parsed.error)
    },
  }
}

export function escapeReportFromStep(step: ExecutorStepEvent): EscapeReport | null {
  if (step.type !== 'tool_use' || step.label !== REPORT_ESCAPE_STEP_LABEL) return null
  const parsed = parseJson(z.unknown(), step.detail ?? '')
  return parsed.ok
    ? parseReportEscapeArgs(parsed.data)
    : { ok: false, error: toolText(reportEscapeText, 'invalid JSON') }
}

export function reportEscapeApiTool(onReport: (report: EscapeReport) => void): {
  tool: ToolDef
  execute: ToolExecutor
} {
  return {
    tool: {
      name: REPORT_ESCAPE_TOOL,
      description: REPORT_ESCAPE_DESCRIPTION,
      input_schema: REPORT_ESCAPE_SCHEMA as unknown as ToolDef['input_schema'],
    },
    execute: async (_name, input) => {
      const parsed = parseReportEscapeArgs(input)
      onReport(parsed)
      return parsed.ok ? REPORT_ESCAPE_RESPONSE : apiError(parsed.error)
    },
  }
}

export function openInDevApiTool(onOpen: () => void): { tool: ToolDef; execute: ToolExecutor } {
  return {
    tool: {
      name: OPEN_IN_DEV_TOOL,
      description: OPEN_IN_DEV_DESCRIPTION,
      input_schema: OPEN_IN_DEV_SCHEMA,
    },
    execute: async () => {
      onOpen()
      return OPEN_IN_DEV_RESPONSE
    },
  }
}

export const RUN_TASK_STEP_LABEL = `mcp__${MCP_SERVER_NAME}__${RUN_TASK_TOOL}`
export function runTaskProposalFromStep(step: ExecutorStepEvent): RunTaskProposal | null {
  if (step.type !== 'tool_use' || step.label !== RUN_TASK_STEP_LABEL) return null
  const parsed = parseJson(z.unknown(), step.detail ?? '')
  return parsed.ok
    ? parseRunTaskArgs(parsed.data)
    : { ok: false, error: 'run_task arguments were not valid JSON' }
}
export function runTaskApiTool(onProposal: (proposal: RunTaskProposal) => void): {
  tool: ToolDef
  execute: ToolExecutor
} {
  return {
    tool: {
      name: RUN_TASK_TOOL,
      description: RUN_TASK_DESCRIPTION,
      input_schema: RUN_TASK_SCHEMA as unknown as ToolDef['input_schema'],
    },
    execute: async (_name, input) => {
      const parsed = parseRunTaskArgs(input)
      onProposal(parsed)
      return parsed.ok ? RUN_TASK_RESPONSE : apiError(parsed.error)
    },
  }
}

export const MESSAGE_SESSION_STEP_LABEL = `mcp__${MCP_SERVER_NAME}__${MESSAGE_SESSION_TOOL}`
export function messageSessionProposalFromStep(
  step: ExecutorStepEvent,
): SessionMessageProposal | null {
  if (step.type !== 'tool_use' || step.label !== MESSAGE_SESSION_STEP_LABEL) return null
  const parsed = parseJson(z.unknown(), step.detail ?? '')
  return parsed.ok
    ? parseMessageSessionArgs(parsed.data)
    : { ok: false, error: 'message_session arguments were not valid JSON' }
}
export function messageSessionApiTool(onProposal: (proposal: SessionMessageProposal) => void): {
  tool: ToolDef
  execute: ToolExecutor
} {
  return {
    tool: {
      name: MESSAGE_SESSION_TOOL,
      description: MESSAGE_SESSION_DESCRIPTION,
      input_schema: MESSAGE_SESSION_SCHEMA as unknown as ToolDef['input_schema'],
    },
    execute: async (_name, input) => {
      const parsed = parseMessageSessionArgs(input)
      onProposal(parsed)
      return parsed.ok ? MESSAGE_SESSION_RESPONSE : apiError(parsed.error)
    },
  }
}

export function runInTerminalApiTool(
  project: string,
  root: string,
): { tool: ToolDef; execute: ToolExecutor } {
  return {
    tool: {
      name: RUN_IN_TERMINAL_DEFINITION.name,
      description: RUN_IN_TERMINAL_DEFINITION.description,
      input_schema: RUN_IN_TERMINAL_DEFINITION.inputSchema,
    },
    execute: async (_name, input) => {
      const args = parseTerminalCommand(input)
      if (!args.ok) return apiError(args.error)
      try {
        return await describeDevStart(await startDevProcess(project, root, args.data, 'agent'))
      } catch (error) {
        return apiError(error instanceof Error ? error.message : String(error))
      }
    },
  }
}

export function previewApiTools(
  session: PreviewSession,
  previewExternal?: boolean,
): { tool: ToolDef; execute: ToolExecutor }[] {
  return previewToolDefinitions(previewExternal).map((definition) => ({
    tool: {
      name: definition.name,
      description: definition.description,
      input_schema: { ...definition.inputSchema, type: 'object' },
    },
    execute: async (name, input) => {
      const result = await session.call(name, input)
      const text = result.content
        .filter((part) => part.type === 'text')
        .map((part) => ('text' in part ? part.text : ''))
        .join('\n')
      return result.isError ? apiError(text) : text
    },
  }))
}
