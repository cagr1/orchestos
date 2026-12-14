import { expect, test } from 'bun:test'
import { codexMcpThreadConfig, mcpOfferKey, orchestosMcpServerCommand } from './adapters.ts'
import { handleMcpMessage } from './server.ts'
import { VERIFY_PROJECT_TOOL, verifyProject } from './verify-project.ts'

const offer = {
  tools: [VERIFY_PROJECT_TOOL],
  root: '/project',
  dashboardPort: 4000,
  project: 'p',
  session: 's',
}

test('la sesión la fija el servidor en el comando MCP y Codex espera al check', () => {
  const { args } = orchestosMcpServerCommand(offer)
  expect(args.slice(args.indexOf('--dashboard-port'))).toEqual([
    '--dashboard-port',
    '4000',
    '--project',
    'p',
    '--session',
    's',
  ])
  expect(mcpOfferKey(offer)).not.toBe(mcpOfferKey({ ...offer, session: 'other' }))
  expect(JSON.stringify(codexMcpThreadConfig(offer))).toContain('"tool_timeout_sec":180')
})

test('verify_project solo se lista si se ofrece y rechaza entradas libres', async () => {
  const list = async (tools: string[]) =>
    JSON.stringify(
      await handleMcpMessage({ id: 1, method: 'tools/list' }, { tools, root: '/project' }),
    )
  expect(await list([VERIFY_PROJECT_TOOL])).toContain(VERIFY_PROJECT_TOOL)
  expect(await list(['create_task'])).not.toContain(VERIFY_PROJECT_TOOL)
  expect((await verifyProject({ check: 'test', command: 'x' }, 1, 'p', 's')).isError).toBe(true)
  expect((await verifyProject({ check: 'test' }, 1, 'p')).text).toBe('Dev session required')
})
