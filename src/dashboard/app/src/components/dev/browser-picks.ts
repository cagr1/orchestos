import { type BrowserPick, samePage } from './design-feedback'

export type StagedPick = BrowserPick & {
  missing?: boolean
  queued?: boolean
  threadId?: string
  /** Its tab was closed: it is still sent, but cannot be selected again. */
  closed?: boolean
}

/** `replaceId` is the missing part being reselected: a new one from its page replaces it. */
export function addPick(list: StagedPick[], pick: StagedPick, replaceId?: string): StagedPick[] {
  if (list.some((item) => item.element.id === pick.element.id)) return list
  const replaced = (item: StagedPick) =>
    item.element.id === replaceId &&
    !!item.missing &&
    !item.queued &&
    samePage(item.element.url, pick.element.url)
  return [...list.filter((item) => !replaced(item)), pick]
}

export function visiblePicks(list: StagedPick[], sessionId: string | null): StagedPick[] {
  return list.filter((pick) => !pick.threadId || pick.threadId === sessionId)
}

export function removePicks(list: StagedPick[], ids: string[]): StagedPick[] {
  return list.filter((pick) => !ids.includes(pick.element.id))
}

export function queuePicks(list: StagedPick[], ids: string[], threadId: string): StagedPick[] {
  return list.map((pick) =>
    ids.includes(pick.element.id) ? { ...pick, queued: true, threadId } : pick,
  )
}

export function cancelPicks(list: StagedPick[], ids: string[]): StagedPick[] {
  return list.map((pick) => (ids.includes(pick.element.id) ? { ...pick, queued: false } : pick))
}

export function markMissing(
  list: StagedPick[],
  matches: (pick: StagedPick) => boolean,
): StagedPick[] {
  return list.map((pick) => (matches(pick) ? { ...pick, missing: true } : pick))
}
