import type { TurnPolicy } from '../agent-policy/turn-policy.ts'
import { check, parseJson, z } from '../boundary/index.ts'
import { render } from '../prompts/render.ts'
import verifyWebBeforeFinish from '../prompts/shared/verify-web-before-finish.md' with {
  type: 'text',
}
import { toolText } from '../prompts/tool-text.ts'
import approveActionText from '../prompts/tools/approve_action.md' with { type: 'text' }
import createTaskText from '../prompts/tools/create_task.md' with { type: 'text' }
import mcpText from '../prompts/tools/mcp.md' with { type: 'text' }
import messageSessionText from '../prompts/tools/message_session.md' with { type: 'text' }
import openInDevText from '../prompts/tools/open_in_dev.md' with { type: 'text' }
import proposeLessonText from '../prompts/tools/propose_lesson.md' with { type: 'text' }
import reportEscapeText from '../prompts/tools/report_escape.md' with { type: 'text' }
import runTaskText from '../prompts/tools/run_task.md' with { type: 'text' }
import verifyWebText from '../prompts/tools/verify_web.md' with { type: 'text' }
import { ensureGitForEmptyProject } from '../run/auto-git-init.ts'
import { TASK_CAPABILITIES, type TaskCapability } from '../run/executors/task-engines.ts'
import { unprovableCriterion } from '../run/proof-kinds.ts'
import { type Criterion, parseCriterion } from '../tasks/schema.ts'
import { CHECK_RESULT_DEFINITION, CHECK_RESULT_TOOL, checkResult } from './check-result.ts'
import {
  RUN_IN_TERMINAL_DEFINITION,
  RUN_IN_TERMINAL_TOOL,
  runInTerminal,
} from './run-in-terminal.ts'
import { VERIFY_PROJECT_DEFINITION, VERIFY_PROJECT_TOOL, verifyProject } from './verify-project.ts'

/**
 * src/mcp/server.ts — AT.20
 *
 * Servidor MCP stdio de OrchestOS (JSON-RPC 2.0 delimitado por líneas), sin SDK.
 * Herramientas (AT.21: se ofrecen por herramienta, `tools/list` solo lista las pedidas):
 *  - `create_task`: valida la propuesta y comprueba que los roles del proyecto permitan crearla.
 *  - `run_readonly`: shell de solo lectura (git/ls/rg) en la raíz del proyecto (`readonly.ts`).
 *  - `list_tasks` / `get_task_status`: consultan tareas y runs del proyecto, solo lectura.
 *
 * Uso: `bun src/mcp/server.ts --tools create_task,run_readonly --root <abs>`.
 */

import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ApprovalMode } from '../run/approvals.ts'
import { verifyWeb } from '../verify/web.ts'
import { PREVIEW_TOOLS, PreviewSession, previewToolDefinitions } from './preview.ts'
import { RUN_READONLY_TOOL, readonlyToolDefinition, runReadonly } from './readonly.ts'
import { SEARCH_MEMORY_TOOL, searchMemory } from './search-memory.ts'
import {
  GET_TASK_STATUS_DEFINITION,
  GET_TASK_STATUS_TOOL,
  getTaskStatus,
  LIST_TASKS_DEFINITION,
  LIST_TASKS_TOOL,
  listTasks,
} from './task-status.ts'

export const MCP_SERVER_NAME = 'orchestos'
export const APPROVE_ACTION_TOOL = 'approve_action'
export const APPROVE_ACTION_SCHEMA = {
  type: 'object',
  properties: {
    tool_name: { type: 'string' },
    input: { type: 'object' },
    tool_use_id: { type: 'string' },
  },
  required: ['tool_name', 'input'],
} as const
export const CREATE_TASK_TOOL = 'create_task'
export function createTaskResponse(taskApproval: TurnPolicy['taskApproval']): string {
  return toolText(
    createTaskText,
    taskApproval === 'user' ? 'response user approval' : 'response automatic',
  )
}

