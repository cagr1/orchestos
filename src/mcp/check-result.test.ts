import { expect, test } from 'bun:test'
import { resolveTurnPolicy } from '../agent-policy/turn-policy.ts'
import { offersCheckResult } from '../dashboard/handlers/verification.ts'
import { codexExecMcpArgs, codexMcpThreadConfig, orchestosMcpServerCommand } from './adapters.ts'
import { CHECK_RESULT_TOOL, checkResult } from './check-result.ts'
import { handleMcpMessage } from './server.ts'

const offer = {
  tools: [CHECK_RESULT_TOOL],
  root: '/project',
  dashboardPort: 4000,
  project: 'p',
  session: 's',
}

test('check_result llega al dashboard con sesión y Codex espera a la prueba', () => {
  const { args } = orchestosMcpServerCommand(offer)
  expect(args.slice(args.indexOf('--dashboard-port'))).toEqual([
    '--dashboard-port',
    '4000',
    '--project',
    'p',
    '--session',
    's',
  ])
  expect(JSON.stringify(codexMcpThreadConfig(offer))).toContain('"tool_timeout_sec":360')
  expect(codexExecMcpArgs(offer).join(' ')).toContain('tool_timeout_sec=360')
})

test('solo se lista si se ofrece y no admite entradas extra', async () => {
  const list = async (tools: string[]) =>
    JSON.stringify(
      await handleMcpMessage({ id: 1, method: 'tools/list' }, { tools, root: '/project' }),
    )
  expect(await list([CHECK_RESULT_TOOL])).toContain(CHECK_RESULT_TOOL)
  expect(await list(['create_task'])).not.toContain(CHECK_RESULT_TOOL)
  expect((await checkResult({ command: 'x', env: 'y' }, 1, 'p', 's')).isError).toBe(true)
  expect((await checkResult({ command: 'x' }, 1, 'p')).text).toBe('Session required')
})

test('en Auto-edit lo recibe Claude, con permiso, y no Codex', () => {
  const offered = (agent: string) => {
    const policy = resolveTurnPolicy({ agent, surface: 'dev', devApprovalMode: 'auto-edit' })
    const yes = offersCheckResult({
      canEdit: policy.editFiles,
      cliAdapter: true,
      previewOffered: true,
      turnId: 't',
      isCut: false,
      commandNetwork: policy.commandNetwork,
    })
    return { yes, approval: policy.commandApproval }
  }
  expect(offered('claude')).toEqual({ yes: true, approval: 'auto-edit' })
  expect(offered('codex').yes).toBe(false)
})
