import {
  type DictationLanguage,
  type EngineSpawn,
  findEngine,
  modelPath,
  transcribe,
} from '../../dictation/engine.ts'
import {
  type DictationInstallDeps,
  dictationInstallState,
  dictationStatus,
  startDictationInstall,
} from '../../dictation/install.ts'
import { hasSpeech, parseWav } from '../../dictation/wav.ts'
import { errorResponse, jsonResponse } from '../http.ts'

const MAX_BYTES = 10 * 1024 * 1024
const LANGUAGES: readonly string[] = ['es', 'en', 'auto']

let busy = false

async function readCapped(req: Request): Promise<Uint8Array | null> {
  if (Number(req.headers.get('content-length')) > MAX_BYTES) return null
  const chunks: Uint8Array[] = []
  let size = 0
  for await (const chunk of req.body ?? []) {
    size += chunk.length
    if (size > MAX_BYTES) return null
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

function handleApiDictationGet(): Response {
  return jsonResponse(dictationStatus())
}

function handleApiDictationInstall(deps?: DictationInstallDeps): Response {
  void startDictationInstall(deps)
  return jsonResponse(dictationInstallState())
}

async function handleApiDictationPost(
  req: Request,
  deps: DictationInstallDeps & { spawn?: EngineSpawn } = {},
): Promise<Response> {
  const language = new URL(req.url).searchParams.get('lang') ?? 'es'
  if (!LANGUAGES.includes(language)) return errorResponse('Invalid language', 400)
  if (req.headers.get('content-type') !== 'audio/wav') return errorResponse('Invalid WAV', 400)
  try {
    const wav = await readCapped(req)
    if (!wav) return errorResponse('Audio too large', 413)
    const samples = parseWav(wav)
    if (!samples) return errorResponse('Invalid WAV', 400)
    if (!hasSpeech(samples)) return errorResponse('No speech detected', 422)
    if (busy) return errorResponse('Transcription in progress', 429)
    busy = true
    try {
      const engine = findEngine(deps.probe, deps.dir)
      if (!engine || !dictationStatus(deps).ready)
        return errorResponse('Dictation engine or model missing', 503)
      const text = await transcribe({
        engine,
        model: modelPath(deps.dir),
        language: language as DictationLanguage,
        wav,
        signal: req.signal,
        spawn: deps.spawn,
      })
      return text ? jsonResponse({ text }) : errorResponse('No speech detected', 422)
    } finally {
      busy = false
    }
  } catch {
    // Sin detalle: el error podría llevar texto dictado.
    return errorResponse('Transcription failed', 500)
  }
}

export { handleApiDictationGet, handleApiDictationInstall, handleApiDictationPost }
