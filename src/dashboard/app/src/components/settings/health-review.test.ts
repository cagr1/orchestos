import { expect, test } from 'bun:test'
import { pendingReviewText } from './health-review'

test('counts only pending lessons, singular and plural', () => {
  expect(pendingReviewText({ unverifiedInstincts: 1 })).toBe('1 lesson to review')
  expect(pendingReviewText({ unverifiedInstincts: 3 })).toBe('3 lessons to review')
  expect(pendingReviewText({ unverifiedInstincts: 0 })).toBe('')
})
