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
