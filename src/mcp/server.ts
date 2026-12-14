import { check, parseJson, z } from '../boundary/index.ts'
import { ensureGitForEmptyProject } from '../run/auto-git-init.ts'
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
export const CREATE_TASK_RESPONSE =
  "Task proposal received. OrchestOS will attempt to create it and either request a run or hold it for the user's approval; you will not see the result in this turn. Do not tell the user it is done."

export const RUN_TASK_TOOL = 'run_task'
export const RUN_TASK_DESCRIPTION =
  'Start or restart a task of this project that is pending, failed or paused. OrchestOS launches it after your reply; you will not see the result in this turn.'
export const RUN_TASK_RESPONSE =
  'Run requested. OrchestOS starts the task after your reply; do not tell the user it already finished.'
export const RUN_TASK_SCHEMA = {
  type: 'object',
  properties: { task_id: { type: 'string', minLength: 1, maxLength: 100 } },
  required: ['task_id'],
  additionalProperties: false,
} as const
export type RunTaskProposal = { ok: true; task_id: string } | { ok: false; error: string }
export function parseRunTaskArgs(input: unknown): RunTaskProposal {
  const parsed = check(z.object({ task_id: z.string().trim().min(1).max(100) }).strict(), input)
  return parsed.ok ? { ok: true, ...parsed.data } : { ok: false, error: parsed.error }
}

export const OPEN_IN_DEV_TOOL = 'open_in_dev'
export const OPEN_IN_DEV_DESCRIPTION =
  'Offer the user a button to open Dev when they ask to create or modify project files. This tool does not change files or create tasks.'
export const OPEN_IN_DEV_RESPONSE = 'The response will offer an Open in Dev button.'
export const OPEN_IN_DEV_SCHEMA = {
  type: 'object',
  properties: {},
  additionalProperties: false,
} as const

export const PROPOSE_LESSON_TOOL = 'propose_lesson'
export const PROPOSE_LESSON_DESCRIPTION =
  'Propose a lesson OrchestOS should remember for future chats and tasks in this project. Call it when the user corrects you or a mistake and its fix become clear. The user approves it before it applies.'
export const PROPOSE_LESSON_RESPONSE =
  'Lesson proposed. The user reviews it in Instincts before it applies.'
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

export const MESSAGE_SESSION_TOOL = 'message_session'
export const MESSAGE_SESSION_DESCRIPTION =
  'Propose a message for another session of this project (listed under Sessions). The user approves it before it is delivered; it does not start a turn there.'
export const MESSAGE_SESSION_RESPONSE =
  'Message proposed. The user approves it before it reaches that session; you will not see a reply in this turn.'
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
  acceptance_criteria?: string[]
  level?: 'mechanical' | 'judgment'
}

export const CREATE_TASK_SCHEMA = {
  type: 'object',
  properties: {
    level: {
      type: 'string',
      enum: ['mechanical', 'judgment'],
      description:
        'mechanical: a bounded, fully specified change. judgment: needs design decisions, debugging or rigor. Defaults to mechanical. You choose the level, never the model.',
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
      items: { type: 'string' },
      description:
        'Only criteria the executor can check from inside the project: files, code, or build/test commands it runs; never screenshots, visual review in a browser, or manual checks. An independent LLM reviewer verifies these criteria when provided. Use them when automated checks do not cover the result.',
    },
  },
  required: ['title', 'description', 'outputs'],
  additionalProperties: false,
} as const

