import { expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

// Decorative loops (pulse, ping, bounce, the thinking shimmer) must stop under prefers-reduced-motion; spinners
// stay because they report progress.
const root = join(import.meta.dir, '..')
const sources = (readdirSync(root, { recursive: true }) as string[])
  .filter((file) => /\.tsx?$/.test(file) && !file.includes('.test.'))
  .map((file) => [file, readFileSync(join(root, file), 'utf8')] as const)

const offenders = (pattern: RegExp) =>
  sources.flatMap(([file, text]) =>
    [...text.matchAll(pattern)].map((match) => `${file}: ${match[0]}`),
  )

test('decorative Tailwind loops only run under motion-safe', () => {
  expect(offenders(/(?<!(?:^|[\s'"`])motion-safe:)(?<![\w-])animate-(pulse|ping|bounce)\b/gm)).toEqual([])
})

test('the thinking shimmer stops under reduced motion', () => {
  expect(offenders(/shimmer-text(?! motion-reduce:animate-none!)/g)).toEqual([])
})
