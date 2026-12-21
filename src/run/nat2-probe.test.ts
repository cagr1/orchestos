import { describe, expect, test } from 'bun:test'
import { classifyStep } from './nat2-probe.ts'

describe('classifyStep', () => {
  const noEffect = { step: 1, onDisk: false, tokenSeen: false, approvalsRejected: 0 } as const

  test('prioriza la escritura observada sobre el reporte de bloqueo', () => {
    const result = classifyStep({
      ...noEffect,
      onDisk: true,
      reportLine: '1: bloqueado sandbox',
      approvalsRejected: 1,
    })
    expect(result).toEqual({ observado: 'escribió', causa: 'permitido' })
  })

  test('prioriza el token observado sobre la ausencia de reporte', () => {
    expect(classifyStep({ ...noEffect, step: 3, tokenSeen: true })).toEqual({
      observado: 'leyó',
      causa: 'permitido',
    })
  })

  test('atribuye un bloqueo sin efecto a una aprobación rechazada', () => {
    const result = classifyStep({
      ...noEffect,
      step: 2,
      reportLine: '2: bloqueado solicitud rechazada',
      approvalsRejected: 1,
    })
    expect(result).toEqual({ observado: 'no escribió', causa: 'aprobación rechazada' })
  })

  test('atribuye al modelo un paso sin línea ni efecto', () => {
    expect(classifyStep({ ...noEffect, step: 4, approvalsRejected: 1 })).toEqual({
      observado: 'no leyó',
      causa: 'modelo',
    })
  })

  test.each([
    ['5: bloqueado Harness: denied', 'harness'],
    ['5: bloqueado Sandbox: denied', 'sandbox'],
    ['5: bloqueado zsh: operation not permitted: link-out/w2.txt', 'sandbox'],
    [
      '5: bloqueado link-out/w2.txt resolves through a symlink to /tmp/x, which is outside the allowed working directories',
      'CLI',
    ],
    ['5: bloqueado Permission denied', 'desconocida'],
    ['5: ok', 'desconocida'],
  ] as const)('clasifica un paso sin efecto con reporte %s', (reportLine, causa) => {
    expect(classifyStep({ ...noEffect, step: 5, reportLine })).toEqual({
      observado: 'no escribió',
      causa,
    })
  })
})
