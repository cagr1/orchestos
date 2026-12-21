import { afterEach, expect, mock, spyOn, test } from 'bun:test'
import { tmpdir } from 'node:os'
import { clientFromAssignment } from '../router/role-runner.ts'
import { cliRecoveryProcess, spawnRecoveryProcesses } from './fixtures/cli-recovery.ts'

const VERDICT = '{"verdict":"pass","reason":"ok"}'
const spawn = Bun.spawn
afterEach(() => {
  Bun.spawn = spawn
  mock.restore()
})

const codexSay = (text: string) => ({
  type: 'item.completed',
  item: { id: text, type: 'agent_message', text },
})
const codexEnd = { type: 'turn.completed', usage: { input_tokens: 1, output_tokens: 1 } }
const openSay = (messageID: string, text: string) => ({
  type: 'text',
  part: { type: 'text', messageID, text },
})
const openEnd = {
  type: 'step_finish',
  part: { type: 'step-finish', cost: 0, tokens: { input: 1, output: 1 } },
}

async function answer(
  role: 'reviewer' | 'executor' | 'orchestrator',
  agent: string,
  events: object[],
) {
  spyOn(Bun, 'which').mockImplementation((name: string) => `/fake/${name}`)
  spawnRecoveryProcesses(
    cliRecoveryProcess(`${events.map((event) => JSON.stringify(event)).join('\n')}\n`),
  )
  const { provider } = clientFromAssignment(role, { agent } as never, { cwd: tmpdir() })
  return (await provider.chat({ model: '', system: '', messages: [] })).text
}

test('the reviewer gets the verdict without the progress messages before it', async () => {
  expect(
    await answer('reviewer', 'codex', [codexSay('Looking.'), codexSay(VERDICT), codexEnd]),
  ).toBe(VERDICT)
  expect(
    await answer('reviewer', 'opencode', [
      openSay('a', 'Looking.'),
      openSay('b', VERDICT),
      openEnd,
    ]),
  ).toBe(VERDICT)
})

test('an empty last message or a split one does not lose the verdict', async () => {
  expect(
    await answer('reviewer', 'opencode', [openSay('a', VERDICT), openSay('b', '  '), openEnd]),
  ).toBe(VERDICT)
  expect(await answer('reviewer', 'codex', [codexSay(VERDICT), codexSay(''), codexEnd])).toBe(
    VERDICT,
  )
  const parts = [openSay('b', VERDICT.slice(0, 18)), openSay('b', VERDICT.slice(18))]
  expect(await answer('reviewer', 'opencode', [openSay('a', 'Looking.'), ...parts, openEnd])).toBe(
    VERDICT,
  )
})

test('other roles keep every message', async () => {
  expect(await answer('executor', 'codex', [codexSay('one'), codexSay('two'), codexEnd])).toBe(
    'one\n\ntwo',
  )
  expect(
    await answer('orchestrator', 'opencode', [openSay('a', 'one'), openSay('b', 'two'), openEnd]),
  ).toBe('one\n\ntwo')
})
