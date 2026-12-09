import { afterEach, expect, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { webVerifyChecksFor } from './checks.ts'

const roots: string[] = []
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

test('webVerifyChecksFor only checks web projects, quotes paths and honors an existing build', () => {
  const root = mkdtempSync(join(tmpdir(), 'web checks '))
  roots.push(root)
  expect(webVerifyChecksFor(root, '/tmp/shots', false)).toEqual([])
  writeFileSync(join(root, 'index.html'), 'hello')
  const [check] = webVerifyChecksFor(root, '/tmp/web shots', false)
  expect(check?.cmd).toContain('verify-web.ts')
  expect(check?.cmd).toContain(`--root "${root}" --out "/tmp/web shots"`)
  expect(check?.cmd).not.toContain('--no-build')
  expect(check?.timeout_ms).toBe(600_000)
  expect(check?.trusted).toBe(true)
  expect(webVerifyChecksFor(root, '/tmp/shots', true)[0]?.cmd).toEndWith(' --no-build')
})
