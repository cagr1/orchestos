import { expect, it } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { handleApiExplorerWrite } from '../handlers/explorer.ts'
import { handleApiProjectContextCreate } from '../handlers/project.ts'

const request = (body: unknown) =>
  new Request('http://localhost/', { method: 'POST', body: JSON.stringify(body) })

it('neither create nor save overwrites a file changed outside', async () => {
  const root = mkdtempSync(join(tmpdir(), 'instructions-save-'))
  const path = join(root, 'AGENTS.md')
  try {
    const created = await handleApiProjectContextCreate(
      request({ name: 'AGENTS.md', content: 'first' }),
      root,
    )
    expect(created.status).toBe(200)
    const opened = statSync(path).mtimeMs
    writeFileSync(path, 'outside')
    utimesSync(path, new Date(), new Date(opened + 5000))

    const again = await handleApiProjectContextCreate(
      request({ name: 'AGENTS.md', content: 'mine' }),
      root,
    )
    expect(again.status).toBe(409)
    const saved = await handleApiExplorerWrite(
      request({ path: 'AGENTS.md', content: 'mine', expectedMtimeMs: opened }),
      root,
    )
    expect(saved.status).toBe(409)
    expect(readFileSync(path, 'utf-8')).toBe('outside')
    const other = await handleApiProjectContextCreate(
      request({ name: '../x.md', content: 'x' }),
      root,
    )
    expect(other.status).toBe(400)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
