import { afterEach, expect, it } from 'bun:test'
import { chmodSync, existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { ProviderClient } from '../providers/index.ts'
import { requestScenarios, taskScenariosPath, writesScenarios } from './scenario-writer.ts'

const PROJECT = `ver42-${process.pid}`
const task = {
  id: 'menu',
  description: 'The menu button opens the list of dishes',
  output: ['index.html'],
}
const scenario = {
  title: 'Menu opens',
  quote: 'The menu button opens the list of dishes',
  steps: [
    { action: 'goto', path: '/' },
    { action: 'click', role: 'button', name: 'Menu' },
    { action: 'expect', text: 'dishes' },
  ],
}

afterEach(() =>
  rmSync(dirname(taskScenariosPath(PROJECT, task.id)), { recursive: true, force: true }),
)

function role(reply: () => Promise<string>) {
  const calls: Array<{ cwd: string; entries: string[]; text: string }> = []
  const client = (cwd: string) => ({
    model: 'mock',
    provider: {
      name: 'mock',
      async chat(input) {
        calls.push({
          cwd,
          entries: readdirSync(cwd),
          text: input.messages.map(({ content }) => content).join('\n'),
        })
        return { text: await reply(), inputTokens: 10, outputTokens: 5, model: 'mock', usd: 0.01 }
      },
    } as ProviderClient,
  })
  return { calls, client }
}

it('keeps valid scenarios, drops an invented quote, and asks from an empty folder', async () => {
  const { calls, client } = role(async () =>
    JSON.stringify([scenario, { ...scenario, title: 'Dark mode', quote: 'supports dark mode' }]),
  )
  const taken = await requestScenarios({ projectId: PROJECT, task, client }).take()
  expect(taken.scenarios.map(({ title }) => title)).toEqual(['Menu opens'])
  expect(calls[0]?.entries).toEqual([])
  expect(calls[0]?.text).toContain(task.description)
  expect(existsSync(calls[0]!.cwd)).toBe(false)
})

it('drops a scenario that expects something its own quote does not say', async () => {
  const guess = { ...scenario, title: 'Guess', quote: 'The menu button opens' }
  const filler = 'The page has a long history section with photos. '.repeat(4)
  const long = `${task.description}. ${filler}`
  const block = { ...scenario, title: 'Block', quote: long.trim() }
  const unlinked = {
    ...scenario,
    title: 'Unlinked',
    quote: 'opens the list of dishes',
  }
  const { client } = role(async () => JSON.stringify([guess, block, unlinked, scenario]))
  const taken = await requestScenarios({
    projectId: PROJECT,
    task: { ...task, description: long },
    client,
  }).take()
  expect(taken.scenarios.map(({ title }) => title)).toEqual(['Menu opens'])
})

it('a retry reuses them without a call or a second charge; a new request asks again', async () => {
  const { calls, client } = role(async () => JSON.stringify([scenario]))
  const first = await requestScenarios({ projectId: PROJECT, task, client }).take()
  expect(first.usage?.usd).toBe(0.01)
  const retry = await requestScenarios({ projectId: PROJECT, task, client }).take()
  expect(retry.scenarios).toHaveLength(1)
  expect(retry.usage).toBeUndefined()
  expect(calls).toHaveLength(1)
  const changed = { ...task, description: `${task.description} on phones` }
  await requestScenarios({ projectId: PROJECT, task: changed, client }).take()
  expect(calls).toHaveLength(2)
})

it('a late role does not hold the task, and its answer serves the retry', async () => {
  let answer = (_: string) => {}
  const { calls, client } = role(() => new Promise((resolve) => (answer = resolve)))
  const pending = requestScenarios({ projectId: PROJECT, task, client, waitMs: 20 })
  expect(await pending.take()).toEqual({ scenarios: [], error: 'not ready in time' })
  answer(JSON.stringify([scenario]))
  await Bun.sleep(20)
  const retry = await requestScenarios({ projectId: PROJECT, task, client }).take()
  expect(retry.scenarios).toHaveLength(1)
  expect(retry.usage?.inputTokens).toBe(10)
  expect(calls).toHaveLength(1)
})

it('a failing or talkative role leaves no scenarios and never throws', async () => {
  const failing = role(() => Promise.reject(new Error('quota')))
  expect(
    await requestScenarios({ projectId: PROJECT, task, client: failing.client }).take(),
  ).toEqual({ scenarios: [], error: 'quota' })
  const prose = role(async () => 'Sure! Here they are')
  const taken = await requestScenarios({ projectId: PROJECT, task, client: prose.client }).take()
  expect(taken.scenarios).toEqual([])
  expect(taken.error).toBe('reply is not a JSON list')
})

it.skipIf(process.platform === 'win32')(
  'an unusable temp folder is an error, not a rejection (/dev/null)',
  async () => {
    const { client } = role(async () => '[]')
    const before = process.env.TMPDIR
    process.env.TMPDIR = '/dev/null'
    try {
      const taken = await requestScenarios({ projectId: PROJECT, task, client }).take()
      expect(taken.scenarios).toEqual([])
      expect(taken.error).toBeTruthy()
    } finally {
      if (before === undefined) delete process.env.TMPDIR
      else process.env.TMPDIR = before
    }
  },
)

it.skipIf(process.platform === 'win32')(
  'a file name is a route, not a quote, and an unclearable charge is not repeated (Unix file modes)',
  async () => {
    const { client } = role(async () =>
      JSON.stringify([
        { ...scenario, title: 'By file', quote: '/index.html' },
        {
          ...scenario,
          steps: [{ action: 'goto', path: '/index.html' }, ...scenario.steps.slice(1)],
        },
      ]),
    )
    const pending = requestScenarios({ projectId: PROJECT, task, client })
    await Bun.sleep(20)
    const path = taskScenariosPath(PROJECT, task.id)
    chmodSync(path, 0o400)
    const taken = await pending.take()
    chmodSync(path, 0o600)
    expect(taken.scenarios.map(({ title }) => title)).toEqual(['Menu opens'])
    expect(taken.usage).toBeUndefined()
  },
)

it('verify-first never calls the role', async () => {
  const { calls, client } = role(async () => JSON.stringify([scenario]))
  const taken = await requestScenarios({
    projectId: PROJECT,
    task,
    client,
    storedOnly: true,
  }).take()
  expect(taken).toEqual({ scenarios: [] })
  expect(calls).toHaveLength(0)
})

it('only an assigned Reviewer other than the executor writes them, and only for the web', () => {
  const root = mkdtempSync(join(tmpdir(), 'ver42-'))
  try {
    const executor = { agent: 'claude', model: 'a' }
    const reviewer = { agent: 'codex', model: 'b' }
    expect(writesScenarios(task, root, undefined, executor)).toBe(false)
    expect(writesScenarios(task, root, executor, executor)).toBe(false)
    expect(writesScenarios(task, root, reviewer, executor)).toBe(true)
    expect(writesScenarios({ output: ['main.py'] }, root, reviewer, executor)).toBe(false)
    writeFileSync(join(root, 'index.html'), '')
    expect(writesScenarios({ output: ['main.js'] }, root, reviewer, executor)).toBe(true)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
