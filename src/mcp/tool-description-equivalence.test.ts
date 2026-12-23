import { expect, test } from 'bun:test'
import { resolveTurnPolicy } from '../agent-policy/turn-policy.ts'
import {
  FETCH_URL_TOOL,
  READ_FILE_TOOL,
  READ_IDEAS_TOOL,
  READ_PLAN_TOOL,
  READ_TASKS_TOOL,
  SEARCH_MEMORY_TOOL,
} from '../providers/tool-call.ts'
import {
  createTaskApiTool,
  getTaskStatusApiTool,
  listTasksApiTool,
  messageSessionApiTool,
  orchestosMcpServerCommand,
  previewApiTools,
  proposeLessonApiTool,
  reportEscapeApiTool,
  runInTerminalApiTool,
  runReadonlyApiTool,
  runTaskApiTool,
} from './adapters.ts'
import { PREVIEW_TOOLS, PreviewSession } from './preview.ts'
import { readonlyPrograms } from './readonly.ts'
import { handleMcpMessage, parseServerArgs } from './server.ts'

function snapshot(tools: { name: string; description: string }[]) {
  const hasRipgrep = readonlyPrograms().includes('rg')
  expect(
    tools.map(({ name, description }) => ({
      name,
      // Check the same snapshot on hosts where the optional rg executable is absent.
      description:
        name === 'run_readonly' && !hasRipgrep
          ? description.replace('`ls`. No shell', '`ls`, `rg`. No shell')
          : description,
    })),
  ).toMatchSnapshot()
}

for (const [agent, devApprovalMode, manual] of [
  ['claude', 'auto-edit', true],
  ['codex', 'full', false],
] as const) {
  test(`${agent} Dev ${devApprovalMode} tool descriptions`, async () => {
    const { taskApproval, previewExternal } = resolveTurnPolicy({
      agent,
      surface: 'dev',
      devApprovalMode,
      permissionMode: manual ? 'manual' : 'yolo',
    })
    const { args } = orchestosMcpServerCommand({
      tools: [
        'create_task',
        ...(manual ? [] : ['run_task']),
        'run_readonly',
        'list_tasks',
        'get_task_status',
        'search_memory',
        ...PREVIEW_TOOLS,
        'run_in_terminal',
        'verify_project',
        'propose_lesson',
        'report_escape',
        'message_session',
      ],
      root: '/project',
      previewDir: '/preview',
      dashboardPort: 4242,
      project: 'project',
      session: 'session',
      taskApproval,
      previewExternal,
    })
    const reply = (await handleMcpMessage(
      { id: 1, method: 'tools/list' },
      parseServerArgs(args.slice(1)),
    )) as { result: { tools: { name: string; description: string }[] } }
    snapshot(reply.result.tools)
  })
}

test('project API tool descriptions', () => {
  const nothing = () => {}
  const { taskApproval, previewExternal } = resolveTurnPolicy({ agent: 'api', surface: 'dev' })
  snapshot([
    FETCH_URL_TOOL,
    SEARCH_MEMORY_TOOL,
    READ_PLAN_TOOL,
    READ_TASKS_TOOL,
    READ_IDEAS_TOOL,
    READ_FILE_TOOL,
    createTaskApiTool(nothing, undefined, taskApproval).tool,
    runTaskApiTool(nothing).tool,
    runReadonlyApiTool('/project').tool,
    listTasksApiTool('/project').tool,
    getTaskStatusApiTool('/project').tool,
    runInTerminalApiTool('project', '/project').tool,
    ...previewApiTools(new PreviewSession('/preview'), previewExternal).map(({ tool }) => tool),
    proposeLessonApiTool(nothing).tool,
    reportEscapeApiTool(nothing).tool,
    messageSessionApiTool(nothing).tool,
  ])
})

test('create_task exposes the same capability schema via MCP and API', async () => {
  const reply = (await handleMcpMessage(
    { id: 1, method: 'tools/list' },
    { root: '/project', tools: ['create_task'] },
  )) as { result: { tools: { inputSchema: { properties: Record<string, unknown> } }[] } }
  const needs = reply.result.tools[0]?.inputSchema.properties.needs
  expect(needs).toBeDefined()
  expect(createTaskApiTool(() => {}).tool.input_schema.properties.needs).toEqual(needs)
  expect(needs).toMatchSnapshot()
})
