import { mkdirSync, readdirSync, unlinkSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import { parseArgs } from 'node:util'
import { verifyWeb } from '../src/verify/web.ts'

const { values } = parseArgs({
  options: { root: { type: 'string' }, out: { type: 'string' }, 'no-build': { type: 'boolean' } },
})
if (!values.root || !values.out || !isAbsolute(values.root) || !isAbsolute(values.out)) {
  console.error('Usage: bun scripts/verify-web.ts --root <abs> --out <abs> [--no-build]')
  process.exit(1)
}
mkdirSync(values.out, { recursive: true })
for (const file of readdirSync(values.out, { withFileTypes: true })) {
  if (file.isFile() && file.name.endsWith('.png')) unlinkSync(join(values.out, file.name))
}
const result = await verifyWeb({
  root: values.root,
  outDir: values.out,
  build: !values['no-build'],
})
console.log(result.text)
process.exitCode = result.exitCode
