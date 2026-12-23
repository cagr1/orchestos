import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { isAbsolute, join } from 'node:path'
import { parseArgs } from 'node:util'
import { parseJson } from '../src/boundary/index.ts'
import { type ScenarioResult, scenarioListSchema } from '../src/verify/scenarios.ts'
import { verifyWeb } from '../src/verify/web.ts'

const { values } = parseArgs({
  options: {
    root: { type: 'string' },
    out: { type: 'string' },
    'no-build': { type: 'boolean' },
    criteria: { type: 'string' },
    pages: { type: 'string' },
    'page-outputs': { type: 'string' },
  },
})
if (!values.root || !values.out || !isAbsolute(values.root) || !isAbsolute(values.out)) {
  console.error(
    'Usage: bun scripts/verify-web.ts --root <abs> --out <abs> [--no-build] [--criteria <json>] [--pages <b64:json>] [--page-outputs <b64:json>]',
  )
  process.exit(1)
}
// El harness pasa el JSON en base64 (`b64:`): el cmd de un check no puede escapar comillas.
function jsonArg(value: string | undefined) {
  if (!value) return undefined
  return JSON.parse(
    value.startsWith('b64:') ? Buffer.from(value.slice(4), 'base64').toString('utf8') : value,
  )
}
mkdirSync(values.out, { recursive: true })
for (const file of readdirSync(values.out, { withFileTypes: true })) {
  if (file.isFile() && file.name.endsWith('.png')) unlinkSync(join(values.out, file.name))
}
// Sin salida por consola: la de este script vuelve al ejecutor cuando el check falla.
const out = values.out
function writeScenarios(results: ScenarioResult[]) {
  try {
    writeFileSync(join(out, 'scenarios.json'), JSON.stringify(results, null, 2))
  } catch {}
}
function readScenarios(path: string) {
  try {
    const parsed = parseJson(scenarioListSchema, readFileSync(path, 'utf8'))
    if (parsed.ok) return parsed.data
  } catch {}
  return []
}
// Por archivo y no por argumento: el comando de un check fallido vuelve al ejecutor.
const input = join(out, 'scenarios.input.json')
const scenarios = existsSync(input) ? readScenarios(input) : undefined
if (scenarios) writeScenarios([])
const clicks = join(out, 'clicks.json')
try {
  rmSync(clicks, { recursive: true, force: true })
} catch {}
const result = await verifyWeb({
  scenarios,
  onScenarios: writeScenarios,
  onClicks: (report) => {
    try {
      writeFileSync(clicks, JSON.stringify(report, null, 2))
    } catch {}
  },
  root: values.root,
  outDir: values.out,
  build: !values['no-build'],
  criteria: jsonArg(values.criteria),
  pages: jsonArg(values.pages),
  pageOutputs: jsonArg(values['page-outputs']),
})
console.log(result.text)
process.exitCode = result.exitCode
