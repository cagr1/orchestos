import { mkdirSync, readdirSync, unlinkSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import { parseArgs } from 'node:util'
import { verifyWeb } from '../src/verify/web.ts'

const { values } = parseArgs({
  options: {
    root: { type: 'string' },
    out: { type: 'string' },
    'no-build': { type: 'boolean' },
    criteria: { type: 'string' },
  },
})
if (!values.root || !values.out || !isAbsolute(values.root) || !isAbsolute(values.out)) {
  console.error(
    'Usage: bun scripts/verify-web.ts --root <abs> --out <abs> [--no-build] [--criteria <json>]',
  )
  process.exit(1)
}
// El harness pasa el JSON en base64 (`b64:`): el cmd de un check no puede escapar comillas.
const criteriaArg = values.criteria?.startsWith('b64:')
  ? Buffer.from(values.criteria.slice(4), 'base64').toString('utf8')
  : values.criteria
mkdirSync(values.out, { recursive: true })
for (const file of readdirSync(values.out, { withFileTypes: true })) {
  if (file.isFile() && file.name.endsWith('.png')) unlinkSync(join(values.out, file.name))
}
const result = await verifyWeb({
  root: values.root,
  outDir: values.out,
  build: !values['no-build'],
  ...(criteriaArg ? { criteria: JSON.parse(criteriaArg) } : {}),
})
console.log(result.text)
process.exitCode = result.exitCode
