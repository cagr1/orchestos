export type BrowserInstallState =
  | { state: 'idle' }
  | { state: 'running' }
  | { state: 'done' }
  | { state: 'failed'; message: string }

export type BrowserInstallRunner = (
  command: string[],
  env: Record<string, string | undefined>,
) => Promise<{ exitCode: number; output: string }>

const spawnRunner: BrowserInstallRunner = async (command, env) => {
  const proc = Bun.spawn(command, { env, stdout: 'pipe', stderr: 'pipe' })
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ])
  return { exitCode, output: `${stdout}${stderr}`.trim() }
}

let state: BrowserInstallState = { state: 'idle' }
let running: Promise<void> | null = null

export function browserInstallState(): BrowserInstallState {
  return state
}

export function resetBrowserInstall(): void {
  state = { state: 'idle' }
  running = null
}

/** Una instalación a la vez: una segunda llamada devuelve la que ya corre. */
export function startBrowserInstall(runner: BrowserInstallRunner = spawnRunner): Promise<void> {
  if (running) return running
  state = { state: 'running' }
  running = runner([process.execPath, 'x', 'playwright', 'install', 'chromium'], process.env)
    .then(({ exitCode, output }) => {
      state =
        exitCode === 0
          ? { state: 'done' }
          : {
              state: 'failed',
              message: output.split('\n').slice(-3).join('\n') || `exit ${exitCode}`,
            }
    })
    .catch((error) => {
      state = { state: 'failed', message: error instanceof Error ? error.message : String(error) }
    })
    .finally(() => {
      running = null
    })
  return running
}
