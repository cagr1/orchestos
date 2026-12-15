import { expect, test } from 'bun:test'
import { watchAgentIdle } from './agent-idle.ts'
import type { ExecutorStepEvent } from './step-event.ts'

function fixture() {
  let now = 0
  const timers = new Map<() => void, number>()
  const steps: ExecutorStepEvent[] = []
  let expired = 0
  const idle = watchAgentIdle(
    () => expired++,
    (step) => steps.push(step),
    {
      clock: {
        now: () => now,
        schedule(callback, delay) {
          timers.set(callback, now + delay)
          return () => timers.delete(callback)
        },
      },
    },
  )
  function advance(ms: number) {
    const until = now + ms
    for (const [callback, at] of [...timers].sort((a, b) => a[1] - b[1])) {
      if (at > until || !timers.delete(callback)) continue
      now = at
      callback()
    }
    now = until
  }
  return { idle, advance, steps, expired: () => expired }
}

test('warns at 90 s and expires once at five minutes', () => {
  const f = fixture()
  f.advance(89_999)
  expect(f.steps).toHaveLength(0)
  f.advance(1)
  expect(JSON.parse(f.steps[0]!.detail!)).toEqual({ lastActivity: 0, openCommands: 0 })
  f.advance(209_999)
  expect(f.expired()).toBe(0)
  f.advance(1)
  expect(f.expired()).toBe(1)
  expect(f.steps.at(-1)?.detail).toBeUndefined()
  f.advance(300_000)
  expect(f.expired()).toBe(1)
})

test('new activity clears a warning and restarts both thresholds', () => {
  const f = fixture()
  f.advance(90_000)
  f.idle.touch()
  expect(f.steps.at(-1)?.detail).toBeUndefined()
  f.advance(89_999)
  expect(f.steps).toHaveLength(2)
  f.advance(1)
  expect(JSON.parse(f.steps.at(-1)!.detail!).lastActivity).toBe(90_000)
  f.advance(210_000)
  expect(f.expired()).toBe(1)
})

test('concurrent commands suspend the timer until the last one ends', () => {
  const f = fixture()
  f.idle.commandStarted('first')
  f.idle.commandStarted('second')
  f.advance(600_000)
  f.idle.commandEnded('first')
  expect(JSON.parse(f.steps.at(-1)!.detail!).openCommands).toBe(1)
  f.advance(600_000)
  expect(f.expired()).toBe(0)
  f.idle.commandEnded('second')
  expect(f.steps.at(-1)?.detail).toBeUndefined()
  f.advance(300_000)
  expect(f.expired()).toBe(1)
})

test('waiting for approval beyond five minutes suspends inactivity', async () => {
  const f = fixture()
  const decision = Promise.withResolvers<'approve'>()
  f.advance(90_000)
  const pending = f.idle.awaitingApproval(() => decision.promise)
  expect(f.steps.at(-1)?.detail).toBeUndefined()
  f.advance(360_000)
  expect(f.expired()).toBe(0)
  decision.resolve('approve')
  expect(await pending).toBe('approve')
  f.advance(300_000)
  expect(f.expired()).toBe(1)
})

test('three hours of events never expires', () => {
  const f = fixture()
  for (let minutes = 0; minutes < 180; minutes++) {
    f.advance(60_000)
    f.idle.touch()
  }
  expect(f.expired()).toBe(0)
  expect(f.steps).toHaveLength(0)
  f.idle.clear()
  f.advance(300_000)
  expect(f.expired()).toBe(0)
})
