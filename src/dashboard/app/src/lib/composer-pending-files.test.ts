import { expect, test } from 'bun:test'
import { consumeComposerFiles, queueComposerFiles, subscribeComposerFiles } from './composer-pending-files'

test('files stay ordered per thread until consumed, including files queued before subscription', () => {
  const first = new File(['a'], 'element-1.png', { type: 'image/png' })
  const second = new File(['b'], 'element-2.png', { type: 'image/png' })
  queueComposerFiles('one', [first])
  queueComposerFiles('two', [second])
  let calls = 0
  const unsubscribe = subscribeComposerFiles(() => { calls++ })
  queueComposerFiles('one', [second])
  expect(calls).toBe(1)
  expect(consumeComposerFiles('one')).toEqual([first, second])
  expect(consumeComposerFiles('one')).toEqual([])
  expect(consumeComposerFiles('two')).toEqual([second])
  unsubscribe()
  queueComposerFiles('one', [first])
  expect(calls).toBe(1)
  expect(consumeComposerFiles('one')).toEqual([first])
})
