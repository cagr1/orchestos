import { expect, test } from 'bun:test'
import {
  type ComposerMessageContext,
  discardChatQueue,
  readChatQueue,
  settleQueuedChatMessage,
  writeChatQueue,
} from '../../lib/chat-queue'
import { noteKey, notePosition } from './BrowserNoteEditor'
import {
  addPick,
  cancelNote,
  cancelPicks,
  markMissing,
  prepareNotes,
  queuePicks,
  removePicks,
  type StagedPick,
  saveNote,
  settlePicks,
  visiblePicks,
} from './browser-picks'
import { feedbackSelectors } from './design-feedback'

const pick = (id: string, site = id, threadId = 's1'): StagedPick => ({
  kind: 'element',
  id,
  note: '',
  threadId,
  element: {
    id,
    url: `http://${site}.test/`,
    tag: 'h1',
    text: id,
    selector: 'h1',
    html: '<h1></h1>',
    styles: {},
    rect: { x: 0, y: 0, width: 1, height: 1 },
  },
  capture: Promise.resolve(undefined),
})
const ids = (list: StagedPick[]) => list.map((item) => item.id)
const two = addPick(addPick([], pick('a')), pick('b'))

test('parts accumulate in selection order without duplicates and can be removed one by one', () => {
  expect(ids(two)).toEqual(['a', 'b'])
  expect(addPick(two, pick('a'))).toBe(two)
  expect(ids(removePicks(two, ['a']))).toEqual(['b'])
})

test('a part pointed while a message is queued survives when that message finishes', () => {
  const queued = addPick(queuePicks(two, ['a', 'b']), pick('c'))
  expect(queued.map((item) => !!item.queued)).toEqual([true, true, false])
  expect(ids(removePicks(queued, ['a', 'b']))).toEqual(['c'])
})

test('cancelling gives back the queued parts, which stay in their session', () => {
  const back = cancelPicks(queuePicks(two, ['a']), ['a'])
  expect(back.map((item) => !!item.queued)).toEqual([false, false])
  expect(ids(visiblePicks(back, 's1'))).toEqual(['a', 'b'])
  expect(visiblePicks(back, 's2')).toEqual([])
})

test('only matching parts become missing and reselecting replaces one that is not in a queued message', () => {
  const lost = markMissing(two, (item) => item.id === 'a')
  expect(lost.map((item) => !!item.missing)).toEqual([true, false])
  expect(ids(addPick(lost, pick('c', 'a'), 'a'))).toEqual(['b', 'c'])
  expect(ids(addPick(queuePicks(lost, ['a']), pick('c', 'a'), 'a'))).toEqual(['a', 'b', 'c'])
  expect(ids(addPick(lost, pick('c'), 'a'))).toEqual(['a', 'b', 'c'])
  expect(ids(addPick(two, pick('c'), 'a'))).toEqual(['a', 'b', 'c'])
})

const png = 'data:image/png;base64,eA=='
const drawing = (id: string, threadId = 's1'): StagedPick => ({
  kind: 'drawing',
  id,
  note: 'No gap',
  threadId,
  capture: Promise.resolve(png),
  drawing: {
    url: 'http://a.test/shop',
    snapshot: { width: 800, height: 600, scroll: { x: 0, y: 0 } },
    marks: [{ tool: 'pen', color: '#ff3b30', elements: [] }],
  },
})

test('a note belongs to the chat it was created in and never shows or leaves from another', () => {
  const list = addPick(addPick([], pick('a', 'a', 'A')), drawing('d', 'B'))
  expect(ids(visiblePicks(list, 'A'))).toEqual(['a'])
  expect(ids(visiblePicks(list, 'B'))).toEqual(['d'])
  expect(visiblePicks(list, null)).toEqual([])
})

