import { tn } from '../../i18n'

type Pending = { unverifiedInstincts: number }

export const pendingReviewText = ({ unverifiedInstincts: n }: Pending) =>
  n ? tn(n, '{count} lesson to review', '{count} lessons to review') : ''
