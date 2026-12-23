import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { modelPath } from './engine.ts'
import {
  type DictationInstallDeps,
  dictationInstallState,
  dictationStatus,
  resetDictationInstall,
  startDictationInstall,
} from './install.ts'

let dir = ''
beforeEach(() => {
  resetDictationInstall()
  dir = mkdtempSync(join(tmpdir(), 'whisper-'))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const sha = (text: string) => new Bun.CryptoHasher('sha256').update(text).digest('hex')
const assets = {
  engine: { url: 'engine', sha256: sha('engine') },
  model: { url: 'model', sha256: sha('model') },
}
const download = async (url: string) => new Response(url)

describe('instalación del dictado', () => {
  test('estado según plataforma y requisitos', () => {
    const none = { dir, probe: () => null }
    expect(dictationStatus({ ...none, platform: 'darwin' })).toMatchObject({
      ready: false,
      missing: ['engine', 'model'],
      canInstall: false,
      requirement: 'Homebrew',
    })
    expect(dictationStatus({ ...none, platform: 'linux' }).requirement).toBe('whisper-cli')
    expect(dictationStatus({ ...none, platform: 'win32', arch: 'x64' }).canInstall).toBe(true)
    writeFileSync(modelPath(dir), 'model')
    expect(dictationStatus({ dir, probe: () => '' }).ready).toBe(true)
  })

  test('macOS: brew y modelo, una sola a la vez y sin repetir lo instalado', async () => {
    let installed = false
    const calls: string[][] = []
    const urls: string[] = []
    const deps: DictationInstallDeps = {
      dir,
      assets,
      platform: 'darwin',
      probe: (bin) => (bin === 'brew' || installed ? '' : null),
      run: async (command) => {
        calls.push(command)
        installed = true
        return { exitCode: 0, output: '' }
      },
      download: async (url) => {
        urls.push(url)
        return download(url)
      },
    }
    const done = startDictationInstall(deps)
    expect(dictationInstallState().state).toBe('running')
    expect(startDictationInstall(deps)).toBe(done)
    await done
    await startDictationInstall(deps)
    expect(dictationInstallState()).toEqual({ state: 'done' })
    expect(calls).toEqual([['brew', 'install', 'whisper-cpp']])
    expect(urls).toEqual(['model'])
  })

  test('checksum distinto: borra y falla', async () => {
    await startDictationInstall({
      dir,
      assets,
      probe: () => '',
      download: async () => new Response('otra cosa'),
    })
    expect(dictationInstallState()).toEqual({ state: 'failed', message: 'Checksum mismatch' })
    expect(readdirSync(dir)).toEqual([])
  })

  test('Windows: descomprime con el tar de System32 y borra el zip', async () => {
    let installed = false
    let command: string[] = []
    await startDictationInstall({
      dir,
      assets,
      download,
      platform: 'win32',
      arch: 'x64',
      probe: () => (installed ? '' : null),
      run: async (value) => {
        command = value
        installed = true
        return { exitCode: 0, output: '' }
      },
    })
    expect(dictationInstallState().state).toBe('done')
    expect(command[0]).toContain(join('System32', 'tar.exe'))
    expect(existsSync(join(dir, 'whisper-bin-x64.zip'))).toBe(false)
    expect(existsSync(modelPath(dir))).toBe(true)
  })
})
