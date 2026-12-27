// `bun run rejections`: qué causas de rechazo real resuelve hoy el motor, según su banco de tests.
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import rejections from '../src/run/__fixtures__/real-rejections.json'

const dir = mkdtempSync(join(tmpdir(), 'rejections-report-'))
const report = join(dir, 'junit.xml')
const run = Bun.spawnSync(
  [
    process.execPath,
    'test',
    'src/__tests__/real-rejections.test.ts',
    '--reporter=junit',
    `--reporter-outfile=${report}`,
  ],
  { cwd: resolve(import.meta.dir, '..'), env: process.env, stdout: 'pipe', stderr: 'pipe' },
)
let xml = ''
try {
  xml = readFileSync(report, 'utf8')
} catch {
  console.error(run.stderr.toString())
  process.exit(1)
} finally {
  rmSync(dir, { recursive: true, force: true })
}

// Una causa está resuelta si todos sus escenarios van sin `test.failing` y en verde.
const solved = new Map<string, boolean>()
for (const [, today, cause, body] of xml.matchAll(
  /<testcase name="\[(ok|mal)\] \[([\w-]+)\][^"]*"[^>]*?(\/>|>[\s\S]*?<\/testcase>)/g,
)) {
  const ok = today === 'ok' && !body?.includes('<failure')
  solved.set(String(cause), (solved.get(String(cause)) ?? true) && ok)
}

let total = 0
for (const cause of new Set(rejections.map((row) => row.cause))) {
  const rows = rejections.filter((row) => row.cause === cause).length
  const ok = solved.get(cause) === true
  if (ok) total += rows
  console.log(`${ok ? 'ok ' : 'mal'}  ${String(rows).padStart(2)}  ${cause}`)
}
console.log(`${total}/${rejections.length}`)
if (run.exitCode !== 0) console.error(run.stderr.toString())
process.exit(run.exitCode)
