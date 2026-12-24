import { expect, test } from 'bun:test'
import {
  addPick,
  cancelPicks,
  markMissing,
  queuePicks,
  removePicks,
  type StagedPick,
  visiblePicks,
} from './browser-picks'

const pick = (id: string, site = id): StagedPick => ({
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
const ids = (list: StagedPick[]) => list.map((item) => item.element.id)
const two = addPick(addPick([], pick('a')), pick('b'))

test('parts accumulate in selection order without duplicates and can be removed one by one', () => {
  expect(ids(two)).toEqual(['a', 'b'])
  expect(addPick(two, pick('a'))).toBe(two)
  expect(ids(removePicks(two, ['a']))).toEqual(['b'])
})

test('a part pointed while a message is queued survives when that message finishes', () => {
  const queued = addPick(queuePicks(two, ['a', 'b'], 's1'), pick('c'))
  expect(queued.map((item) => !!item.queued)).toEqual([true, true, false])
  expect(ids(removePicks(queued, ['a', 'b']))).toEqual(['c'])
})

test('cancelling gives back the queued parts, which stay in their session', () => {
  const back = cancelPicks(queuePicks(two, ['a'], 's1'), ['a'])
  expect(back.map((item) => !!item.queued)).toEqual([false, false])
  expect(ids(visiblePicks(back, 's1'))).toEqual(['a', 'b'])
  expect(ids(visiblePicks(back, 's2'))).toEqual(['b'])
})

test('only matching parts become missing and reselecting replaces one that is not in a queued message', () => {
  const lost = markMissing(two, (item) => item.element.id === 'a')
  expect(lost.map((item) => !!item.missing)).toEqual([true, false])
  expect(ids(addPick(lost, pick('c', 'a'), 'a'))).toEqual(['b', 'c'])
  expect(ids(addPick(queuePicks(lost, ['a'], 's1'), pick('c', 'a'), 'a'))).toEqual(['a', 'b', 'c'])
  expect(ids(addPick(lost, pick('c'), 'a'))).toEqual(['a', 'b', 'c'])
  expect(ids(addPick(two, pick('c'), 'a'))).toEqual(['a', 'b', 'c'])
})
