import { expect, test } from 'bun:test'
import { report } from './report.mjs'

const run = (request: number, side: string, seconds: number, complete = true) => ({
  request,
  side,
  complete,
  elapsed_ms: seconds * 1000,
})

test('compara medianas, falla sobre 1,5 veces y no aprueba lo que no se midió', () => {
  const rows = report(
    [run(1, 'A', 22), run(1, 'A', 24), run(2, 'A', 200), run(3, 'A', 10, false)],
    [run(1, 'B', 14), run(1, 'B', 22), run(1, 'B', 26), run(2, 'B', 80), run(3, 'B', 30)],
  )
  expect(rows[0]).toMatchObject({ a_s: 23, b_s: 22, ok: true })
  expect(rows[1]).toMatchObject({ ratio: 2.5, ok: false })
  expect(rows[2]).toMatchObject({ a_s: null, ratio: null, ok: false })
})
