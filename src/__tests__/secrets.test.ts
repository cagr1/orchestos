import { describe, expect, it } from 'bun:test'
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { errorResponse } from '../dashboard/http.ts'
import { RunLogger } from '../run/logger.ts'
import { findSecrets, redactSensitive } from '../security/secrets.ts'

describe('secret detection and redaction', () => {
  it('detects provider keys, bearer tokens, private keys, and credential assignments', () => {
    const providerKey = ['sk-or-v1-', '12345678901234567890123456789012'].join('')
    const bearer = ['Bearer ', 'abcdefghijklmnopqrstuvwxyz123456'].join('')
    const privateKey = [
      '-----BEGIN RSA ',
      'PRIVATE KEY-----',
      'secret',
      '-----END RSA ',
      'PRIVATE KEY-----',
    ].join('\n')
    const credentialName = ['pass', 'word'].join('')
    const credentialValue = ['correct-horse-', 'battery-staple-1234'].join('')
    const text = [
      `OPENROUTER_API_KEY=${providerKey}`,
      `Authorization: ${bearer}`,
      privateKey,
      `${credentialName} = "${credentialValue}"`,
    ].join('\n')

    expect(
      findSecrets(text)
        .map((finding) => finding.kind)
        .sort(),
    ).toEqual(['bearer-token', 'credential-assignment', 'private-key', 'provider-key'])
  })

  it('does not flag documented placeholders used by tests and examples', () => {
    const text =
      'OPENROUTER_API_KEY=sk-test-or-key\nTOKEN=example-token-value\npassword=fake-password-value'
    expect(findSecrets(text)).toEqual([])
  })

  it('redacts values without returning their contents', () => {
    const secret = ['sk-or-v1-', '12345678901234567890123456789012'].join('')
    const redacted = redactSensitive(`Authorization: Bearer ${secret}`)
    expect(redacted).not.toContain(secret)
    expect(redacted).toContain('[REDACTED:provider-key]')
  })

  it('redacts prefixed env assignments such as API_TOKEN=… in a command', () => {
    const value = ['qa9', 'Zx81', 'mPq4', 'Lr72', 'Wv'].join('')
    const redacted = redactSensitive(`API_TOKEN=${value} bun run build`)
    expect(redacted).not.toContain(value)
    expect(redacted).toContain('bun run build')
  })

  it('detection does not flag a prefixed name assigned from a variable in code', () => {
    expect(findSecrets('process.env.OPENROUTER_API_KEY = previousOpenrouterKey')).toEqual([])
  })

  it('redacts secrets before writing logs and HTTP errors', async () => {
    const secret = ['sk-or-v1-', '12345678901234567890123456789012'].join('')
    const root = mkdtempSync(join(tmpdir(), 'secrets-log-test-'))
    try {
      const logger = new RunLogger(root, 'secret-fixture')
      logger.error(`provider failed: ${secret}`)
      const log = readFileSync(join(root, 'runs', readdirSync(join(root, 'runs'))[0]!), 'utf8')
      expect(log).not.toContain(secret)
      expect(log).toContain('[REDACTED:provider-key]')

      const response = errorResponse(`provider failed: ${secret}`, 502)
      const body = (await response.json()) as { error: string }
      expect(body.error).not.toContain(secret)
      expect(body.error).toContain('[REDACTED:provider-key]')
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('detects a PKCS#8 private key without a key type', () => {
    const key = ['-----BEGIN ', 'PRIVATE KEY-----\nsecret\n-----END ', 'PRIVATE KEY-----'].join('')
    expect(findSecrets(key).map((finding) => finding.kind)).toEqual(['private-key'])
  })
})
