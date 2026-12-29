import { describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type EngineSpawn, findEngine, openEngine, transcribe } from './engine.ts'

const base = {
  engine: 'whisper-cli',
  model: 'm.bin',
  language: 'es' as const,
}
const wav = new Uint8Array([1, 2])
const send = () => {}

function hanging() {
  const calls = { killed: 0 }
  const spawn: EngineSpawn = () => {
    let exit: (code: number) => void = () => {}
    const exited = new Promise<number>((resolve) => {
      exit = resolve
    })
    return {
      send,
      stdout: exited.then(() => 'tarde'),
      exited,
      kill: () => {
        calls.killed++
        exit(137)
      },
    }
  }
  return { spawn, calls }
}

describe('motor de dictado', () => {
  test('PATH primero, luego la carpeta propia, o nada', () => {
    const dir = mkdtempSync(join(tmpdir(), 'whisper-'))
    try {
      expect(findEngine(() => '', dir)).toBe('whisper-cli')
      expect(findEngine(() => null, dir)).toBeNull()
      const local = join(dir, 'whisper-cli')
      writeFileSync(local, '')
      expect(findEngine((bin) => (bin === local ? '' : null), dir)).toBe(local)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('pasa argumentos sin shell y audio por stdin; limpia la salida', async () => {
    let seen: string[] = []
    let sent: Uint8Array | undefined
    const proc = openEngine({
      ...base,
      spawn: (command) => {
        seen = command
        return {
          send: (audio) => {
            sent = audio
          },
          stdout: Promise.resolve(' número de\n factura [BLANK_AUDIO]\n'),
          exited: Promise.resolve(0),
          kill: () => {},
        }
      },
    })
    expect(sent).toBeUndefined()
    const text = await transcribe(proc, wav)
    expect(sent).toBe(wav)
    expect(text).toBe('número de factura')
    expect(seen.join(' ')).toBe(
      'whisper-cli -m m.bin -l es -nt -np -sns -bs 1 -bo 1 -otxt -of - -f -',
    )
  })

  test('un fallo no expone la salida del motor', async () => {
    const spawn: EngineSpawn = () => ({
      send,
      stdout: Promise.resolve('secreto'),
      exited: Promise.resolve(1),
      kill: () => {},
    })
    await expect(transcribe(openEngine({ ...base, spawn }), wav)).rejects.toThrow(
      /^Transcription failed$/,
    )
  })

  test('abortar o pasar el tope mata el proceso', async () => {
    const aborted = hanging()
    const controller = new AbortController()
    const pending = transcribe(openEngine({ ...base, spawn: aborted.spawn }), wav, {
      signal: controller.signal,
    })
    controller.abort()
    await expect(pending).rejects.toThrow('aborted')
    expect(aborted.calls.killed).toBe(1)

    const slow = hanging()
    // En Windows `AbortSignal.timeout` no despierta a Bun si nada más mantiene vivo el proceso.
    const alive = setInterval(() => {}, 50)
    try {
      await expect(
        transcribe(openEngine({ ...base, spawn: slow.spawn }), wav, { timeoutMs: 5 }),
      ).rejects.toThrow('timed out')
    } finally {
      clearInterval(alive)
    }
    expect(slow.calls.killed).toBe(1)
  })
})