export function createTaskDescription(taskApproval: TurnPolicy['taskApproval']): string {
  return toolText(createTaskText, 'description', {
    approval: toolText(
      createTaskText,
      taskApproval === 'user' ? 'user approval' : 'automatic approval',
    ),
  })
}

export function taskNotCreated(reason: string): string {
  return toolText(createTaskText, 'blocked', { reason })
}

export const RUN_TASK_TOOL = 'run_task'
export const RUN_TASK_DESCRIPTION = toolText(runTaskText, 'description')
export const RUN_TASK_RESPONSE = toolText(runTaskText, 'response')
export const RUN_TASK_SCHEMA = {
  type: 'object',
  properties: {
    task_id: { type: 'string', minLength: 1, maxLength: 100 },
    cause: { type: 'string', minLength: 1, maxLength: 1000 },
    new_method: { type: 'string', minLength: 1, maxLength: 1000 },
    accept_work: { type: 'boolean' },
  },
  required: ['task_id'],
  additionalProperties: false,
} as const
export type RunTaskProposal =
  | { ok: true; task_id: string; cause?: string; new_method?: string; accept_work?: boolean }
  | { ok: false; error: string }
export function parseRunTaskArgs(input: unknown): RunTaskProposal {
  const diagnosis = z.string().trim().min(1).max(1000).optional()
  const parsed = check(
    z
      .object({
        task_id: z.string().trim().min(1).max(100),
        cause: diagnosis,
        new_method: diagnosis,
        accept_work: z.boolean().optional(),
      })
      .strict(),
    input,
  )
  return parsed.ok ? { ok: true, ...parsed.data } : { ok: false, error: parsed.error }
}

export const OPEN_IN_DEV_TOOL = 'open_in_dev'
export const OPEN_IN_DEV_DESCRIPTION = toolText(openInDevText, 'description')
export const OPEN_IN_DEV_RESPONSE = toolText(openInDevText, 'response')
export const OPEN_IN_DEV_SCHEMA = {
  type: 'object',
  properties: {},
  additionalProperties: false,
} as const

export const PROPOSE_LESSON_TOOL = 'propose_lesson'
export const PROPOSE_LESSON_DESCRIPTION = toolText(proposeLessonText, 'description')
export const PROPOSE_LESSON_RESPONSE = toolText(proposeLessonText, 'response')
export const PROPOSE_LESSON_SCHEMA = {
  type: 'object',
  properties: {
    trigger: { type: 'string', maxLength: 500 },
    action: { type: 'string', maxLength: 500 },
    why: { type: 'string', maxLength: 1000 },
  },
  required: ['trigger', 'action', 'why'],
  additionalProperties: false,
} as const

export type LessonProposal =
  | { ok: true; trigger: string; action: string; why: string }
  | { ok: false; error: string }

export function parseProposeLessonArgs(input: unknown): LessonProposal {
  const parsed = check(
    z
      .object({
        trigger: z.string().trim().min(1).max(500),
        action: z.string().trim().min(1).max(500),
        why: z.string().trim().min(1).max(1000),
      })
      .strict(),
    input,
  )
  return parsed.ok ? { ok: true, ...parsed.data } : { ok: false, error: parsed.error }
}

