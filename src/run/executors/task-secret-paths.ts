import { accessSync, constants } from 'node:fs'
import { homedir, userInfo } from 'node:os'
import { join } from 'node:path'

const OPENCODE_AUTH_PATH = '~/.local/share/opencode/auth.json'

export const TASK_SECRET_PATHS = [
  '~/.orchestos/.env',
  '~/.orchestos/dashboard-token',
  '~/.ssh',
  '~/.aws',
  '~/.netrc',
  '~/.config/gh',
  '~/.codex/auth.json',
  OPENCODE_AUTH_PATH,
] as const

// On Windows the Codex sandbox rewrites the ACLs of every writable root before the first command. With
// the whole home that takes longer than the idle limit, so the turn never starts.
export function codexHomeRoots(platform = process.platform): string[] {
  return platform === 'win32' ? [] : [homedir()]
}

export function codexTaskPermissionArgs(
  networkEnabled: boolean,
  platform = process.platform,
): string[] {
  const filesystem = [
    '":cwd"="write"',
    ...(codexHomeRoots(platform).length ? ['"~"="write"'] : []),
    ...TASK_SECRET_PATHS.map((path) => `${JSON.stringify(path)}="deny"`),
  ]
  return [
    '-c',
    'default_permissions="orchestos"',
    '-c',
    `permissions.orchestos={extends=":workspace", network={enabled=${networkEnabled}}, filesystem={${filesystem.join(', ')}}}`,
  ]
}

const SANDBOX_EXEC = '/usr/bin/sandbox-exec'

function isExecutable(path: string): boolean {
  try {
    accessSync(path, constants.X_OK)
    return true
  } catch {
    return false
  }
}

export function opencodeTaskCommand(
  command: string[],
  env: { HOME?: string },
  platform = process.platform,
  hasSandboxExec = isExecutable,
): string[] {
  if (platform !== 'darwin') return command
  if (!hasSandboxExec(SANDBOX_EXEC)) {
    console.warn('[opencode] sandbox-exec unavailable; task secret reads are unrestricted')
    return command
  }

  // A redirected HOME must not leave the account's real home readable.
  const homes = [...new Set([env.HOME || homedir(), userInfo().homedir])]
  const filters = homes.flatMap((home) =>
    TASK_SECRET_PATHS.filter((path) => path !== OPENCODE_AUTH_PATH).map(
      (path) => `(subpath ${JSON.stringify(join(home, path.slice(2)))})`,
    ),
  )
  const profile = `(version 1)(allow default)(deny file-read* ${filters.join(' ')})`
  return [SANDBOX_EXEC, '-p', profile, ...command]
}
