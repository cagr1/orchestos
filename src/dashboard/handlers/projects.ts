import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'
import {
  deleteProject,
  getProjectById,
  listProjects,
  type ProjectSettings,
  purgeProject,
  type ProjectRow as StoredProjectRow,
  updateProjectSettings,
} from '../../db/projects.ts'
import { stopProjectPreviewProxies } from '../../preview/proxy.ts'
import { ensureProject } from '../../projects/ensure.ts'
import { releaseProjectFolders } from '../../run/executors/codex-app-server.ts'
import { excludeRuntimeArtifacts } from '../../run/git-exclude.ts'
import { errorResponse, jsonResponse } from '../http.ts'
import type { ProjectRow } from '../types.ts'
import { stopProjectChatTurns } from './chat-turn-registry.ts'

export function currentBranch(root: string): string | undefined {
  try {
    const result = Bun.spawnSync(['git', '-C', root, 'rev-parse', '--abbrev-ref', 'HEAD'], {
      stdout: 'pipe',
      stderr: 'ignore',
    })
    if (result.exitCode !== 0) return undefined
    const branch = new TextDecoder().decode(result.stdout).trim()
    return branch && branch !== 'HEAD' ? branch : undefined
  } catch {
    return undefined
  }
}

export function handleApiProjects(): Response {
  const rows = listProjects().map((project) => publicProjectRow(project))
  return jsonResponse(rows)
}

export async function handleApiProjectPatch(req: Request, url: URL): Promise<Response> {
  const id = decodeURIComponent(url.pathname.slice('/api/projects/'.length))
  const project = getProjectById(id)
  if (!project || project.removed_at) return errorResponse('Project not found', 404)
  try {
    const body: unknown = await req.json()
    if (!body || typeof body !== 'object' || Array.isArray(body))
      return errorResponse('Invalid project settings', 400)
    const fields = {
      displayName: 'display_name',
      icon: 'icon',
      baseBranch: 'base_branch',
      setupScript: 'setup_script',
    } as const
    const partial: Partial<ProjectSettings> = {}
    for (const [key, value] of Object.entries(body)) {
      if (!Object.hasOwn(fields, key)) return errorResponse(`Unknown project setting: ${key}`, 400)
      if (value !== null && typeof value !== 'string')
        return errorResponse(`${key} must be a string or null`, 400)
      partial[fields[key as keyof typeof fields]] = value
    }
    const updated = updateProjectSettings(id, partial)
    return updated
      ? jsonResponse(publicProjectRow(updated))
      : errorResponse('Project not found', 404)
  } catch (error) {
    return errorResponse(error instanceof Error ? error.message : String(error), 400)
  }
}

export function handleApiProjectGitInit(url: URL): Response {
  const id = decodeURIComponent(url.pathname.slice('/api/projects/'.length, -'/git-init'.length))
  const project = getProjectById(id)
  if (!project || project.removed_at) return errorResponse('Project not found', 404)
  const run = (args: string[]) =>
    Bun.spawnSync(['git', ...args], {
      cwd: project.path,
      env: { ...process.env },
      stdout: 'pipe',
      stderr: 'pipe',
      stdin: 'ignore',
    })
  try {
    if (
      existsSync(join(project.path, '.git')) &&
      run(['rev-parse', '--verify', 'HEAD']).exitCode === 0
    )
      return errorResponse('Project already has git commits', 409)
    if (!existsSync(join(project.path, '.git'))) {
      const init = run(['init'])
      if (init.exitCode !== 0) return errorResponse(init.stderr.toString().trim(), 422)
    }
    excludeRuntimeArtifacts(project.path)
    const patterns = [
      '.env',
      '.env.*',
      '*.pem',
      '*.key',
      'id_rsa*',
      '*.p12',
      'credentials*.json',
      '.npmrc',
    ]
    const exclude = run(['rev-parse', '--git-path', 'info/exclude'])
    if (exclude.exitCode !== 0) return errorResponse(exclude.stderr.toString().trim(), 422)
    const gitPath = exclude.stdout.toString().trim()
    const excludePath = isAbsolute(gitPath) ? gitPath : resolve(project.path, gitPath)
    mkdirSync(dirname(excludePath), { recursive: true })
    const current = existsSync(excludePath) ? readFileSync(excludePath, 'utf8') : ''
    const lines = current.split(/\r?\n/)
    const additions = patterns.filter((pattern) => !lines.includes(pattern))
    if (additions.length) {
      const prefix = current.length && !current.endsWith('\n') ? '\n' : ''
      writeFileSync(
        excludePath,
        `${current}${prefix}# Files that may contain secrets\n${additions.join('\n')}\n`,
      )
    }
    const ignored = run(['ls-files', '--others', '--ignored', '--exclude-standard', '-z'])
    if (ignored.exitCode !== 0) return errorResponse(ignored.stderr.toString().trim(), 422)
    const excluded = ignored.stdout
      .toString()
      .split('\0')
      .filter(
        (file) => file && patterns.some((pattern) => new Bun.Glob(pattern).match(basename(file))),
      )
    const staged = run(['diff', '--cached', '--name-only', '-z'])
    if (staged.exitCode !== 0) return errorResponse(staged.stderr.toString().trim(), 422)
    const stagedSecrets = staged.stdout
      .toString()
      .split('\0')
      .filter(
        (file) => file && patterns.some((pattern) => new Bun.Glob(pattern).match(basename(file))),
      )
    if (stagedSecrets.length) {
      return errorResponse(
        `Staged files may contain secrets: ${stagedSecrets.join(', ')}. Unstage them (git rm --cached <file>) or make the first commit yourself.`,
        422,
      )
    }
    for (const args of [
      ['add', '-A'],
      ['commit', '--allow-empty', '-m', 'Initial commit'],
    ]) {
      const result = run(args)
      if (result.exitCode !== 0) return errorResponse(result.stderr.toString().trim(), 422)
    }
    const head = run(['rev-parse', '--short', 'HEAD'])
    if (head.exitCode !== 0) return errorResponse(head.stderr.toString().trim(), 422)
    return jsonResponse({ ok: true, commit: head.stdout.toString().trim(), excluded })
  } catch (error) {
    return errorResponse(error instanceof Error ? error.message : String(error), 422)
  }
}