export const REPORT_ESCAPE_TOOL = 'report_escape'
export const REPORT_ESCAPE_DESCRIPTION = toolText(reportEscapeText, 'description')
export const REPORT_ESCAPE_RESPONSE = toolText(reportEscapeText, 'response')
const scenarioText = { type: 'string', minLength: 1 }
const scenarioCount = { type: 'integer', minimum: 1 }
function scenarioStep(action: string, fields: Record<string, object>, optional: string[] = []) {
  return {
    type: 'object',
    properties: {
      action: { type: 'string', enum: [action] },
      ...fields,
      ...Object.fromEntries(optional.map((name) => [name, scenarioText])),
    },
    required: ['action', ...Object.keys(fields)],
    additionalProperties: false,
  }
}
export const REPORT_ESCAPE_SCHEMA = {
  type: 'object',
  properties: {
    task_id: { type: 'string', minLength: 1, maxLength: 100 },
    note: { type: 'string', minLength: 1, maxLength: 1000 },
    scenario: {
      type: 'object',
      properties: {
        title: { type: 'string', minLength: 1 },
        quote: { type: 'string' },
        width: { type: 'integer', enum: [390, 1280] },
        steps: {
          type: 'array',
          maxItems: 8,
          items: {
            anyOf: [
              scenarioStep('goto', { path: scenarioText }),
              scenarioStep('click', { text: scenarioText }),
              scenarioStep('click', { role: scenarioText, name: scenarioText }),
              scenarioStep('fill', { label: scenarioText, value: { type: 'string' } }),
              scenarioStep('press', { key: scenarioText }),
              scenarioStep('expect', { text: scenarioText }),
              scenarioStep('expect', { role: scenarioText, name: scenarioText }),
              scenarioStep('expect', { url: scenarioText }),
              scenarioStep('expect', { count: scenarioCount, text: scenarioText }),
              scenarioStep('expect', { count: scenarioCount, role: scenarioText }, ['name']),
            ],
          },
        },
      },
      required: ['title', 'quote', 'steps'],
      additionalProperties: false,
    },
  },
  required: ['task_id', 'note'],
  additionalProperties: false,
} as const
export type EscapeReport =
  | { ok: true; task_id: string; note: string; scenario?: unknown }
  | { ok: false; error: string }
export function parseReportEscapeArgs(input: unknown): EscapeReport {
  const parsed = check(
    z
      .object({
        task_id: z.string().trim().min(1).max(100),
        note: z.string().trim().min(1).max(1000),
        // Se valida al registrar: un escenario malo nunca pierde la queja.
        scenario: z.unknown().optional(),
      })
      .strict(),
    input,
  )
  return parsed.ok ? { ok: true, ...parsed.data } : { ok: false, error: parsed.error }
}

export const MESSAGE_SESSION_TOOL = 'message_session'
export const MESSAGE_SESSION_DESCRIPTION = toolText(messageSessionText, 'description')
export const MESSAGE_SESSION_RESPONSE = toolText(messageSessionText, 'response')
export const MESSAGE_SESSION_SCHEMA = {
  type: 'object',
  properties: {
    session_id: { type: 'string', minLength: 1, maxLength: 100 },
    content: { type: 'string', minLength: 1, maxLength: 4000 },
  },
  required: ['session_id', 'content'],
  additionalProperties: false,
} as const
export type SessionMessageProposal =
  | { ok: true; session_id: string; content: string }
  | { ok: false; error: string }
export function parseMessageSessionArgs(input: unknown): SessionMessageProposal {
  const parsed = check(
    z
      .object({
        session_id: z.string().trim().min(1).max(100),
        content: z.string().trim().min(1).max(4000),
      })
      .strict(),
    input,
  )
  return parsed.ok ? { ok: true, ...parsed.data } : { ok: false, error: parsed.error }
}

export interface CreateTaskArgs {
  title: string
  description: string
  outputs: string[]
  acceptance_criteria?: Criterion[]
  level?: 'mechanical' | 'judgment'
  needs?: TaskCapability[]
}

const createTaskNeeds = z.array(z.enum(TASK_CAPABILITIES)).optional()