/** Devuelve los argumentos normalizados o el motivo por el que son inválidos. */
export function parseCreateTaskArgs(
  input: unknown,
): { ok: true; args: CreateTaskArgs } | { ok: false; error: string } {
  if (!input || typeof input !== 'object' || Array.isArray(input))
    return { ok: false, error: 'arguments must be an object' }
  const { title, description, outputs, acceptance_criteria, level } = input as Record<
    string,
    unknown
  >
  if (level !== undefined && level !== 'mechanical' && level !== 'judgment')
    return { ok: false, error: '`level` must be mechanical or judgment' }
  if (typeof title !== 'string' || !title.trim())
    return { ok: false, error: '`title` must be a non-empty string' }
  if (typeof description !== 'string' || !description.trim())
    return { ok: false, error: '`description` must be a non-empty string' }
  if (!Array.isArray(outputs) || outputs.some((o) => typeof o !== 'string'))
    return { ok: false, error: '`outputs` must be an array of strings' }
  const clean = outputs.map((o: string) => o.trim()).filter(Boolean)
  if (clean.length === 0) return { ok: false, error: '`outputs` must name at least one file' }
  for (const path of clean) {
    if (path.startsWith('/') || path.split(/[\\/]/).includes('..'))
      return { ok: false, error: `\`outputs\` path must be relative to the project: ${path}` }
  }
  let criteria: string[] | undefined
  if (acceptance_criteria !== undefined) {
    if (
      !Array.isArray(acceptance_criteria) ||
      acceptance_criteria.some((c) => typeof c !== 'string' || !c.trim())
    )
      return { ok: false, error: '`acceptance_criteria` must be an array of non-empty strings' }
    if (acceptance_criteria.length > 0) criteria = acceptance_criteria.map((c: string) => c.trim())
  }
  return {
    ok: true,
    args: {
      title: title.trim(),
      description: description.trim(),
      outputs: clean,
      ...(criteria ? { acceptance_criteria: criteria } : {}),
      ...(level !== undefined ? { level } : {}),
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
  previewSession?: PreviewSession
  verifyWeb?: typeof verifyWeb
  approvalRun?: string
  approvalMode?: ApprovalMode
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
          ...(options.tools.includes(APPROVE_ACTION_TOOL)
            ? [
                {
                  name: APPROVE_ACTION_TOOL,
                  description: 'Request approval in OrchestOS.',
                  inputSchema: APPROVE_ACTION_SCHEMA,
                },
              ]
            : []),
          ...(options.tools.includes(CREATE_TASK_TOOL)
            ? [
                {
                  name: CREATE_TASK_TOOL,
                  description:
                    'Propose a task for OrchestOS to build or modify files in this project. Call it when files must be created or changed; answer everything else directly.',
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
          ...(options.previewDir
            ? previewToolDefinitions().filter((tool) => options.tools.includes(tool.name))
            : []),
          ...(options.previewDir && options.tools.includes('verify_web')
            ? [
                {
                  name: 'verify_web',
                  description:
                    'Build, serve and open this web project at 390 and 1280 px; scrolls the whole page and reports broken images, console errors, broken links and horizontal overflow. Call it before finishing a web task.',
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
        return failure(-32602, `Unknown tool: ${name}`)
      if (name === 'verify_web') {
        if (!options.previewDir) return failure(-32602, `Unknown tool: ${name}`)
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
        if (!options.previewDir) return failure(-32602, `Unknown tool: ${name}`)
        options.previewSession ??= new PreviewSession(options.previewDir)
        return result(await options.previewSession.call(name, message.params?.arguments))
      }
      if (name === APPROVE_ACTION_TOOL) {
        const args = message.params?.arguments
        if (
          !options.approvalRun ||
          !options.approvalMode ||
          !args ||
          typeof args.tool_name !== 'string' ||
          !args.input ||
          typeof args.input !== 'object' ||
          Array.isArray(args.input)
        )
          return text(JSON.stringify({ behavior: 'deny', message: 'Rejected in OrchestOS' }), false)
        const [{ approvalAdapterFor }, { claudeApprovalRequest }] = await Promise.all([
          import('../run/approvals.ts'),
          import('../run/executors/claude-approval.ts'),
        ])
        const decision = await approvalAdapterFor(
          options.approvalRun,
          options.approvalMode,
        ).requestApproval(claudeApprovalRequest(args, options.root))
        return text(
          JSON.stringify(
            decision === 'approve'
              ? { behavior: 'allow', updatedInput: args.input }
              : { behavior: 'deny', message: 'Rejected in OrchestOS' },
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
      const parsed = parseCreateTaskArgs(message.params?.arguments)
      if (!parsed.ok) return text(parsed.error, true)
      const { loadOrcheConfig, primeCliHealth, taskCreationBlocker } = await import(
        '../config/load.ts'
      )
      if (!loadOrcheConfig(options.root).roles.executor) await primeCliHealth()
      const blocker = taskCreationBlocker(loadOrcheConfig(options.root), parsed.args.outputs, {
        isGitRepo: ensureGitForEmptyProject(options.root),
      })
      return blocker
        ? text(`Task not created: ${blocker}`, true)
        : text(CREATE_TASK_RESPONSE, false)
    }
    default:
      return failure(-32601, `Method not found: ${message.method}`)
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
  return {
    tools,
    root: value('--root') ?? process.cwd(),
    previewDir: value('--preview-dir'),
    dashboardPort: value('--dashboard-port') ? Number(value('--dashboard-port')) : undefined,
    project: value('--project'),
    session: value('--session'),
    approvalRun: value('--approval-run'),
    approvalMode:
      mode === 'full' || mode === 'auto-edit' || mode === 'supervised' ? mode : undefined,
  }
}

if (import.meta.main) {
  await runMcpServer(parseServerArgs(process.argv.slice(2)))
}