export function handleApiProjectBranches(url: URL): Response {
  const id = decodeURIComponent(url.pathname.slice('/api/projects/'.length, -'/branches'.length))
  const project = getProjectById(id)
  if (!project || project.removed_at) return errorResponse('Project not found', 404)
  const result = Bun.spawnSync(
    ['git', '-C', project.path, 'for-each-ref', '--format=%(refname:short)', 'refs/heads/'],
    { stdout: 'pipe', stderr: 'ignore' },
  )
  return jsonResponse({
    branches:
      result.exitCode === 0 ? result.stdout.toString().trim().split('\n').filter(Boolean) : [],
  })
}

export async function handleApiProjectDelete(url: URL): Promise<Response> {
  const id = decodeURIComponent(url.pathname.slice('/api/projects/'.length))
  if (!id || id.length > 128) return errorResponse('Invalid project id', 400)
  if (!getProjectById(id)) return errorResponse('Project not found', 404)
  void stopProjectPreviewProxies(id)
  stopProjectChatTurns(id)
  await releaseProjectFolders()
  return deleteProject(id) ? jsonResponse({ ok: true }) : errorResponse('Project not found', 404)
}

export async function handleApiProjectPurge(url: URL): Promise<Response> {
  const id = decodeURIComponent(url.pathname.slice('/api/projects/'.length, -'/purge'.length))
  if (!id || id.length > 128) return errorResponse('Invalid project id', 400)
  void stopProjectPreviewProxies(id)
  stopProjectChatTurns(id)
  await releaseProjectFolders()
  return purgeProject(id) ? jsonResponse({ ok: true }) : errorResponse('Project not found', 404)
}

type ChooseProjectFolder = () => Promise<string | null>
type PlatformProbe = () => NodeJS.Platform

function publicProjectRow(
  project: StoredProjectRow,
  branch: (root: string) => string | undefined = currentBranch,
): ProjectRow {
  return {
    id: project.id,
    path: project.path,
    stackProfile: project.stack_profile,
    lastUpdated: project.last_updated,
    branch: branch(project.path),
    displayName: project.display_name,
    icon: project.icon,
    baseBranch: project.base_branch,
    setupScript: project.setup_script,
  }
}