export const CREATE_TASK_SCHEMA = {
  type: 'object',
  properties: {
    level: {
      type: 'string',
      enum: ['mechanical', 'judgment'],
      description:
        'mechanical: a bounded, fully specified change. judgment: needs design decisions, debugging or rigor. Defaults to mechanical. You choose the level, never the model.',
    },
    needs: {
      type: 'array',
      items: { enum: TASK_CAPABILITIES },
      description:
        'Capabilities the executor must have. image_generation: the task must create new raster images (photos, illustrations); not code, SVG or CSS. OrchestOS routes it to an agent that can.',
    },
    title: { type: 'string', description: 'Short task title.' },
    description: {
      type: 'string',
      description: 'What the task must build or change, self-contained.',
    },
    outputs: {
      type: 'array',
      items: { type: 'string' },
      description:
        'Files you expect the task to create or modify (a guide, not an exhaustive list; the agent may touch others). Relative paths, no globs.',
    },
    acceptance_criteria: {
      type: 'array',
      items: {
        anyOf: [
          { type: 'string' },
          {
            type: 'object',
            properties: {
              kind: {
                type: 'string',
                enum: ['file', 'command', 'http', 'dom', 'visual', 'judgment'],
              },
              text: { type: 'string', description: 'What the user reads.' },
              path: { type: 'string', description: 'file/http/dom: relative path or route.' },
              contains: { type: 'string', description: 'file/http/dom: literal text expected.' },
              cmd: { type: 'string', description: 'command: command to run in the project.' },
              expect_exit: { type: 'integer', description: 'command: exit code, default 0.' },
              status: { type: 'integer', description: 'http: status code, default 200.' },
              selector: { type: 'string', description: 'dom: CSS selector on the served page.' },
              width: { type: 'integer', enum: [390, 1280], description: 'dom: viewport width.' },
            },
            required: ['kind', 'text'],
            additionalProperties: false,
          },
        ],
      },
      description:
        'Include at least one whenever the result can be checked; without any the task still runs, but it ends as not reviewed. Give each criterion its proof: `file` (path and optional text), `command` (exit code), `http` (route of the served site), `dom` (selector on the served page), `visual` (judged on screenshots), `judgment` (only what none of these can show). Plain strings count as `judgment`. On every served page, code already checks console errors and horizontal overflow at 390 and 1280px: never write criteria for them.',
    },
  },
  required: ['title', 'description', 'outputs'],
  additionalProperties: false,
} as const

/** Devuelve los argumentos normalizados o el motivo por el que son inválidos. */
export function parseCreateTaskArgs(
  input: unknown,
  root?: string,
): { ok: true; args: CreateTaskArgs } | { ok: false; error: string } {
  if (!input || typeof input !== 'object' || Array.isArray(input))
    return { ok: false, error: toolText(createTaskText, 'arguments object') }
  const { title, description, outputs, acceptance_criteria, level, needs } = input as Record<
    string,
    unknown
  >
  if (level !== undefined && level !== 'mechanical' && level !== 'judgment')
    return { ok: false, error: toolText(createTaskText, 'level') }
  const parsedNeeds = check(createTaskNeeds, needs)
  if (!parsedNeeds.ok) return { ok: false, error: `needs: ${parsedNeeds.error}` }
  if (typeof title !== 'string' || !title.trim())
    return { ok: false, error: toolText(createTaskText, 'title') }
  if (typeof description !== 'string' || !description.trim())
    return { ok: false, error: toolText(createTaskText, 'task description') }
  if (!Array.isArray(outputs) || outputs.some((o) => typeof o !== 'string'))
    return { ok: false, error: toolText(createTaskText, 'outputs type') }
  const clean = outputs.map((o: string) => o.trim()).filter(Boolean)
  if (clean.length === 0) return { ok: false, error: toolText(createTaskText, 'outputs empty') }
  for (const path of clean) {
    if (path.startsWith('/') || path.split(/[\\/]/).includes('..'))
      return { ok: false, error: toolText(createTaskText, 'outputs path', { path }) }
  }
  let criteria: Criterion[] | undefined
  if (acceptance_criteria !== undefined) {
    if (!Array.isArray(acceptance_criteria))
      return {
        ok: false,
        error: toolText(createTaskText, 'acceptance criteria', { reason: 'must be an array' }),
      }
    const parsed: Criterion[] = []
    for (const [index, item] of acceptance_criteria.entries()) {
      const result = parseCriterion(item)
      if (!result.ok)
        return {
          ok: false,
          error: toolText(createTaskText, 'acceptance criteria', {
            reason: `[${index}] ${result.error}`,
          }),
        }
      parsed.push(result.criterion)
    }
    const unprovable = root ? unprovableCriterion(root, parsed) : null
    if (unprovable)
      return {
        ok: false,
        error: toolText(createTaskText, 'acceptance criteria', { reason: unprovable }),
      }
    if (parsed.length > 0) criteria = parsed
  }
  return {
    ok: true,
    args: {
      title: title.trim(),
      description: description.trim(),
      outputs: clean,
      ...(criteria ? { acceptance_criteria: criteria } : {}),
      ...(level !== undefined ? { level } : {}),
      ...(parsedNeeds.data !== undefined ? { needs: parsedNeeds.data } : {}),
    },
  }
}

