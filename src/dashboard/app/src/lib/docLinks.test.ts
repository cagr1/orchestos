import { expect, test } from 'bun:test'
import { docLinks } from './docLinks'

test('relative links become file paths; web links, anchors and images stay', () => {
  expect(docLinks('[DONE.md](DONE.md) y [el plan](docs/plan.md)')).toBe(
    '`DONE.md` y el plan (`docs/plan.md`)',
  )
  const same = '[web](https://a.b) [ancla](#x) ![foto](a.png) - [ ] item (nota)'
  expect(docLinks(same)).toBe(same)
})
