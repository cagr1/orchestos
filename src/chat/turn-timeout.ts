const READ_ONLY_TURN_MS = 120_000
// NORTE.2.3: a Dev turn that edits builds whole features (a site from scratch); the user stops it with Stop.
const EDIT_TURN_MS = 30 * 60_000

export function chatTurnTimeoutMs(
  canEdit: boolean,
  override = process.env.ORCHESTOS_CHAT_TURN_TIMEOUT_MS,
) {
  const value = Number(override)
  if (Number.isSafeInteger(value) && value > 0) return value
  return canEdit ? EDIT_TURN_MS : READ_ONLY_TURN_MS
}
