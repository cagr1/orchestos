import {
  type DictationLanguage,
  type EngineProcess,
  type EngineSpawn,
  findEngine,
  modelPath,
  openEngine,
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

// Un dictado dura 5 min como máximo; pasado eso nadie va a usar el motor abierto.
const PREPARED_MS = 6 * 60_000

type DictationDeps = DictationInstallDeps & { spawn?: EngineSpawn }

let busy = false
let prepared: { proc: EngineProcess; key: string } | null = null

/** El motor abierto es de un dictado concreto: otra pestaña no puede usarlo ni cerrárselo a medias. */
function dictationKey(req: Request): string {
  const query = new URL(req.url).searchParams
  return `${query.get('lang') ?? 'es'}:${query.get('id') ?? ''}`
}

async function closePrepared(): Promise<void> {
  if (!prepared) return
  const { proc } = prepared
  prepared = null
  proc.kill()
  await proc.exited
}

function open(language: string, deps: DictationDeps): EngineProcess | null {
  const engine = findEngine(deps.probe, deps.dir)
  if (!engine || !dictationStatus(deps).ready) return null
  return openEngine({
    engine,
    model: modelPath(deps.dir),
    language: language as DictationLanguage,
    spawn: deps.spawn,
  })
}

/** Abre el motor mientras se habla. La respuesta queda pendiente: si la pestaña cancela o se cierra, el motor muere. */
async function handleApiDictationPrepare(
  req: Request,
  deps: DictationDeps = {},
): Promise<Response> {
  const language = new URL(req.url).searchParams.get('lang') ?? 'es'
  if (!LANGUAGES.includes(language)) return errorResponse('Invalid language', 400)
  // Se comprueba otra vez tras cada espera: dos peticiones a la vez abrirían un motor cada una.
  while (prepared) await closePrepared()
  if (busy) return errorResponse('Transcription in progress', 429)
  if (req.signal.aborted) return new Response(null, { status: 204 })
  const proc = open(language, deps)
  if (!proc) return errorResponse('Dictation engine or model missing', 503)
  const own = { proc, key: dictationKey(req) }
  prepared = own
  const kill = () => proc.kill()
  const timer = setTimeout(kill, PREPARED_MS)
  req.signal.addEventListener('abort', kill, { once: true })
  await proc.exited
  clearTimeout(timer)
  if (prepared === own) prepared = null
  return new Response(null, { status: 204 })
}

async function takePrepared(key: string): Promise<EngineProcess | null> {
  if (prepared?.key !== key) {
    while (prepared) await closePrepared()
    return null
  }
  const { proc } = prepared
  prepared = null
  return proc
}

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

async function handleApiDictationPost(req: Request, deps: DictationDeps = {}): Promise<Response> {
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
      const proc = (await takePrepared(dictationKey(req))) ?? open(language, deps)
      if (!proc) return errorResponse('Dictation engine or model missing', 503)
      const text = await transcribe(proc, wav, { signal: req.signal })
      return text ? jsonResponse({ text }) : errorResponse('No speech detected', 422)
    } finally {
      busy = false
    }
  } catch {
    // Sin detalle: el error podría llevar texto dictado.
    return errorResponse('Transcription failed', 500)
  }
}

export {
  handleApiDictationGet,
  handleApiDictationInstall,
  handleApiDictationPost,
  handleApiDictationPrepare,
}
