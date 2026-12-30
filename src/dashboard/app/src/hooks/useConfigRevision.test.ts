import { afterEach, expect, test } from 'bun:test'
import { CONFIG_CHANGED, saveConfig } from '../api/settings'

const realFetch = globalThis.fetch
const realWindow = Object.getOwnPropertyDescriptor(globalThis, 'window')
afterEach(() => {
  globalThis.fetch = realFetch
  if (realWindow) Object.defineProperty(globalThis, 'window', realWindow)
  else Reflect.deleteProperty(globalThis, 'window')
})

test('saving the configuration tells mounted views, and a rejected save does not', async () => {
  const host = new EventTarget()
  Object.defineProperty(globalThis, 'window', { value: host, configurable: true })
  let changes = 0
  host.addEventListener(CONFIG_CHANGED, () => changes++)
  let status = 200
  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ ok: status === 200 }), { status })) as unknown as typeof fetch
  await saveConfig({ permissionMode: 'manual' }, 'p')
  expect(changes).toBe(1)
  status = 400
  await saveConfig({ permissionMode: 'x' }, 'p').catch(() => {})
  expect(changes).toBe(1)
})
