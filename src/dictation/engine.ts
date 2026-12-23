import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { orchestosDir } from '../config/orchestos-home.ts'
import type { ToolchainProbe } from '../detect/roadmap-profile.ts'

export const MODEL_FILE = 'ggml-small-q5_1.bin'
const TIMEOUT_MS = 60_000

export type DictationLanguage = 'es' | 'en' | 'auto'

export function whisperDir(): string {
  return join(orchestosDir(), 'whisper')
}

export function modelPath(dir = whisperDir()): string {
  return join(dir, MODEL_FILE)
}

/** Bun no relee `process.env.PATH`: sin pasarlo no ve Homebrew cuando el dashboard arranca sin shell. */
export const dictationProbe: ToolchainProbe = (name, args) => {
  try {
    const proc = Bun.spawnSync([name, ...args], { env: process.env, stderr: 'ignore' })
    return proc.exitCode === 0 ? proc.stdout.toString() : null
  } catch {
    return null
  }
}

/** PATH primero; si no, la carpeta propia (el zip de Windows trae `Release/`). */
export function findEngine(
  probe: ToolchainProbe = dictationProbe,
  dir = whisperDir(),
): string | null {
  const local = ['whisper-cli', 'whisper-cli.exe', join('Release', 'whisper-cli.exe')]
    .map((name) => join(dir, name))
    .filter((path) => existsSync(path))
  return ['whisper-cli', ...local].find((bin) => probe(bin, ['--help']) !== null) ?? null
}

export interface EngineProcess {
  send: (wav: Uint8Array) => void
  stdout: Promise<string>
  exited: Promise<number>
  kill: () => void
}

export type EngineSpawn = (command: string[]) => EngineProcess

const spawnEngine: EngineSpawn = (command) => {
  // stderr se descarta: puede llevar texto dictado.
  const proc = Bun.spawn(command, {
    env: process.env,
    stdin: 'pipe',
    stdout: 'pipe',
    stderr: 'ignore',
  })
  return {
    send: (wav) => {
      proc.stdin.write(wav)
      proc.stdin.end()
    },
    stdout: new Response(proc.stdout).text(),
    exited: proc.exited,
    kill: () => proc.kill('SIGKILL'),
  }
}

export interface EngineOptions {
  engine: string
  model: string
  language: DictationLanguage
  spawn?: EngineSpawn
}

/** Carga el modelo y espera el audio por stdin: abierto al empezar a hablar, la carga no se nota. */
export function openEngine({ engine, model, language, spawn }: EngineOptions): EngineProcess {
  return (spawn ?? spawnEngine)([
    engine,
    ...['-m', model, '-l', language, '-nt', '-np', '-sns'],
    // Sin búsqueda en haz: 560 → 443 MB de pico con el mismo texto en las muestras.
    ...['-bs', '1', '-bo', '1'],
    ...['-otxt', '-of', '-', '-f', '-'],
  ])
}

export interface TranscribeOptions {
  signal?: AbortSignal
  timeoutMs?: number
}

export async function transcribe(
  proc: EngineProcess,
  wav: Uint8Array,
  options: TranscribeOptions = {},
): Promise<string> {
  const { signal } = options
  const timeout = AbortSignal.timeout(options.timeoutMs ?? TIMEOUT_MS)
  const stop = signal ? AbortSignal.any([signal, timeout]) : timeout
  const kill = () => proc.kill()
  if (stop.aborted) {
    kill()
    throw new Error('Transcription aborted')
  }
  stop.addEventListener('abort', kill, { once: true })
  try {
    proc.send(wav)
    const [out, code] = await Promise.all([proc.stdout, proc.exited])
    if (timeout.aborted) throw new Error('Transcription timed out')
    if (signal?.aborted) throw new Error('Transcription aborted')
    if (code !== 0) throw new Error('Transcription failed')
    return out.replaceAll('[BLANK_AUDIO]', '').replace(/\s+/g, ' ').trim()
  } finally {
    stop.removeEventListener('abort', kill)
  }
}
