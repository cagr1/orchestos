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

  test('settle fires after the final answer when no more output arrives, and stops the other timers', async () => {
    const kinds: string[] = []
    const timers = startRunTimers(80, (kind) => kinds.push(kind), 200)
    const settled = new Promise<string>((resolve) => timers.settle(20, () => resolve('settled')))
    expect(await settled).toBe('settled')
    await new Promise((resolve) => setTimeout(resolve, 250))
    expect(kinds).toEqual([])
  })

  test('output after the final answer cancels settle (second turn), idle still applies', async () => {
    let settledCalls = 0
    const expired = new Promise<string>((resolve) => {
      const timers = startRunTimers(60, resolve, 300)
      timers.settle(20, () => settledCalls++)
      setTimeout(() => timers.touch(), 5)
    })
    expect(await expired).toBe('idle')
    expect(settledCalls).toBe(0)
  })
})
