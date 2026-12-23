import { existsSync } from 'node:fs'
import { mkdir, open, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import type { ToolchainProbe } from '../detect/roadmap-profile.ts'
import { dictationProbe, findEngine, MODEL_FILE, modelPath, whisperDir } from './engine.ts'

export type DictationInstallState =
  | { state: 'idle' }
  | { state: 'running' }
  | { state: 'done' }
  | { state: 'failed'; message: string }

export interface DictationStatus {
  ready: boolean
  missing: ('engine' | 'model')[]
  canInstall: boolean
  requirement: string | null
  install: DictationInstallState
}

interface Asset {
  url: string
  sha256: string
}

const ASSETS: { engine: Asset; model: Asset } = {
  engine: {
    url: 'https://github.com/ggml-org/whisper.cpp/releases/download/b5907/whisper-bin-x64.zip',
    sha256: 'ecca07b277d943e9b9f4712856a144b857271a6b333104e511e1988e80db582b',
  },
  model: {
    url: `https://huggingface.co/ggerganov/whisper.cpp/resolve/main/${MODEL_FILE}`,
    sha256: 'ae85e4a935d7a567bd102fe55afc16bb595bdb618e11b2fc7591bc08120411bb',
  },
}

export interface DictationInstallDeps {
  probe?: ToolchainProbe
  dir?: string
  platform?: string
  arch?: string
  run?: (command: string[]) => Promise<{ exitCode: number; output: string }>
  download?: (url: string) => Promise<Response>
  assets?: typeof ASSETS
}

const spawnRun = async (command: string[]) => {
  const proc = Bun.spawn(command, { env: process.env, stdout: 'pipe', stderr: 'pipe' })
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ])
  return { exitCode, output: `${stdout}${stderr}`.trim() }
}

function engineSource(deps: DictationInstallDeps): 'brew' | 'zip' | null {
  const platform = deps.platform ?? process.platform
  if (platform === 'darwin')
    return (deps.probe ?? dictationProbe)('brew', ['--version']) !== null ? 'brew' : null
  return platform === 'win32' && (deps.arch ?? process.arch) === 'x64' ? 'zip' : null
}

let state: DictationInstallState = { state: 'idle' }
let running: Promise<void> | null = null

export function dictationInstallState(): DictationInstallState {
  return state
}

export function resetDictationInstall(): void {
  state = { state: 'idle' }
  running = null
}

export function dictationStatus(deps: DictationInstallDeps = {}): DictationStatus {
  const dir = deps.dir ?? whisperDir()
  const engine = findEngine(deps.probe, dir) !== null
  const missing: DictationStatus['missing'] = []
  if (!engine) missing.push('engine')
  if (!existsSync(modelPath(dir))) missing.push('model')
  const canInstall = engine || engineSource(deps) !== null
  const platform = deps.platform ?? process.platform
  return {
    ready: missing.length === 0,
    missing,
    canInstall,
    requirement: canInstall ? null : platform === 'darwin' ? 'Homebrew' : 'whisper-cli',
    install: state,
  }
}

async function fetchVerified(asset: Asset, target: string, deps: DictationInstallDeps) {
  const partial = `${target}.partial`
  try {
    const response = await (deps.download ?? fetch)(asset.url)
    if (!response.ok || !response.body) throw new Error(`Download failed: HTTP ${response.status}`)
    const hash = new Bun.CryptoHasher('sha256')
    const file = await open(partial, 'w')
    try {
      for await (const chunk of response.body) {
        hash.update(chunk)
        await file.writeFile(chunk)
      }
    } finally {
      await file.close()
    }
    if (hash.digest('hex') !== asset.sha256) throw new Error('Checksum mismatch')
    await rename(partial, target)
  } finally {
    await rm(partial, { force: true })
  }
}

async function install(deps: DictationInstallDeps): Promise<void> {
  const dir = deps.dir ?? whisperDir()
  const assets = deps.assets ?? ASSETS
  await mkdir(dir, { recursive: true })
  if (findEngine(deps.probe, dir) === null) {
    const source = engineSource(deps)
    if (!source) throw new Error('Engine cannot be installed on this system')
    const run = deps.run ?? spawnRun
    const check = async (command: string[]) => {
      const { exitCode, output } = await run(command)
      if (exitCode !== 0)
        throw new Error(output.split('\n').slice(-3).join('\n') || `exit ${exitCode}`)
    }
    if (source === 'brew') await check(['brew', 'install', 'whisper-cpp'])
    else {
      const zip = join(dir, 'whisper-bin-x64.zip')
      await fetchVerified(assets.engine, zip, deps)
      // El tar de Git no abre zip; el de System32 sí.
      const tar = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe')
      try {
        await check([tar, '-xf', zip, '-C', dir])
      } finally {
        await rm(zip, { force: true })
      }
    }
    if (findEngine(deps.probe, dir) === null) throw new Error('Engine not found after install')
  }
  if (!existsSync(modelPath(dir))) await fetchVerified(assets.model, modelPath(dir), deps)
}

/** Una instalación a la vez: una segunda llamada devuelve la que ya corre. */
export function startDictationInstall(deps: DictationInstallDeps = {}): Promise<void> {
  if (running) return running
  state = { state: 'running' }
  running = install(deps)
    .then(() => {
      state = { state: 'done' }
    })
    .catch((error) => {
      state = { state: 'failed', message: error instanceof Error ? error.message : String(error) }
    })
    .finally(() => {
      running = null
    })
  return running
}
