import { afterAll, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type EngineSpawn, modelPath } from '../../dictation/engine.ts'
import { makeWav } from '../../dictation/wav.fixture.ts'
import { handleApiDictationPost } from '../handlers/dictation.ts'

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
  () => ({ stdout: text, exited: text.then(() => 0), kill: () => {} })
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
