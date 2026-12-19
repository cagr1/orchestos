import { expect, test } from 'bun:test'
import { CLI_REAPPEAR_MS, retryIfCliMissing } from './cli-discovery.ts'

const missing = new Error('Claude Code binary "claude" not found in PATH (PATH searched: /x).')
const absent = () => null

test('a binary missing during a CLI self-update is retried once after the window', async () => {
  for (const error of [missing, new Error('Executable not found in $PATH: "claude"')]) {
    const waits: number[] = []
    let calls = 0
    const result = await retryIfCliMissing(
      async () => {
        calls++
        if (calls === 1) throw error
        return 'pass'
      },
      async (ms) => waits.push(ms),
      absent,
    )
    expect(result).toBe('pass')
    expect(waits).toEqual([CLI_REAPPEAR_MS])
  }
})

test('quoted text, a binary that is present, other errors and a second miss are not retried', async () => {
  const waits: number[] = []
  const wait = async (ms: number) => waits.push(ms)
  const reject = (error: Error) => async () => Promise.reject(error)
  await expect(
    retryIfCliMissing(reject(new Error('judge unavailable')), wait, absent),
  ).rejects.toThrow('judge unavailable')
  const quoted = new Error('No blocks found in LLM response.\nGot:\nbinary "x" not found in PATH')
  await expect(retryIfCliMissing(reject(quoted), wait, absent)).rejects.toThrow('Got:')
  await expect(retryIfCliMissing(reject(missing), wait, () => '/bin/claude')).rejects.toThrow(
    'not found in PATH',
  )
  expect(waits).toEqual([])
  await expect(retryIfCliMissing(reject(missing), wait, absent)).rejects.toThrow(
    'not found in PATH',
  )
  expect(waits).toEqual([CLI_REAPPEAR_MS])
})
