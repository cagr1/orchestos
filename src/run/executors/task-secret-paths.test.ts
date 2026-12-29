import { expect, spyOn, test } from 'bun:test'
import { buildCodexArgs, buildCodexResumeArgs } from './codex.ts'
import { CLAUDE_TASK_SETTINGS, claudeSecretRules } from './external.ts'
import {
  codexHomeRoots,
  codexTaskPermissionArgs,
  opencodeTaskCommand,
} from './task-secret-paths.ts'

test('Codex may write the home everywhere except on Windows', () => {
  const profile = (platform: NodeJS.Platform) => codexTaskPermissionArgs(true, platform).join(' ')
  expect(profile('darwin')).toContain('"~"="write"')
  expect(profile('win32')).not.toContain('"~"="write"')
  expect(profile('win32')).toContain('":cwd"="write"')
  expect(profile('win32')).toContain('"~/.ssh"="deny"')
  expect(codexHomeRoots('linux')).toHaveLength(1)
  expect(codexHomeRoots('win32')).toEqual([])
})

test('Claude denies the secret paths by rule only on Windows, where it has no sandbox', () => {
  const rules = claudeSecretRules('win32').permissions?.deny
  expect(rules).toContain('Read(~/.ssh/**)')
  expect(rules).toContain('Read(~/.codex/auth.json)')
  expect(claudeSecretRules('darwin')).toEqual({})
})

// Los perfiles sandbox de macOS usan rutas POSIX; el host Windows reescribe sus separadores.
test.skipIf(process.platform === 'win32')(
  'task sandboxes share Claude secret paths except for OpenCode authentication',
  () => {
    const claudePaths: string[] = JSON.parse(CLAUDE_TASK_SETTINGS).sandbox.filesystem.denyRead
    expect(claudePaths).toHaveLength(8)
    for (const args of [buildCodexArgs('prompt'), buildCodexResumeArgs('thread')]) {
      expect(args).toContain('default_permissions="orchestos"')
      expect(args).not.toContain('--sandbox')
      const profile = args.find((arg) => arg.startsWith('permissions.orchestos='))!
      const denied = Array.from(profile.matchAll(/"([^"]+)"="deny"/g), (match) => match[1])
      expect(denied).toEqual(claudePaths)
      expect(profile).toContain('":cwd"="write"')
      expect(profile).toContain('network={enabled=true}')
    }

    const env = { HOME: '/Users/Test Space' }
    for (const original of [
      ['opencode', 'run'],
      ['opencode', 'serve'],
    ]) {
      const [binary, flag, profile, ...command] = opencodeTaskCommand(
        original,
        env,
        'darwin',
        () => true,
      )
      expect([binary, flag]).toEqual(['/usr/bin/sandbox-exec', '-p'])
      expect(profile).toContain('(allow default)(deny file-read*')
      expect(command).toEqual(original)
      const denied = Array.from(profile!.matchAll(/\(subpath "([^"]+)"\)/g), (match) => match[1]!)
        .filter((path) => path.startsWith(`${env.HOME}/`))
        .map((path) => path.replace(env.HOME, '~'))
      expect(denied).toEqual(
        claudePaths.filter((path) => path !== '~/.local/share/opencode/auth.json'),
      )
    }
  },
)

test('OpenCode preserves the launch outside macOS and warns if sandbox-exec is missing on macOS', () => {
  const command = ['opencode', 'serve']
  const warn = spyOn(console, 'warn').mockImplementation(() => {})
  try {
    for (const platform of ['linux', 'win32'] as const) {
      expect(opencodeTaskCommand(command, {}, platform, () => true)).toEqual(command)
    }
    expect(warn).not.toHaveBeenCalled()
    expect(opencodeTaskCommand(command, {}, 'darwin', () => false)).toEqual(command)
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('sandbox-exec unavailable'))
  } finally {
    warn.mockRestore()
  }
})

// Los perfiles sandbox de macOS usan rutas POSIX; el host Windows reescribe sus separadores.
test.skipIf(process.platform === 'win32')(
  'OpenCode niega también el home real de la cuenta cuando HOME apunta a otro sitio',
  () => {
    const { userInfo } = require('node:os') as typeof import('node:os')
    const profile = opencodeTaskCommand(
      ['opencode', 'serve'],
      { HOME: '/tmp/other-home' },
      'darwin',
      () => true,
    )[2]!
    expect(profile).toContain('/tmp/other-home/.aws')
    expect(profile).toContain(`${userInfo().homedir}/.aws`)
  },
)
