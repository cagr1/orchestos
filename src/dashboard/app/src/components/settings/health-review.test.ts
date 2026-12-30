import { expect, test } from 'bun:test'
import { pendingReviewTab, pendingReviewText } from './health-review'

test('Review opens Specs when there are drafts and Instincts otherwise', () => {
  expect(pendingReviewTab({ draftSpecs: 2, unverifiedInstincts: 1 })).toBe('specs')
  expect(pendingReviewTab({ draftSpecs: 0, unverifiedInstincts: 1 })).toBe('instincts')
})

test('lists only what is pending, singular and plural', () => {
  expect(pendingReviewText({ draftSpecs: 0, unverifiedInstincts: 1 })).toBe('1 instinct to review')
  expect(pendingReviewText({ draftSpecs: 2, unverifiedInstincts: 3 })).toBe(
    '2 draft specs to review · 3 instincts to review',
  )
  expect(pendingReviewText({ draftSpecs: 0, unverifiedInstincts: 0 })).toBe('')
})
