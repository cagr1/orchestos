#!/usr/bin/env bun
// VER.4.2 en vivo: el Revisor real escribe los escenarios de una web ya construida; se corren sobre la versión
// sana (falsas alarmas) y sobre copias con un `onClick` anulado cada vez.
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { clientFromAssignment } from '../../src/router/role-runner.ts'
import { requestScenarios, taskScenariosPath } from '../../src/run/scenario-writer.ts'

const { values } = parseArgs({
  options: {
    site: { type: 'string' },
    request: { type: 'string' },
    out: { type: 'string' },
    agent: { type: 'string', default: 'codex' },
    model: { type: 'string', default: 'gpt-6.2-sol' },
    rounds: { type: 'string', default: '3' },
    healthy: { type: 'string', default: '5' },
    'no-seed': { type: 'boolean' },
  },
})
if (!values.site || !values.request || !values.out)
  throw new Error('Usage: ver42-recall.mjs --site <built site> --request <file> --out <json>')
const { site, model } = values
const agent = /** @type {'codex'} */ (values.agent)
const description = readFileSync(values.request, 'utf8')

async function play(scenarios, prepare) {
  const temp = mkdtempSync(path.join(tmpdir(), 'ver42-'))
  const root = path.join(temp, 'site')
  try {
    cpSync(site, root, { recursive: true })
    prepare?.(root)
    const out = path.join(temp, 'out')
    mkdirSync(out)
    writeFileSync(path.join(out, 'scenarios.input.json'), JSON.stringify(scenarios))
    // Un proceso por pasada, como el producto: varios navegadores en uno solo se cuelgan al cerrar.
    const checker = Bun.spawn(
      ['bun', 'run', 'scripts/verify-web.ts', '--root', root, '--out', out, '--no-build'],
      { stdout: 'ignore', stderr: 'ignore', timeout: 90_000 },
    )
    const exitCode = await checker.exited
    const results = JSON.parse(readFileSync(path.join(out, 'scenarios.json'), 'utf8'))
    return { exitCode, results: results.map(({ shot, ...entry }) => entry) }
  } finally {
    rmSync(temp, { recursive: true, force: true })
  }
}

/** Pasadas a la vez: más saturan la máquina y dan falsos `out of time`. */
const PARALLEL = 3
async function inParallel(items, run) {
  const results = new Array(items.length)
  const queue = [...items.entries()]
  await Promise.all(
    Array.from({ length: PARALLEL }, async () => {
      for (let next = queue.shift(); next; next = queue.shift())
        results[next[0]] = await run(next[1])
    }),
  )
  return results
}

const bundles = readdirSync(path.join(site, 'assets')).filter((name) => name.endsWith('.js'))
const handlers = bundles.flatMap((name) => {
  const text = readFileSync(path.join(site, 'assets', name), 'utf8')
  return [...text.matchAll(/onClick:/g)].map(({ index }) => ({ name, index, text }))
})
// Los de la biblioteca (React) no son botones de la página.
const buttons = handlers.filter(({ text, index }) =>
  /jsxs?\("(button|a)",\{[^{}]*$/.test(text.slice(Math.max(0, index - 300), index)),
)

const report = { agent, model, buttons: buttons.length, rounds: [] }
for (let round = 1; round <= Number(values.rounds); round++) {
  const task = { id: `round-${round}`, description, output: ['index.html'] }
  const projectId = `ver42-live-${process.pid}`
  const started = performance.now()
  const { scenarios, usage, error } = await requestScenarios({
    projectId,
    task,
    client: (cwd, timeoutMs) =>
      clientFromAssignment('reviewer', { agent, model, effort: 'medium' }, { cwd, timeoutMs }),
    waitMs: 300_000,
  }).take()
  const seconds = Math.round((performance.now() - started) / 1000)
  rmSync(path.dirname(taskScenariosPath(projectId, task.id)), { recursive: true, force: true })
  const entry = { seconds, usage, error, scenarios, healthy: [], seeded: [] }
  report.rounds.push(entry)
  if (!scenarios.length) continue
  entry.healthy = await inParallel(Array(Number(values.healthy)).fill(0), () => play(scenarios))
  // Uno que ya falla en la web sana no caza nada: contarlo inflaba la cifra a 6 de 6.
  const alarms = new Set(
    entry.healthy.flatMap((run) =>
      run.results.filter((r) => r.status === 'fail').map((r) => r.title),
    ),
  )
  entry.seeded = await inParallel(
    values['no-seed'] ? [] : buttons,
    async ({ name, index, text }) => {
      const target = text.slice(Math.max(0, index - 90), index + 60)
      const { exitCode, results } = await play(scenarios, (root) =>
        writeFileSync(
          path.join(root, 'assets', name),
          `${text.slice(0, index)}onSeed_:${text.slice(index + 'onClick:'.length)}`,
        ),
      )
      return {
        target,
        exitCode,
        failed: results.filter((r) => r.status === 'fail' && !alarms.has(r.title)),
      }
    },
  )
  writeFileSync(values.out, `${JSON.stringify(report, null, 2)}\n`)
  const statuses = entry.healthy.flatMap((run) => run.results.map((r) => r.status))
  const count = (status) => statuses.filter((value) => value === status).length
  console.log(
    `round ${round}: ${scenarios.length} scenarios in ${seconds}s; healthy pass ${count('pass')} fail ${count('fail')} unverified ${count('unverified')}; caught ${entry.seeded.filter((s) => s.failed.length).length}/${entry.seeded.length} (without: ${entry.seeded.filter((s) => s.exitCode).length})`,
  )
}
writeFileSync(values.out, `${JSON.stringify(report, null, 2)}\n`)