export interface McpServerOptions {
  /** Herramientas que expone `tools/list` y acepta `tools/call`. */
  tools: string[]
  /** Raíz absoluta del proyecto (cwd y frontera de `run_readonly`). */
  root: string
  dashboardPort?: number
  project?: string
  session?: string
  previewDir?: string
  previewOwnerPort?: number
  previewSessionId?: string
  previewSession?: PreviewSession
  previewBuild?: boolean
  verifyWeb?: typeof verifyWeb
  approvalRun?: string
  approvalMode?: ApprovalMode
  taskApproval?: TurnPolicy['taskApproval']
  previewExternal?: boolean
}

type JsonRpcId = string | number | null

interface JsonRpcRequest {
  jsonrpc?: string
  id?: JsonRpcId
  method?: string
  params?: any
}

/** Responde a un mensaje JSON-RPC; `null` para notificaciones (sin respuesta). */
export async function handleMcpMessage(
  message: JsonRpcRequest,
  options: McpServerOptions = { tools: [CREATE_TASK_TOOL], root: process.cwd() },
): Promise<object | null> {
  const id = message.id
  if (id === undefined || id === null) return null
  const result = (value: object) => ({ jsonrpc: '2.0', id, result: value })
  const failure = (code: number, text: string) => ({
    jsonrpc: '2.0',
    id,
    error: { code, message: text },
  })
  switch (message.method) {
    case 'initialize':
      return result({
        protocolVersion: message.params?.protocolVersion ?? '2024-11-05',
        capabilities: { tools: {} },
        serverInfo: { name: MCP_SERVER_NAME, version: '1.0.0' },
      })
    case 'ping':
      return result({})
    case 'tools/list':
      return result({
        tools: [
          ...(options.tools.includes(RUN_IN_TERMINAL_TOOL) ? [RUN_IN_TERMINAL_DEFINITION] : []),
          ...(options.tools.includes(VERIFY_PROJECT_TOOL) ? [VERIFY_PROJECT_DEFINITION] : []),
          ...(options.tools.includes(CHECK_RESULT_TOOL) ? [CHECK_RESULT_DEFINITION] : []),
          ...(options.tools.includes(APPROVE_ACTION_TOOL)
            ? [
                {
                  name: APPROVE_ACTION_TOOL,
                  description: toolText(approveActionText, 'description'),
                  inputSchema: APPROVE_ACTION_SCHEMA,
                },
              ]
            : []),
          ...(options.tools.includes(CREATE_TASK_TOOL)
            ? [
                {
                  name: CREATE_TASK_TOOL,
                  description: createTaskDescription(options.taskApproval ?? 'auto'),
                  inputSchema: CREATE_TASK_SCHEMA,
                },
              ]
            : []),
          ...(options.tools.includes(OPEN_IN_DEV_TOOL)
            ? [
                {
                  name: OPEN_IN_DEV_TOOL,
                  description: OPEN_IN_DEV_DESCRIPTION,
                  inputSchema: OPEN_IN_DEV_SCHEMA,
                },
              ]
            : []),
          ...(options.tools.includes(PROPOSE_LESSON_TOOL)
            ? [
                {
                  name: PROPOSE_LESSON_TOOL,
                  description: PROPOSE_LESSON_DESCRIPTION,
                  inputSchema: PROPOSE_LESSON_SCHEMA,
                },
              ]
            : []),
          ...(options.tools.includes(REPORT_ESCAPE_TOOL)
            ? [
                {
                  name: REPORT_ESCAPE_TOOL,
                  description: REPORT_ESCAPE_DESCRIPTION,
                  inputSchema: REPORT_ESCAPE_SCHEMA,
                },
              ]
            : []),
          ...(options.tools.includes(RUN_TASK_TOOL)
            ? [
                {
                  name: RUN_TASK_TOOL,
                  description: RUN_TASK_DESCRIPTION,
                  inputSchema: RUN_TASK_SCHEMA,
                },
              ]
            : []),
          ...(options.tools.includes(MESSAGE_SESSION_TOOL)
            ? [
                {
                  name: MESSAGE_SESSION_TOOL,
                  description: MESSAGE_SESSION_DESCRIPTION,
                  inputSchema: MESSAGE_SESSION_SCHEMA,
                },
              ]
            : []),
          ...(options.tools.includes(RUN_READONLY_TOOL)
            ? [
                {
                  name: RUN_READONLY_TOOL,
                  ...readonlyToolDefinition(),
                },
              ]
            : []),
          ...(options.tools.includes(LIST_TASKS_TOOL)
            ? [{ name: LIST_TASKS_TOOL, ...LIST_TASKS_DEFINITION }]
            : []),
          ...(options.tools.includes(GET_TASK_STATUS_TOOL)
            ? [{ name: GET_TASK_STATUS_TOOL, ...GET_TASK_STATUS_DEFINITION }]
            : []),
          ...(options.tools.includes(SEARCH_MEMORY_TOOL.name)
            ? [
                {
                  name: SEARCH_MEMORY_TOOL.name,
                  description: SEARCH_MEMORY_TOOL.description,
                  inputSchema: { ...SEARCH_MEMORY_TOOL.input_schema, additionalProperties: false },
                },
              ]
            : []),
          ...(options.previewDir
            ? previewToolDefinitions(options.previewExternal).filter((tool) =>
                options.tools.includes(tool.name),
              )
            : []),
          ...(options.previewDir && options.tools.includes('verify_web')
            ? [
                {
                  name: 'verify_web',
                  description: toolText(verifyWebText, 'description', {
                    instruction: render(verifyWebBeforeFinish.trim(), {
                      call: 'Call it',
                      completion: 'finishing a web task.',
                    }),
                  }),
                  inputSchema: { type: 'object', properties: {}, additionalProperties: false },
                },
              ]
            : []),
        ],
      })
    case 'tools/call': {
      const name = message.params?.name
      const text = (value: string, isError: boolean) =>
        result({ content: [{ type: 'text', text: value }], isError })
      if (typeof name !== 'string' || !options.tools.includes(name))
        return failure(-32602, toolText(mcpText, 'unknown tool', { name: String(name) }))
      if (name === 'verify_web') {
        if (!options.previewDir)
          return failure(-32602, toolText(mcpText, 'unknown tool', { name: String(name) }))
        const args = check(z.object({}).strict(), message.params?.arguments ?? {})
        if (!args.ok) return text(args.error, true)
        const outDir = join(
          options.previewDir,
          'verify',
          new Date().toISOString().replace(/:/g, '-'),
        )
        const out = await (options.verifyWeb ?? verifyWeb)({
          root: options.root,
          outDir,
          build: true,
        })
        const files = existsSync(outDir) ? readdirSync(outDir).sort() : []
        const shots = [390, 1280].flatMap((width) => {
          const shot = files.find((file) => new RegExp(`^${width}-\\d+\\.png$`).test(file))
          return shot
            ? [
                {
                  type: 'image' as const,
                  data: readFileSync(join(outDir, shot)).toString('base64'),
                  mimeType: 'image/png',
                },
              ]
            : []
        })
        return result({
          content: [{ type: 'text', text: out.text }, ...shots],
          isError: out.exitCode === 1,
        })
      }
      if (PREVIEW_TOOLS.some((tool) => tool === name)) {
        if (!options.previewDir)
          return failure(-32602, toolText(mcpText, 'unknown tool', { name: String(name) }))
        options.previewSession ??= new PreviewSession(options.previewDir, undefined, {
          root: options.root,
          task: options.tools.includes('verify_web'),
          build: options.previewBuild || options.tools.includes('verify_web'),
          ownerPort: options.previewOwnerPort,
          session: options.previewSessionId,
        })
        return result(await options.previewSession.call(name, message.params?.arguments))
      }
      if (name === APPROVE_ACTION_TOOL) {
        const args = message.params?.arguments
        if (
          !options.approvalMode ||
          !args ||
          typeof args.tool_name !== 'string' ||
          !args.input ||
          typeof args.input !== 'object' ||
          Array.isArray(args.input)
        )
          return text(
            JSON.stringify({ behavior: 'deny', message: toolText(approveActionText, 'rejected') }),
            false,
          )
        const [{ approvalAdapterFor, decideApproval }, { claudeApprovalRequest }] =
          await Promise.all([
            import('../run/approvals.ts'),
            import('../run/executors/claude-approval.ts'),
          ])
        const request = claudeApprovalRequest(args, options.root)
        const approved = options.approvalRun
          ? (await approvalAdapterFor(options.approvalRun, options.approvalMode).requestApproval(
              request,
            )) === 'approve'
          : decideApproval(options.approvalMode, request, new Set()) === 'auto-approve'
        return text(
          JSON.stringify(
            approved
              ? { behavior: 'allow', updatedInput: args.input }
              : {
                  behavior: 'deny',
                  message: toolText(
                    approveActionText,
                    options.approvalRun ? 'rejected' : 'no approval channel',
                  ),
                },
          ),
          false,
        )
      }
      if (name === RUN_READONLY_TOOL) {
        const out = await runReadonly(message.params?.arguments, options.root)
        return text(out.text, out.isError)
      }
      if (name === LIST_TASKS_TOOL) {
        const out = listTasks(message.params?.arguments, options.root)
        return text(out.text, out.isError)
      }
      if (name === GET_TASK_STATUS_TOOL) {
        const out = getTaskStatus(message.params?.arguments, options.root)
        return text(out.text, out.isError)
      }
      if (name === SEARCH_MEMORY_TOOL.name) {
        const out = searchMemory(message.params?.arguments, options.project)
        return text(out.text, out.isError)
      }
      if (name === CHECK_RESULT_TOOL) {
        const out = await checkResult(
          message.params?.arguments,
          options.dashboardPort,
          options.project,
          options.session,
        )
        return text(out.text, out.isError)
      }
      if (name === VERIFY_PROJECT_TOOL) {
        const out = await verifyProject(
          message.params?.arguments,
          options.dashboardPort,
          options.project,
          options.session,
        )
        return text(out.text, out.isError)
      }
      if (name === RUN_IN_TERMINAL_TOOL) {
        const out = await runInTerminal(
          message.params?.arguments,
          options.dashboardPort,
          options.project,
        )
        return text(out.text, out.isError)
      }
      if (name === RUN_TASK_TOOL) {
        const parsed = parseRunTaskArgs(message.params?.arguments)
        return parsed.ok ? text(RUN_TASK_RESPONSE, false) : text(parsed.error, true)
      }
      if (name === MESSAGE_SESSION_TOOL) {
        const parsed = parseMessageSessionArgs(message.params?.arguments)
        return parsed.ok ? text(MESSAGE_SESSION_RESPONSE, false) : text(parsed.error, true)
      }
      if (name === OPEN_IN_DEV_TOOL) return text(OPEN_IN_DEV_RESPONSE, false)
      if (name === PROPOSE_LESSON_TOOL) {
        const parsed = parseProposeLessonArgs(message.params?.arguments)
        return parsed.ok ? text(PROPOSE_LESSON_RESPONSE, false) : text(parsed.error, true)
      }
      if (name === REPORT_ESCAPE_TOOL) {
        const parsed = parseReportEscapeArgs(message.params?.arguments)
        return parsed.ok ? text(REPORT_ESCAPE_RESPONSE, false) : text(parsed.error, true)
      }
      const parsed = parseCreateTaskArgs(message.params?.arguments, options.root)
      if (!parsed.ok) return text(parsed.error, true)
      const { loadOrcheConfig, primeCliHealth, taskCreationBlocker } = await import(
        '../config/load.ts'
      )
      if (!loadOrcheConfig(options.root).roles.executor) await primeCliHealth()
      const blocker = taskCreationBlocker(loadOrcheConfig(options.root), parsed.args.outputs, {
        isGitRepo: ensureGitForEmptyProject(options.root),
      })
      return blocker
        ? text(taskNotCreated(blocker), true)
        : text(createTaskResponse(options.taskApproval ?? 'auto'), false)
    }
    default:
      return failure(
        -32601,
        toolText(mcpText, 'method not found', { method: String(message.method) }),
      )
  }
}

