import { describe, expect, test } from 'bun:test'
import { startRunTimers } from './run-timers.ts'

describe('startRunTimers', () => {
  test('expires idle when no output arrives', async () => {
    const expired = new Promise<string>((resolve) => {
      startRunTimers(30, resolve, 200)
    })
    expect(await expired).toBe('idle')
  })

  test('touch keeps idle alive, then expires after output stops', async () => {
    let timers!: ReturnType<typeof startRunTimers>
    const expired = new Promise<string>((resolve) => {
      timers = startRunTimers(40, resolve, 300)
    })
    const interval = setInterval(() => timers.touch(), 15)
    await new Promise((resolve) => setTimeout(resolve, 120))
    clearInterval(interval)
    expect(await expired).toBe('idle')
  })

  test('max expires despite continuous output', async () => {
    let timers!: ReturnType<typeof startRunTimers>
    const expired = new Promise<string>((resolve) => {
      timers = startRunTimers(200, resolve, 60)
    })
    const interval = setInterval(() => timers.touch(), 10)
    expect(await expired).toBe('max')
    clearInterval(interval)
  })

  test('expires once and clear prevents expiration', async () => {
    let calls = 0
    const timers = startRunTimers(30, () => calls++, 60)
    await new Promise((resolve) => setTimeout(resolve, 100))
    timers.touch()
    expect(calls).toBe(1)

    const cleared = startRunTimers(30, () => calls++, 60)
    cleared.clear()
    await new Promise((resolve) => setTimeout(resolve, 80))
    expect(calls).toBe(1)
  })
})
