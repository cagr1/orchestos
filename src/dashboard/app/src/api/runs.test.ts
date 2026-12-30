import { expect, it } from 'bun:test'
import { mapRunRow } from './runs.ts'

it('VER.3.1: la evidencia de un criterio ejecutable muestra fuente y detalle', () => {
  const item = mapRunRow({
    id: 'r1',
    taskId: 't1',
    prompt: 'p',
    status: 'done',
    qaVerdict: 'skipped',
    elapsedMs: 0,
    qaCriteria: [
      {
        text: 'hay formulario',
        pass: false,
        evidence: { source: 'browser', detail: 'not visible at 390px' },
      },
      { text: 'hay hero', pass: true, evidence: { file: 'a.html', excerpt: '<h1>' } },
    ],
  } as unknown as Parameters<typeof mapRunRow>[0])
  const rationales = item.qaEvaluation
    ?.filter((e) => e.kind === 'criterion')
    .map((e) => e.rationale)
  expect(rationales).toEqual(['browser: not visible at 390px', 'a.html: <h1>'])
})

it('VER.3.2 maps every criterion source to its label', () => {
  const item = mapRunRow({
    id: 'r1',
    taskId: 't1',
    elapsedMs: 0,
    qaCriteria: [
      { text: 'manifest', pass: true, kind: 'file', evidence: { source: 'check', detail: 'ok' } },
      { text: 'form', pass: true, kind: 'dom', evidence: { source: 'browser', detail: 'ok' } },
      { text: 'photo', pass: true, kind: 'visual', source: 'judge' },
      { text: 'copy', pass: false, kind: 'judgment', source: 'judge' },
    ],
  } as Parameters<typeof mapRunRow>[0])
  expect(item.qaEvaluation.map(({ label }) => label)).toEqual([
    'Checked',
    'Browser',
    'Screenshot',
    'Judgment',
  ])
})

it('PUL.1 shows the real duration instead of rounding to one minute', () => {
  const duration = (elapsedMs: number) =>
    mapRunRow({ id: 'r1', taskId: 't1', elapsedMs } as unknown as Parameters<typeof mapRunRow>[0])
      .duration
  expect([0, 15_000, 69_000, 125_000].map(duration)).toEqual(['—', '15 s', '1 m 09 s', '2 m 05 s'])
})
