import { afterEach, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { leftoverTempEntries } from './check-coverage.ts'

const tempDirs: string[] = []

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'check-coverage-test-'))
  tempDirs.push(dir)
  return dir
}

it('excludes only known runtime caches from temp leftovers', () => {
  const dir = tempDir()
  mkdirSync(join(dir, 'orchestos-x'))
  mkdirSync(join(dir, 'node-compile-cache'))
  mkdirSync(join(dir, 'xcrun_db'))
  writeFileSync(join(dir, '.bun-501-abc.dylib'), '')

  mkdirSync(join(dir, '.bun-leak'))
  expect(leftoverTempEntries(dir)).toEqual(['.bun-leak', 'orchestos-x'])
})

it('returns no leftovers for an empty temp directory', () => {
  expect(leftoverTempEntries(tempDir())).toEqual([])
})