// WIN.8: native Windows picker. WIN.12: the dashboard is a background process and Windows' foreground lock kept
// the dialog behind the browser. The owner form must be shown (invisible, topmost) and a synthetic Alt keypress
// lifts the lock before SetForegroundWindow (measured: without it the browser stays in front). The script travels
// as -EncodedCommand, so no quoting reaches argv.
const WINDOWS_PICKER_CANCELLED = 2
const WINDOWS_FOLDER_PICKER = [
  "$ErrorActionPreference = 'Stop'",
  '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
  'Add-Type -AssemblyName System.Windows.Forms',
  `Add-Type -Name Fg -Namespace OrchestOS -MemberDefinition '[DllImport("user32.dll")] public static extern bool SetForegroundWindow(System.IntPtr h); [DllImport("user32.dll")] public static extern void keybd_event(byte k, byte s, uint f, System.UIntPtr e);'`,
  "$owner = New-Object System.Windows.Forms.Form -Property @{ TopMost = $true; ShowInTaskbar = $false; Opacity = 0; FormBorderStyle = 'None'; StartPosition = 'CenterScreen'; Width = 1; Height = 1 }",
  '$owner.Show()',
  '[OrchestOS.Fg]::keybd_event(0x12, 0, 0, [UIntPtr]::Zero)',
  '[OrchestOS.Fg]::keybd_event(0x12, 0, 2, [UIntPtr]::Zero)',
  '[void][OrchestOS.Fg]::SetForegroundWindow($owner.Handle)',
  '$owner.Activate()',
  '$dialog = New-Object System.Windows.Forms.FolderBrowserDialog',
  "$dialog.Description = 'Choose a project folder'",
  '$result = $dialog.ShowDialog($owner)',
  '$owner.Dispose()',
  `if ($result -ne [System.Windows.Forms.DialogResult]::OK) { exit ${WINDOWS_PICKER_CANCELLED} }`,
  '[Console]::Out.Write($dialog.SelectedPath)',
].join('\n')
const WINDOWS_FOLDER_PICKER_ENCODED = Buffer.from(WINDOWS_FOLDER_PICKER, 'utf16le').toString(
  'base64',
)
const NATIVE_PICKER_PLATFORMS: readonly NodeJS.Platform[] = ['darwin', 'win32']
const PICKER_UNAVAILABLE = 'Native folder selection is only available on macOS and Windows'

/**
 * The native selector is the trust boundary: Bun.spawn receives fixed argv and
 * never shell mode or any path supplied by the browser.
 */
async function nativeChooseProjectFolder(): Promise<string | null> {
  const windows = process.platform === 'win32'
  const argv = windows
    ? ['powershell.exe', '-NoProfile', '-STA', '-EncodedCommand', WINDOWS_FOLDER_PICKER_ENCODED]
    : [
        'osascript',
        '-e',
        'tell application "Finder" to activate\nPOSIX path of (choose folder with prompt "Choose a project folder")',
      ]
  const proc = Bun.spawn(argv, { stdout: 'pipe', stderr: 'pipe' })
  const [exitCode, stdout, stderr] = await Promise.all([
    proc.exited,
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
  ])
  if (exitCode !== 0) {
    if (windows ? exitCode === WINDOWS_PICKER_CANCELLED : /user canceled/i.test(stderr)) return null
    throw new Error(`Native folder selection failed: ${stderr.trim() || `exit ${exitCode}`}`)
  }
  const root = stdout.trim()
  if (!root) throw new Error('Native folder selector returned no path')
  return root
}

export async function handleApiProjectChoose(
  chooseProjectFolder: ChooseProjectFolder = nativeChooseProjectFolder,
  platform: PlatformProbe = () => process.platform,
): Promise<Response> {
  if (!NATIVE_PICKER_PLATFORMS.includes(platform())) return errorResponse(PICKER_UNAVAILABLE, 501)

  try {
    const selected = await chooseProjectFolder()
    if (selected === null) return jsonResponse({ cancelled: true })

    const root = realpathSync(selected)
    if (!statSync(root).isDirectory()) throw new Error('Selected path is not a directory')
    return jsonResponse(publicProjectRow(await ensureProject(root)))
  } catch (error) {
    return errorResponse(error instanceof Error ? error.message : String(error), 500)
  }
}

// The picker for a clone location does not register that parent as a project.
export async function handleApiProjectCloneLocation(
  choose: boolean,
  chooseFolder: ChooseProjectFolder = nativeChooseProjectFolder,
  platform: PlatformProbe = () => process.platform,
): Promise<Response> {
  if (!choose) return jsonResponse({ parentDir: homedir() })
  if (!NATIVE_PICKER_PLATFORMS.includes(platform())) return errorResponse(PICKER_UNAVAILABLE, 501)
  try {
    const selected = await chooseFolder()
    if (selected === null) return jsonResponse({ cancelled: true })
    const parentDir = realpathSync(selected)
    if (!statSync(parentDir).isDirectory())
      return errorResponse('Clone location must be a directory', 400)
    return jsonResponse({ parentDir })
  } catch (error) {
    return errorResponse(error instanceof Error ? error.message : String(error), 500)
  }
}

