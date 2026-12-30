type Pending = { draftSpecs: number; unverifiedInstincts: number }

const count = (n: number, noun: string) => (n ? `${n} ${noun}${n === 1 ? '' : 's'} to review` : '')

export const pendingReviewText = ({ draftSpecs, unverifiedInstincts }: Pending) =>
  [count(draftSpecs, 'draft spec'), count(unverifiedInstincts, 'instinct')]
    .filter(Boolean)
    .join(' · ')

/** Pestaña de proyecto que abre "Review": la que tiene algo pendiente. */
export const pendingReviewTab = ({ draftSpecs }: Pending) =>
  draftSpecs > 0 ? ('specs' as const) : ('instincts' as const)
