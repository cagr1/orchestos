import { expect, it } from 'bun:test'
import { classifyCheckFailure } from './check-failure.ts'
import { PathPolicyError } from './path-policy.ts'
import { VerificationDenied } from './verification.ts'

const failedCheck = {
  cmd: 'test',
  exitCode: 1,
  stdout: '',
  stderr: '',
  elapsedMs: 5,
  timedOut: false,
}

it.each([
  ['exit 127', { ...failedCheck, exitCode: 127 }, { verifier: 'command not found (exit 127)' }],
  [
    'spawn ENOENT',
    Object.assign(new Error('spawn tool ENOENT'), { code: 'ENOENT' }),
    { verifier: 'spawn tool ENOENT' },
  ],
  ['verification denied', new VerificationDenied('no sandbox'), { verifier: 'no sandbox' }],
  [
    'path denied',
    new PathPolicyError('path outside project'),
    { verifier: 'path outside project' },
  ],
  [
    'shell diagnostic',
    { ...failedCheck, exitCode: 127, stderr: 'sh: tool: command not found' },
    { verifier: 'sh: tool: command not found' },
  ],
  [
    'missing binary',
    { ...failedCheck, exitCode: 127, stderr: 'codex binary "codex" not found in PATH.' },
    { verifier: 'codex binary "codex" not found in PATH.' },
  ],
  [
    'setup timeout',
    { ...failedCheck, timedOut: true, verifierFailure: 'verification setup timed out' },
    { verifier: 'verification setup timed out' },
  ],
  ['unknown timeout', { ...failedCheck, timedOut: true, exitCode: 127 }, 'executor'],
  [
    'binary present, exit 1',
    { ...failedCheck, version: '1.0', stderr: 'AssertionError: command not found' },
    'executor',
  ],
  ['assertion with missing file', { ...failedCheck, stderr: 'Error: not found' }, 'executor'],
  [
    'project output that mentions PATH, exit 1',
    { ...failedCheck, stderr: 'tool not found in PATH' },
    'executor',
  ],
  [
    'cwd the executor had to create',
    new PathPolicyError('command cwd is not a directory: build'),
    'executor',
  ],
] as const)('classifies %s', (_name, input, expected) => {
  expect(classifyCheckFailure(input)).toEqual(expected)
})
