import { expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import type { RunItem } from '../../types/orchestos'
import { RunResult } from './RunsEvidenceView'

const label = (run: Partial<RunItem>) =>
  renderToStaticMarkup(
    <RunResult
      run={{ failureKind: null, deterministicChecks: [], qaEvaluation: [], ...run } as RunItem}
    />,
  ).replace(/<[^>]+>/g, '')

test('a run result names what happened', () => {
  expect(
    label({ status: 'blocked', failureKind: 'integration_blocked', qaVerdict: 'pass' }),
  ).toContain('Held')
  expect(label({ status: 'failed', failureKind: 'check' })).toContain('Run failed')
  expect(label({ status: 'failed', failureKind: 'qa', qaVerdict: 'fail' })).toContain('QA failed')
  expect(label({ status: 'done', qaVerdict: 'pass' })).toContain('QA passed')
  expect(label({ status: 'done', qaVerdict: null, taskId: '' })).toBe('')
})
