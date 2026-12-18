import { afterEach, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launchDashboardRestart, RESTART_READY } from '../restart.ts'

const roots: string[] = []
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})
function fixture(cli?: string) {
  const root = mkdtempSync(join(tmpdir(), 'uso108-restart-'))
  roots.push(root)
  if (cli !== undefined) {
    mkdirSync(join(root, 'src'))
    writeFileSync(join(root, 'src', 'cli.ts'), cli)
  }
  return root
}

test('USO.108 qa: a replacement that dies while loading fails the launch, so the dashboard stays up', async () => {
  const root = fixture()
  await expect(launchDashboardRestart(root, 4999, 10_000, join(root, 'home'))).rejects.toThrow(
    'The new dashboard did not start',
  )
})

test('USO.108 the launch waits for the ready line and the replacement can be cancelled', async () => {
  const root = fixture(`console.log(${JSON.stringify(RESTART_READY)}); await Bun.sleep(30_000)`)
  const { log, cancel } = await launchDashboardRestart(root, 4999, 10_000, join(root, 'home'))
  expect(log).toBe(join(root, 'home', 'dashboard.log'))
  cancel()
})

test('the ready line is found after a log with multibyte text (byte offset, not char offset)', async () => {
  const root = fixture(`console.log(${JSON.stringify(RESTART_READY)}); await Bun.sleep(30_000)`)
  const home = join(root, 'home')
  mkdirSync(home)
  writeFileSync(join(home, 'dashboard.log'), `${'— acción ✓ '.repeat(40)}\n`)
  const { cancel } = await launchDashboardRestart(root, 4999, 5_000, home)
  cancel()
})
