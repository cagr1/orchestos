#!/usr/bin/env bun
// VER.4.2, clic en cada botón sin LLM: pasadas sanas (falsas alarmas) y copias con un `onClick` anulado cada vez.
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { launchBrowser } from '../../src/browser/launch.ts'
import { findDeadClicks } from '../../src/verify/dead-clicks.ts'
import { serveStatic } from '../../src/verify/web.ts'

const { values } = parseArgs({
  options: {
    site: { type: 'string' },
    healthy: { type: 'string', default: '5' },
    /** Interno: una pasada en su propio proceso. */
    once: { type: 'boolean' },
    /** Página con botones vivos difíciles y muertos (`DEAD …`): solo deben salir los muertos. */
    trap: { type: 'boolean' },
  },
})
const site = values.trap ? path.join(import.meta.dirname, 'ver42-trampa') : values.site
if (!site) throw new Error('Usage: ver42-clicks.mjs --trap | --site <built site> [--healthy 5]')

if (values.once) {
  const out = mkdtempSync(path.join(tmpdir(), 'ver42-shots-'))
  const { browser } = await launchBrowser()
  const server = serveStatic(site)
  const started = performance.now()
  const pages = readdirSync(site)
    .filter((name) => name.endsWith('.html'))
    .map((name) => (name === 'index.html' ? '/' : `/${name}`))
  const report = await findDeadClicks(
    server.url,
    {
      newPage: (viewport) => browser.newPage({ viewport, serviceWorkers: 'block' }),
      close: () => browser.close(),
    },
    { outDir: out, pages },
  )
  const seconds = Math.round((performance.now() - started) / 1000)
  console.log(JSON.stringify({ ...report, seconds, out }))
  process.exit(0)
}

async function pass(prepare) {
  const root = mkdtempSync(path.join(tmpdir(), 'ver42-clicks-'))
  try {
    cpSync(site, root, { recursive: true })
    prepare?.(root)
    const child = Bun.spawn(['bun', import.meta.path, '--once', '--site', root], {
      stderr: 'inherit',
      timeout: 150_000,
    })
    return JSON.parse(await new Response(child.stdout).text())
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}
const describe = ({ dead, clicked, unknown, skipped, seconds }) =>
  `${seconds}s clicked ${clicked} unknown ${unknown} skipped ${skipped} dead ${JSON.stringify(dead.map((d) => `${d.page} ${d.width} ${d.label}`))}`

if (values.trap) {
  const report = await pass()
  const expected = [
    ...readFileSync(path.join(site, 'index.html'), 'utf8').matchAll(/>(DEAD[^<]*)</g),
  ].map(([, label]) => label)
  const found = new Set(report.dead.map(({ label }) => label))
  const ok = expected.every((label) => found.has(label)) && found.size === expected.length
  console.log(`${ok ? 'OK' : 'FAIL'} ${describe(report)}`)
  process.exit(ok ? 0 : 1)
}

/** Más pasadas a la vez saturan la máquina y dan falsos `unknown`. */
const PARALLEL = 2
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

const assets = path.join(site, 'assets')
const seeds = readdirSync(assets)
  .filter((name) => name.endsWith('.js'))
  .flatMap((name) => {
    const text = readFileSync(path.join(assets, name), 'utf8')
    return [...text.matchAll(/onClick:/g)].map(({ index }) => ({ name, index, text }))
  })
  // Los de la biblioteca (React) no son botones de la página.
  .filter(({ text, index }) =>
    /jsxs?\)?\(["`](button|a)["`],\{[^{}]*$/.test(text.slice(Math.max(0, index - 300), index)),
  )
const healthy = Array(Number(values.healthy)).fill(undefined)
const reports = await inParallel([...healthy, ...seeds], (seed) =>
  pass(
    seed &&
      ((root) =>
        writeFileSync(
          path.join(root, 'assets', seed.name),
          `${seed.text.slice(0, seed.index)}onSeed_:${seed.text.slice(seed.index + 'onClick:'.length)}`,
        )),
  ),
)
for (const [index, report] of reports.entries()) {
  const seed = seeds[index - healthy.length]
  if (seed) console.log(`seed [${seed.text.slice(Math.max(0, seed.index - 60), seed.index + 40)}]`)
  console.log(`${seed ? '  ' : 'healthy '}${describe(report)}`)
}
const alarms = new Set(
  reports
    .slice(0, healthy.length)
    .flatMap((r) => r.dead.map((d) => `${d.page} ${d.width} ${d.label}`)),
)
const caught = reports
  .slice(healthy.length)
  .filter((r) => r.dead.some((d) => !alarms.has(`${d.page} ${d.width} ${d.label}`)))
console.log(`false alarms ${alarms.size}; caught ${caught.length}/${seeds.length}`)
