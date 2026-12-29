import { afterEach, describe, expect, it } from 'bun:test'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runChecks, runOneCheck } from '../run/checks.ts'
import { enforceContract } from '../run/contract.ts'
import {
  cliChildEnv,
  isSafeRelPath,
  PathPolicyError,
  resolveProjectCwd,
  resolveProjectPath,
  safeChildEnv,
} from '../run/path-policy.ts'

const roots: string[] = []
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'orchestos-path-policy-'))
  roots.push(root)
  mkdirSync(join(root, 'src'))
  writeFileSync(join(root, 'src', 'safe.txt'), 'safe')
  return root
}

describe('path policy — traversal matrix', () => {
  it.each([
    '../outside',
    '/tmp/outside',
    'src/../../outside',
    '%2e%2e/outside',
    '%252e%252e/outside',
  ])('rejects traversal or absolute path %s', (path) => {
    expect(isSafeRelPath(path)).toBe(false)
  })

  it('rejects a symlink whose target leaves the project', () => {
    const root = makeRoot()
    const outside = mkdtempSync(join(tmpdir(), 'orchestos-path-outside-'))
    roots.push(outside)
    symlinkSync(outside, join(root, 'escape'))

    expect(() => resolveProjectPath(root, 'escape/payload', 'write')).toThrow(PathPolicyError)
    expect(() =>
      enforceContract(root, { files: [{ path: 'escape/payload', content: 'blocked' }] }, [
        'escape/payload',
      ]),
    ).toThrow(PathPolicyError)
  })

  it('rejects writing through an in-project symlink too', () => {
    const root = makeRoot()
    symlinkSync(join(root, 'src'), join(root, 'alias'))
    expect(() => resolveProjectPath(root, 'alias/new.txt', 'write')).toThrow(/symlink/)
  })

  it('accepts a normal nested path and cwd only inside the project', () => {
    const root = makeRoot()
    expect(resolveProjectPath(root, 'src/new.txt', 'write')).toBe(
      join(realpathSync.native(root), 'src', 'new.txt'),
    )
    expect(resolveProjectCwd(root, 'src')).toBe(join(realpathSync.native(root), 'src'))
    expect(() => resolveProjectCwd(root, '../')).toThrow(PathPolicyError)
  })

  it('does not interpret command metacharacters as shell syntax', async () => {
    const root = makeRoot()
    const marker = join(root, 'injected.txt')
    const logger = { error() {} } as any
    // `/` en el formato: printf leería `\U` de una ruta de Windows como escape.
    const shown = marker.replaceAll('\\', '/')
    const results = await runChecks([{ cmd: `printf 'safe; touch ${shown}'` }], root, logger)
    expect(results[0]?.exitCode).toBe(0)
    expect(existsSync(marker)).toBe(false)
    expect(results[0]?.stdout).toContain('safe; touch')
  })

  it('does not pass an arbitrary parent secret to a check process', async () => {
    const root = makeRoot()
    const logger = { error() {} } as any
    const previous = process.env.INTERNAL_TEST_SECRET
    process.env.INTERNAL_TEST_SECRET = 'not-secret'
    try {
      const results = await runChecks([{ cmd: 'env' }], root, logger)
      expect(results[0]?.exitCode).toBe(0)
      expect(results[0]?.stdout).not.toContain('INTERNAL_TEST_SECRET=')
    } finally {
      if (previous === undefined) delete process.env.INTERNAL_TEST_SECRET
      else process.env.INTERNAL_TEST_SECRET = previous
    }
  })

  it('confines command path arguments to the real project root', async () => {
    const root = makeRoot()
    const outside = mkdtempSync(join(tmpdir(), 'orchestos-command-outside-'))
    roots.push(outside)
    writeFileSync(join(outside, 'secret.txt'), 'secret')
    symlinkSync(join(outside, 'secret.txt'), join(root, 'src', 'escape.txt'))
    const logger = { error() {} } as any

    const rejected = await runChecks([{ cmd: 'cat ../secret.txt' }], root, logger)
    expect(rejected[0]).toMatchObject({
      exitCode: 1,
      stderr: 'path outside project: ../secret.txt',
    })

    const symlinkRejected = await runChecks([{ cmd: 'cat src/escape.txt' }], root, logger)
    expect(symlinkRejected[0]).toMatchObject({
      exitCode: 1,
      stderr: 'path outside project: src/escape.txt',
    })

    const accepted = await runChecks([{ cmd: 'ls src' }], root, logger)
    expect(accepted[0]?.exitCode).toBe(0)

    writeFileSync(join(root, 'package.json'), '{"name":"fixture"}')
    const cwdSrc = await runOneCheck({ cmd: 'cat ../package.json', cwd: 'src' }, root)
    expect(cwdSrc.exitCode).toBe(0)
    expect(cwdSrc.stdout).toContain('fixture')

    const optionPath = await runOneCheck({ cmd: 'cat --x=../secret.txt' }, root)
    expect(optionPath).toMatchObject({
      exitCode: 1,
      stderr: 'path outside project: --x=../secret.txt',
    })
  })
})

