import { expect, test } from 'bun:test'
import { buildCodexArgs, buildCodexChatArgs } from './codex'
import { buildClaudeChatArgs, CLAUDE_CHAT_BOUNDARY_FLAGS } from './external'

test('NORTE.2.3: Dev Claude tools follow each message approval mode', () => {
  for (const mode of ['auto-edit', 'full', 'supervised', undefined] as const) {
    const args = buildClaudeChatArgs(
      'system',
      'sonnet',
      'medium',
      '/settings',
      '/project',
      undefined,
      'session',
      undefined,
      false,
      false,
      [],
      mode,
    )
    expect(args[args.indexOf('--tools') + 1]).toBe(
      mode === 'full'
        ? 'Read,Glob,Grep,Edit,Write,Bash,WebSearch,WebFetch'
        : mode === 'auto-edit'
          ? 'Read,Glob,Grep,Edit,Write,WebSearch,WebFetch'
          : 'Read,Glob,Grep',
    )
    // USO.102 — `-p` deniega las herramientas web sin aprobación previa.
    if (mode === 'full' || mode === 'auto-edit')
      expect(args[args.indexOf('--allowedTools') + 1]).toBe(
        mode === 'full' ? 'Bash,WebSearch,WebFetch' : 'WebSearch,WebFetch',
      )
    for (const flag of CLAUDE_CHAT_BOUNDARY_FLAGS) expect(args).toContain(flag)
    expect(args[args.indexOf('--settings') + 1]).toBe('/settings')
    expect(args).toContain('--resume')
  }
})

test('NORTE.2.3: Dev Codex exec allows writes only for writable turns', () => {
  for (const canEdit of [false, true]) {
    const args = buildCodexChatArgs('prompt', undefined, undefined, [], undefined, false, canEdit)
    expect(args[args.indexOf('--sandbox') + 1]).toBe(canEdit ? 'workspace-write' : 'read-only')
  }
})

test('Claude cut permits only the specified git commands and NEXT.md edits', () => {
  const args = (cut?: boolean) =>
    buildClaudeChatArgs(
      'system',
      'sonnet',
      'medium',
      '/settings',
      '/project',
      undefined,
      'session',
      undefined,
      false,
      cut,
    )
  expect(args()).toEqual(args(false))
  expect(args()).not.toContain('--allowedTools')
  expect(args()[args().indexOf('--tools') + 1]).toBe('Read,Glob,Grep')
  const cut = args(true)
  expect(cut[cut.indexOf('--tools') + 1]).toBe('Read,Glob,Grep,Edit,Write,Bash')
  expect(cut[cut.indexOf('--allowedTools') + 1]!.split(',')).toEqual([
    'Bash(git status:*)',
    'Bash(git diff:*)',
    'Bash(git log:*)',
    'Bash(git rev-parse:*)',
    'Bash(git add:*)',
    'Bash(git commit:*)',
    'Bash(git push:*)',
    'Edit(NEXT.md)',
    'Write(NEXT.md)',
  ])
  for (const flag of CLAUDE_CHAT_BOUNDARY_FLAGS) expect(cut).toContain(flag)
  expect(cut).not.toContain('--dangerously-skip-permissions')
  expect(cut).not.toContain('--permission-mode')
  expect(cut).toContain('--resume')
})

test('Codex tasks and cut use network while ordinary chat stays read-only', () => {
  const task = buildCodexArgs('install dependencies')
  expect(task[task.indexOf('--sandbox') + 1]).toBe('workspace-write')
  expect(task).toContain('sandbox_workspace_write.network_access=true')
  const args = (cut?: boolean) =>
    buildCodexChatArgs('prompt', 'gpt', 'medium', ['/image.png'], undefined, cut)
  expect(args()).toEqual(args(false))
  const normal = args()
  expect(normal[normal.indexOf('--sandbox') + 1]).toBe('read-only')
  expect(normal).not.toContain('sandbox_workspace_write.network_access=true')
  const cut = args(true)
  expect(cut[cut.indexOf('--sandbox') + 1]).toBe('workspace-write')
  expect(cut).toContain('sandbox_workspace_write.network_access=true')
  expect(cut).toContain('/image.png')
  expect(cut).not.toContain('danger-full-access')
})