export async function runMcpServer(
  options: McpServerOptions,
  input: AsyncIterable<Uint8Array | string> = process.stdin,
  write: (line: string) => void = (line) => process.stdout.write(line),
): Promise<void> {
  const decoder = new TextDecoder()
  let buffer = ''
  const flush = async (line: string) => {
    if (!line.trim()) return
    const parsed = parseJson(z.unknown(), line)
    if (!parsed.ok) {
      write(
        `${JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } })}\n`,
      )
      return
    }
    const message = check(z.object({}).passthrough(), parsed.data)
    if (!message.ok) {
      write(
        `${JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid Request' } })}\n`,
      )
      return
    }
    const response = await handleMcpMessage(message.data as JsonRpcRequest, options)
    if (response) write(`${JSON.stringify(response)}\n`)
  }
  try {
    for await (const chunk of input) {
      buffer += typeof chunk === 'string' ? chunk : decoder.decode(chunk, { stream: true })
      let newline = buffer.indexOf('\n')
      while (newline >= 0) {
        await flush(buffer.slice(0, newline))
        buffer = buffer.slice(newline + 1)
        newline = buffer.indexOf('\n')
      }
    }
    await flush(buffer)
  } finally {
    await options.previewSession?.close()
  }
}

/** `--tools a,b --root <abs>` → opciones; sin `--tools` solo `create_task`. */
export function parseServerArgs(argv: string[]): McpServerOptions {
  const value = (flag: string) => {
    const at = argv.indexOf(flag)
    return at >= 0 ? argv[at + 1] : undefined
  }
  const tools = (value('--tools') ?? CREATE_TASK_TOOL).split(',').filter(Boolean)
  const mode = value('--approval-mode')
  const taskApproval = value('--task-approval')
  return {
    tools,
    root: value('--root') ?? process.cwd(),
    previewDir: value('--preview-dir'),
    previewOwnerPort: Number(value('--preview-owner')) || undefined,
    previewSessionId: value('--preview-session'),
    dashboardPort: value('--dashboard-port') ? Number(value('--dashboard-port')) : undefined,
    project: value('--project'),
    session: value('--session'),
    approvalRun: value('--approval-run'),
    taskApproval: taskApproval === 'user' || taskApproval === 'auto' ? taskApproval : undefined,
    previewExternal: value('--preview-external') === 'false' ? false : undefined,
    previewBuild: value('--preview-build') === 'true' ? true : undefined,
    approvalMode:
      mode === 'full' || mode === 'auto-edit' || mode === 'supervised' ? mode : undefined,
  }
}

if (import.meta.main) {
  await runMcpServer(parseServerArgs(process.argv.slice(2)))
}
