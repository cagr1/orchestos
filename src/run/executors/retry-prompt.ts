import type { Task } from '../../tasks/schema.ts'

export function correctionPrompt(task: Task): string {
  const reason = task.retry_reason ?? 'El intento anterior falló.'
  return `${reason.slice(0, 4000)}\n\nCorrige esto sobre tu trabajo actual; no rehagas lo que está bien. Al terminar, di qué cambiaste y qué checks corriste.`
}
