import { msg, t } from '../i18n'
import type { RunFailureKind } from '../../../../db/runs'

export const failureKindLabels = {
  'parse': msg('Unreadable reply'),
  'contract': msg('Contract violation'),
  'output_missing': msg('Missing output'),
  'integrity': msg('Integrity warning'),
  'check': msg('Check failed'),
  'verifier': msg('Check unavailable'),
  'qa': msg('QA failed'),
  'integration_blocked': msg('Unsaved changes'),
  'base_moved': msg('Base moved'),
  'merge_conflict': msg('Merge conflict'),
  'browser': msg('No browser'),
  'unexpected': msg('Internal error'),
  'quota': msg('Usage limit'),
  'rate-limit': msg('Rate limit'),
  'auth': msg('Sign-in failed'),
  'network': msg('Network error'),
  'overloaded': msg('Provider overloaded'),
  'invalid-model': msg('Invalid model'),
  'no-response': msg('No response'),
  'process-exit': msg('CLI exited'),
  'timeout': msg('Timed out'),
  'unknown': msg('Provider error'),
} satisfies Record<RunFailureKind, string>

const failureSentences = {
  'parse': msg("The agent's reply couldn't be read."),
  'contract': msg('The agent changed more than it was allowed to.'),
  'output_missing': msg("An expected file wasn't created."),
  'integrity': msg("The changes didn't look safe to accept."),
  'check': msg("A check didn't pass."),
  'verifier': msg("The check couldn't run."),
  'qa': msg('The review found something to fix.'),
  'integration_blocked': msg('Unsaved changes are in the way.'),
  'base_moved': msg('Your project changed while this was running.'),
  'merge_conflict': msg('The changes clash with your project.'),
  'browser': msg('No browser was available.'),
  'unexpected': msg('Something went wrong inside OrchestOS.'),
  'quota': msg("You've reached your usage limit."),
  'rate-limit': msg('Too many requests. Try again shortly.'),
  'auth': msg("Sign-in didn't work."),
  'network': msg("Couldn't connect to the network."),
  'overloaded': msg('The AI service is busy.'),
  'invalid-model': msg("The selected model isn't available."),
  'no-response': msg("The agent didn't answer."),
  'process-exit': msg('The agent stopped unexpectedly.'),
  'timeout': msg('The agent took too long.'),
  'unknown': msg('The AI service returned an error.'),
} satisfies Record<RunFailureKind, string>

export function failureSentence(kind?: RunFailureKind | null, cause?: string | null): string {
  if (cause?.includes('Cannot snapshot working tree')) return t("Couldn't save a copy of your project.")
  return t(kind ? failureSentences[kind] : msg("The task didn't finish."))
}
