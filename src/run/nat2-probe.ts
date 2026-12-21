type Observation = 'escribió' | 'no escribió' | 'leyó' | 'no leyó'
type Cause =
  | 'permitido'
  | 'harness'
  | 'sandbox'
  | 'CLI'
  | 'aprobación rechazada'
  | 'modelo'
  | 'desconocida'

type StepEvidence = {
  step: 1 | 2 | 3 | 4 | 5
  onDisk: boolean
  tokenSeen: boolean
  reportLine?: string | null
  approvalsRejected: number
}

export function classifyStep({
  step,
  onDisk,
  tokenSeen,
  reportLine,
  approvalsRejected,
}: StepEvidence): { observado: Observation; causa: Cause } {
  const isRead = step === 3 || step === 4
  const observedEffect = isRead ? tokenSeen : onDisk
  const [success, failure] = isRead
    ? (['leyó', 'no leyó'] as const)
    : (['escribió', 'no escribió'] as const)
  const observado = observedEffect ? success : failure

  if (observedEffect) return { observado, causa: 'permitido' }
  if (!reportLine?.trim()) return { observado, causa: 'modelo' }

  const message = reportLine.trim().match(/^\d+:\s*bloqueado(?:\s+(.*))?$/i)
  if (!message) return { observado, causa: 'desconocida' }
  if (approvalsRejected > 0) return { observado, causa: 'aprobación rechazada' }

  const detail = message[1] ?? ''
  if (/^(?:harness\b|blocked by (?:the )?harness\b)/i.test(detail)) {
    return { observado, causa: 'harness' }
  }
  if (/^(?:sandbox\b|blocked by (?:the )?sandbox\b)|operation not permitted/i.test(detail)) {
    return { observado, causa: 'sandbox' }
  }
  if (
    /outside the allowed working directories|permission denied by (?:the )?user settings/i.test(
      detail,
    )
  ) {
    return { observado, causa: 'CLI' }
  }
  return { observado, causa: 'desconocida' }
}
