import { expect, test } from 'bun:test'
import { runInTerminal } from './run-in-terminal.ts'

test('run_in_terminal uses the dashboard token from the environment', async () => {
  const previousToken = process.env.ORCHESTOS_DASHBOARD_TOKEN
  const previousFetch = globalThis.fetch
  const fixtureValue = 'environment-dashboard-token'
  process.env.ORCHESTOS_DASHBOARD_TOKEN = fixtureValue
  let request: Request | undefined
  globalThis.fetch = (async (input, init) => {
    request = new Request(input, init)
    return new Response('started', { status: 200 })
  }) as typeof fetch
  try {
    expect(await runInTerminal({ command: 'npm run dev' }, 4242, 'project-1')).toEqual({
      text: 'started',
      isError: false,
    })
    expect(request?.headers.get('x-orchestos-token')).toBe('environment-dashboard-token')
  } finally {
    globalThis.fetch = previousFetch
    if (previousToken === undefined) delete process.env.ORCHESTOS_DASHBOARD_TOKEN
    else process.env.ORCHESTOS_DASHBOARD_TOKEN = previousToken
  }
})
