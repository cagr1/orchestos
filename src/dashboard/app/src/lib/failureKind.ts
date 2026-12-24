import type { RunFailureKind } from '../../../../db/runs'

export const failureKindLabels = {
  'parse': 'Unreadable reply',
  'contract': 'Contract violation',
  'output_missing': 'Missing output',
  'integrity': 'Integrity warning',
  'check': 'Check failed',
  'verifier': 'Check unavailable',
  'qa': 'QA failed',
  'integration_blocked': 'Unsaved changes',
  'base_moved': 'Base moved',
  'merge_conflict': 'Merge conflict',
  'browser': 'No browser',
  'unexpected': 'Internal error',
  'quota': 'Usage limit',
  'rate-limit': 'Rate limit',
  'auth': 'Sign-in failed',
  'network': 'Network error',
  'overloaded': 'Provider overloaded',
  'invalid-model': 'Invalid model',
  'no-response': 'No response',
  'process-exit': 'CLI exited',
  'timeout': 'Timed out',
  'unknown': 'Provider error',
} satisfies Record<RunFailureKind, string>

const failureSentences = {
  'parse': "The agent's reply couldn't be read.",
  'contract': 'The agent changed more than it was allowed to.',
  'output_missing': "An expected file wasn't created.",
  'integrity': "The changes didn't look safe to accept.",
  'check': "A check didn't pass.",
  'verifier': "The check couldn't run.",
  'qa': 'The review found something to fix.',
  'integration_blocked': 'Unsaved changes are in the way.',
  'base_moved': 'Your project changed while this was running.',
  'merge_conflict': 'The changes clash with your project.',
  'browser': 'No browser was available.',
  'unexpected': 'Something went wrong inside OrchestOS.',
  'quota': "You've reached your usage limit.",
  'rate-limit': 'Too many requests. Try again shortly.',
  'auth': "Sign-in didn't work.",
  'network': "Couldn't connect to the network.",
  'overloaded': 'The AI service is busy.',
  'invalid-model': "The selected model isn't available.",
  'no-response': "The agent didn't answer.",
  'process-exit': 'The agent stopped unexpectedly.',
  'timeout': 'The agent took too long.',
  'unknown': 'The AI service returned an error.',
} satisfies Record<RunFailureKind, string>

export function failureSentence(kind?: RunFailureKind | null, cause?: string | null): string {
  if (cause?.includes('Cannot snapshot working tree')) return "Couldn't save a copy of your project."
  return kind ? failureSentences[kind] : "The task didn't finish."
}
