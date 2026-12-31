import { t } from '../../i18n'
import {
  type BrowserPick,
  designFeedbackBlock,
  drawingBlock,
  samePage,
  selectionImage,
} from './design-feedback'

export type StagedPick = BrowserPick & {
  note: string
  /** The chat it belongs to, fixed when the note is created. */
  threadId: string
  /** New and not saved yet: not listed, not sent. */
  draft?: boolean
  missing?: boolean
  queued?: boolean
  /** Its tab was closed: it is still sent, but cannot be selected again. */
  closed?: boolean
}

export const pickUrl = (pick: BrowserPick) =>
  pick.kind === 'element' ? pick.element.url : pick.drawing.url

export const pickLabel = (pick: BrowserPick) =>
  pick.kind === 'element' ? `<${pick.element.tag}> ${pick.element.text.slice(0, 40)}` : t('Drawing')

const reselected = (item: StagedPick, pick: BrowserPick, replaceId?: string) =>
  item.id === replaceId && !!item.missing && !item.queued && samePage(pickUrl(item), pickUrl(pick))

/** `replaceId` is the missing part being reselected: a new one from its page replaces it and keeps its note. */
export function addPick(list: StagedPick[], pick: StagedPick, replaceId?: string): StagedPick[] {
  if (list.some((item) => item.id === pick.id)) return list
  const lost = list.find((item) => reselected(item, pick, replaceId))
  if (!lost) return [...list, pick]
  return [
    ...list.filter((item) => item !== lost),
    { ...pick, note: lost.note, threadId: lost.threadId, draft: lost.draft },
  ]
}

export function saveNote(list: StagedPick[], id: string, note: string): StagedPick[] {
  return list.map((pick) => (pick.id === id ? { ...pick, note, draft: false } : pick))
}

/** A new note is discarded; a saved one keeps what it had. */
export function cancelNote(list: StagedPick[], id: string): StagedPick[] {
  return list.filter((pick) => pick.id !== id || !pick.draft)
}

export function visiblePicks(list: StagedPick[], sessionId: string | null): StagedPick[] {
  return list.filter((pick) => pick.threadId === sessionId)
}

export function removePicks(list: StagedPick[], ids: string[]): StagedPick[] {
  return list.filter((pick) => !ids.includes(pick.id))
}

export function queuePicks(list: StagedPick[], ids: string[]): StagedPick[] {
  return list.map((pick) => (ids.includes(pick.id) ? { ...pick, queued: true } : pick))
}

export function cancelPicks(list: StagedPick[], ids: string[]): StagedPick[] {
  return list.map((pick) => (ids.includes(pick.id) ? { ...pick, queued: false } : pick))
}

/** A rejected message stays in the chat queue with its parts, to retry or cancel there. */
export function settlePicks(list: StagedPick[], ids: string[], accepted: boolean): StagedPick[] {
  return accepted ? removePicks(list, ids) : list
}

export function markMissing(
  list: StagedPick[],
  matches: (pick: StagedPick) => boolean,
): StagedPick[] {
  return list.map((pick) =>
    pick.kind === 'element' && matches(pick) ? { ...pick, missing: true } : pick,
  )
}

/** One block per note; `number` is the one its chip shows and names its image. */
export async function prepareNotes(
  notes: { pick: StagedPick; number: number }[],
): Promise<{ content: string; files: File[] }> {
  const parts = await Promise.all(
    notes.map(async ({ pick, number }) => {
      const dataUrl = await pick.capture
      const name = `${pick.kind}-${number}.png`
      const image = dataUrl ? name : undefined
      const block =
        pick.kind === 'element'
          ? designFeedbackBlock([
              { element: pick.element, feedback: pick.note, dataUrl, file: image },
            ])
          : drawingBlock({
              url: pick.drawing.url,
              snapshot: pick.drawing.snapshot,
              marks: pick.drawing.marks,
              feedback: pick.note,
              image,
            })
      return { block, file: dataUrl ? selectionImage(dataUrl, name) : undefined }
    }),
  )
  return {
    content: parts.map(({ block }) => block).join('\n\n'),
    files: parts.flatMap(({ file }) => (file ? [file] : [])),
  }
}
