import { afterAll, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type EngineSpawn, modelPath } from '../../dictation/engine.ts'
import { makeWav } from '../../dictation/wav.fixture.ts'
import { handleApiDictationPost, handleApiDictationPrepare } from '../handlers/dictation.ts'

const dir = mkdtempSync(join(tmpdir(), 'whisper-'))
writeFileSync(modelPath(dir), 'model')
afterAll(() => rmSync(dir, { recursive: true, force: true }))

const post = (body: Uint8Array<ArrayBuffer>, query = '') =>
  new Request(`http://localhost/api/dictation${query}`, {
    method: 'POST',
    headers: { 'Content-Type': 'audio/wav' },
    body,
  })
const says =
  (text: Promise<string>): EngineSpawn =>
  () => ({ send: () => {}, stdout: text, exited: text.then(() => 0), kill: () => {} })
const deps = { dir, probe: () => '', spawn: says(Promise.resolve('hola')) }

describe('POST /api/dictation', () => {
  test('transcribe y responde cada error del contrato', async () => {
    const voice = makeWav(0.3)
    const ok = await handleApiDictationPost(post(voice, '?lang=en'), deps)
    expect(await ok.json()).toEqual({ text: 'hola' })
    const status = async (req: Request, override = {}) =>
      (await handleApiDictationPost(req, { ...deps, ...override })).status
    expect(await status(post(voice, '?lang=fr'))).toBe(400)
    expect(await status(post(new Uint8Array(50)))).toBe(400)
    expect(await status(post(new Uint8Array(10 * 1024 * 1024 + 1)))).toBe(413)
    expect(await status(post(makeWav(0)))).toBe(422)
    expect(await status(post(voice), { probe: () => null })).toBe(503)
    expect(
      await status(post(voice), {
        spawn: () => {
          throw new Error('boom')
        },
      }),
    ).toBe(500)
  })

  test('solo una transcripción a la vez', async () => {
    let release: (text: string) => void = () => {}
    const pending = new Promise<string>((resolve) => {
      release = resolve
    })
    const first = handleApiDictationPost(post(makeWav(0.3)), { ...deps, spawn: says(pending) })
    await Bun.sleep(20)
    expect((await handleApiDictationPost(post(makeWav(0.3)), deps)).status).toBe(429)
    release('uno')
    expect((await first).status).toBe(200)
  })
})

describe('POST /api/dictation/prepare', () => {
  function engine() {
    const log = { spawned: 0, killed: 0 }
    const spawn: EngineSpawn = () => {
      log.spawned++
      const { promise, resolve } = Promise.withResolvers<string>()
      let open = true
      return {
        send: () => resolve('hola'),
        stdout: promise,
        exited: promise.then((text) => (text ? 0 : 137)),
        kill: () => {
          if (open) log.killed++
          open = false
          resolve('')
        },
      }
    }
    return { log, deps: { ...deps, spawn } }
  }
  const prepare = (lang: string, signal?: AbortSignal) =>
    new Request(`http://localhost/api/dictation/prepare?lang=${lang}`, { method: 'POST', signal })

  test('la transcripción usa el motor ya abierto y no queda ninguno', async () => {
    const { log, deps: own } = engine()
    const held = handleApiDictationPrepare(prepare('es'), own)
    expect((await handleApiDictationPost(post(makeWav(0.3)), own)).status).toBe(200)
    expect((await held).status).toBe(204)
    expect(log).toEqual({ spawned: 1, killed: 0 })
  })

  test('cancelar cierra el motor; el siguiente dictado abre otro', async () => {
    const { log, deps: own } = engine()
    const controller = new AbortController()
    const held = handleApiDictationPrepare(prepare('es', controller.signal), own)
    controller.abort()
    await held
    expect(log).toEqual({ spawned: 1, killed: 1 })
    expect((await handleApiDictationPost(post(makeWav(0.3)), own)).status).toBe(200)
    expect(log.spawned).toBe(2)
  })

  test('otra pestaña no usa el motor ajeno: cancelarlo no corta su dictado', async () => {
    const { log, deps: own } = engine()
    const controller = new AbortController()
    const held = handleApiDictationPrepare(prepare('es&id=a', controller.signal), own)
    const other = handleApiDictationPost(post(makeWav(0.3), '?lang=es&id=b'), own)
    controller.abort()
    expect((await other).status).toBe(200)
    await held
    expect(log.spawned).toBe(2)
  })

  test('mientras se transcribe no se abre otro motor', async () => {
    const pending = Promise.withResolvers<string>()
    const first = handleApiDictationPost(post(makeWav(0.3)), {
      ...deps,
      spawn: says(pending.promise),
    })
    await Bun.sleep(20)
    const { log, deps: own } = engine()
    expect((await handleApiDictationPrepare(prepare('en'), own)).status).toBe(429)
    expect(log.spawned).toBe(0)
    pending.resolve('uno')
    expect((await first).status).toBe(200)
  })

  test('peticiones simultáneas no dejan dos motores vivos', async () => {
    const { log, deps: own } = engine()
    const controller = new AbortController()
    const held = ['a', 'b', 'c', 'd'].map((id) =>
      handleApiDictationPrepare(prepare(`es&id=${id}`, controller.signal), own),
    )
    await Bun.sleep(10)
    expect(log.spawned - log.killed).toBe(1)
    controller.abort()
    await Promise.all(held)
    expect(log.spawned).toBe(log.killed)
  })

  test('nunca hay dos abiertos y otro idioma no lo reutiliza', async () => {
    const { log, deps: own } = engine()
    const first = handleApiDictationPrepare(prepare('es'), own)
    const second = handleApiDictationPrepare(prepare('en'), own)
    await first
    await Bun.sleep(5)
    expect(log).toEqual({ spawned: 2, killed: 1 })
    expect((await handleApiDictationPost(post(makeWav(0.3)), own)).status).toBe(200)
    expect(log.killed).toBe(2)
    await second
  })
})