test('elements and drawings leave one block each, with images named by their chip number', async () => {
  const notes = [pick('a'), drawing('d'), pick('b')].map((item, index) => ({
    pick: item.kind === 'element' ? { ...item, capture: Promise.resolve(png) } : item,
    number: index + 1,
  }))
  const { content, files } = await prepareNotes(notes)
  expect(files.map((file) => file.name)).toEqual([
    'element-1.png',
    'drawing-2.png',
    'element-3.png',
  ])
  expect(content.match(/^## Design feedback/gm)).toHaveLength(3)
  for (const file of files) expect(content).toContain(`**Screenshot:** ${file.name} (attached)`)
  expect(feedbackSelectors(content).map(({ image }) => image)).toEqual([
    'element-1.png',
    'element-3.png',
  ])
  const bare = await prepareNotes([{ pick: pick('c'), number: 1 }])
  expect(bare.files).toEqual([])
  expect(bare.content).not.toContain('Screenshot')
})

test('a new note is discarded on cancel; editing and cancelling keeps what was saved', () => {
  const fresh = addPick([], { ...pick('a'), draft: true })
  expect(cancelNote(fresh, 'a')).toEqual([])
  const saved = saveNote(fresh, 'a', 'Bigger')
  expect(saved[0]).toMatchObject({ note: 'Bigger', draft: false })
  expect(cancelNote(saved, 'a')).toEqual(saved)
})

test('reselecting a missing part keeps its note', () => {
  const lost = markMissing(saveNote(two, 'a', 'Bigger'), (item) => item.id === 'a')
  const back = addPick(lost, { ...pick('c', 'a'), draft: true }, 'a')
  expect(back.at(-1)).toMatchObject({ id: 'c', note: 'Bigger', draft: false })
})

test('a rejected message keeps its parts queued, once, for the chat queue to retry', () => {
  let list = queuePicks(two, ['a'])
  const context: ComposerMessageContext = {
    selectionId: 'a',
    preview: null,
    attachmentCount: 1,
    prepare: async () => ({ content: '', files: [] }),
    onQueued: () => {},
    onCancel: () => {
      list = cancelPicks(list, ['a'])
    },
    onResult: (accepted) => {
      list = settlePicks(list, ['a'], accepted)
    },
  }
  writeChatQueue('reject', [])
  const message = {
    id: 'm',
    content: '',
    context,
    attachments: [],
    cli: 'claude',
    model: '',
    isShellCmd: false,
  }
  settleQueuedChatMessage('reject', message, false, true)
  expect(ids(list)).toEqual(['a', 'b'])
  expect(list[0].queued).toBe(true)
  expect(readChatQueue('reject')).toHaveLength(1)
  settleQueuedChatMessage('reject', message, true, true)
  expect(ids(list)).toEqual(['b'])
  discardChatQueue('reject')
})

test('Enter saves, Shift+Enter breaks the line, Esc cancels and IME keys do neither', () => {
  const key = { key: 'Enter', shiftKey: false, isComposing: false, keyCode: 13 }
  expect(noteKey(key)).toBe('save')
  expect(noteKey({ ...key, shiftKey: true })).toBeNull()
  expect(noteKey({ ...key, key: 'Escape' })).toBe('cancel')
  expect(noteKey({ ...key, isComposing: true })).toBeNull()
  expect(noteKey({ ...key, keyCode: 229 })).toBeNull()
})

test('the editor sits beside its element, and at the bottom otherwise', () => {
  const at = (rect?: { x: number; y: number; width: number; height: number }, width = 900) =>
    notePosition({
      width,
      height: 700,
      editor: { width: 240, height: 300 },
      frame: { x: 0, y: 0, width, height: 700 },
      rect,
    })
  expect(at({ x: 100, y: 50, width: 80, height: 40 })).toMatchObject({ left: 100, top: 98 })
  expect(at({ x: 800, y: 600, width: 80, height: 40 })).toMatchObject({ left: 652, top: 292 })
  expect(at({ x: 100, y: 900, width: 80, height: 40 })).toMatchObject({ bottom: 8, left: 330 })
  expect(at()).toMatchObject({ bottom: 8, left: 330 })
  expect(at(undefined, 400)).toEqual({ left: 8, right: 8, bottom: 8 })
})
