type Pending = { unverifiedInstincts: number }

export const pendingReviewText = ({ unverifiedInstincts: n }: Pending) =>
  n ? `${n} lesson${n === 1 ? '' : 's'} to review` : ''