describe('child process environment', () => {
  const source = {
    PATH: '/bin',
    HOME: '/home/fixture',
    ORCHESTOS_HOME: '/home/fixture/.orchestos',
    ORCHESTOS_DASHBOARD_TOKEN: ['fixture', 'dashboard'].join('-'),
    ORCHESTOS_API_KEY: ['fixture', 'key'].join('-'),
    ORCHESTOS_SECRET_FILE: 'secret-file',
    ORCHESTOS_PASSWORD: ['fixture', 'password'].join('-'),
    ANTHROPIC_API_KEY: ['fixture', 'anthropic'].join('-'),
    OPENAI_API_KEY: ['fixture', 'openai'].join('-'),
    OPENROUTER_API_KEY: ['fixture', 'openrouter'].join('-'),
    GOOGLE_API_KEY: ['fixture', 'google'].join('-'),
    GITHUB_TOKEN: ['fixture', 'github'].join('-'),
    CUSTOM_VAR: 'custom',
    UNDEFINED_VAR: undefined,
  }
  const base = {
    PATH: source.PATH,
    HOME: source.HOME,
    ORCHESTOS_HOME: source.ORCHESTOS_HOME,
  }

  it('keeps safe variables and excludes provider keys and OrchestOS secrets', () => {
    expect(safeChildEnv(source)).toEqual(base)
  })

  it('keeps explicitly named variables without restoring OrchestOS secrets or undefined values', () => {
    expect(
      safeChildEnv(source, ['CUSTOM_VAR', 'UNDEFINED_VAR', 'ORCHESTOS_DASHBOARD_TOKEN']),
    ).toEqual({ ...base, CUSTOM_VAR: source.CUSTOM_VAR })
  })

  it.each(['claude', 'codex', 'opencode', 'custom-cli'])(
    'keeps only provider keys for %s',
    (cli) => {
      const keys =
        cli === 'claude'
          ? ['ANTHROPIC_API_KEY']
          : cli === 'codex'
            ? ['OPENAI_API_KEY']
            : ['ANTHROPIC_API_KEY', 'OPENAI_API_KEY', 'OPENROUTER_API_KEY', 'GOOGLE_API_KEY']
      expect(cliChildEnv(cli, source)).toEqual({
        ...base,
        ...Object.fromEntries(keys.map((key) => [key, source[key as keyof typeof source]])),
      })
    },
  )
})

it('Windows children keep the system folders, whatever the case, and still no secrets', () => {
  const env = {
    Path: 'C:\\bin',
    APPDATA: 'C:\\a',
    'ProgramFiles(x86)': 'C:\\p86',
    SystemRoot: 'C:\\Windows',
    GITHUB_TOKEN: 'x',
    ORCHESTOS_DASHBOARD_TOKEN: 'x',
  }
  expect(Object.keys(safeChildEnv(env, [], 'win32'))).toEqual([
    'Path',
    'APPDATA',
    'ProgramFiles(x86)',
    'SystemRoot',
  ])
  expect(safeChildEnv(env, [], 'darwin')).toEqual({})
})