type CloneProject = (url: string, destination: string) => Promise<void>

async function nativeCloneProject(url: string, destination: string): Promise<void> {
  const proc = Bun.spawn(['git', 'clone', '--', url, destination], {
    stdout: 'ignore',
    stderr: 'pipe',
    stdin: 'ignore',
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
  })
  let timedOut = false
  const timeout = setTimeout(() => {
    timedOut = true
    proc.kill('SIGKILL')
  }, 45_000)
  // Drain the stream, but retain at most 2 KiB even if git emits enormous diagnostics.
  const stderr = (async () => {
    const reader = proc.stderr.getReader()
    let retained = new Uint8Array(0)
    try {
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        const chunk = value.subarray(0, Math.max(0, 2048 - retained.length))
        const next = new Uint8Array(retained.length + chunk.length)
        next.set(retained)
        next.set(chunk, retained.length)
        retained = next
      }
    } finally {
      reader.releaseLock()
    }
    return new TextDecoder().decode(retained, { stream: true })
  })()
  try {
    const [code, message] = await Promise.all([proc.exited, stderr])
    if (timedOut) throw new Error('Git clone timed out')
    if (code !== 0) throw new Error(message.trim() || `Git clone failed (exit ${code})`)
  } finally {
    clearTimeout(timeout)
  }
}

export function cloneRepoName(url: string): string | null {
  if (!url || url.startsWith('-') || /[\s\0]/.test(url)) return null
  let path: string
  const scp = /^git@[^/:]+:([^?#]+\/[^/?#]+)$/.exec(url)
  if (scp) path = scp[1] ?? ''
  else {
    try {
      const parsed = new URL(url)
      const fileFixture =
        parsed.protocol === 'file:' && process.env.ORCHESTOS_TEST_PROJECT_CLONE_FILE === '1'
      if (!fileFixture && (!['https:', 'ssh:'].includes(parsed.protocol) || !parsed.hostname))
        return null
      if (parsed.search || parsed.hash) return null
      path = parsed.pathname
    } catch {
      return null
    }
  }
  try {
    const name = decodeURIComponent(path.split('/').pop() ?? '').replace(/\.git$/, '')
    return name && name !== '.' && name !== '..' && !/[/\\\0]/.test(name) ? name : null
  } catch {
    return null
  }
}

export async function handleApiProjectClone(
  req: Request,
  clone: CloneProject = nativeCloneProject,
  branch: (root: string) => string | undefined = currentBranch,
): Promise<Response> {
  let body: unknown
  try {
    body = await req.json()
  } catch {
    return errorResponse('Invalid JSON body', 400)
  }
  if (!body || typeof body !== 'object' || Array.isArray(body))
    return errorResponse('Invalid clone request', 400)
  const { url, parentDir } = body as { url?: unknown; parentDir?: unknown }
  const name = typeof url === 'string' ? cloneRepoName(url) : null
  if (!name || typeof url !== 'string') return errorResponse('Invalid Git URL', 400)
  if (typeof parentDir !== 'string' || !parentDir.trim())
    return errorResponse('Clone location must be a directory', 400)
  let parent: string
  try {
    const expanded =
      parentDir === '~'
        ? homedir()
        : parentDir.startsWith('~/')
          ? join(homedir(), parentDir.slice(2))
          : parentDir
    parent = realpathSync(resolve(expanded))
    if (!statSync(parent).isDirectory())
      return errorResponse('Clone location must be a directory', 400)
  } catch {
    return errorResponse('Clone location must be an existing directory', 400)
  }
  const destination = join(parent, name)
  // mkdir is exclusive: a concurrent request cannot claim or delete this destination.
  try {
    mkdirSync(destination)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST')
      return errorResponse('Destination folder already exists', 409)
    return errorResponse('Could not create destination folder', 500)
  }
  const created = lstatSync(destination)
  try {
    await clone(url, destination)
    return jsonResponse(publicProjectRow(await ensureProject(realpathSync(destination)), branch))
  } catch (error) {
    try {
      const current = lstatSync(destination)
      if (current.ino === created.ino && current.dev === created.dev && current.isDirectory())
        rmSync(destination, { recursive: true, force: true })
    } catch {
      /* The clone may already have removed its directory. */
    }
    const message = error instanceof Error ? error.message : String(error)
    return errorResponse(
      new TextDecoder().decode(Buffer.from(message).subarray(0, 2048), { stream: true }),
      500,
    )
  }
}
