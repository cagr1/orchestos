import { expect, test } from 'bun:test'
import { DictationError, type DictationStatus } from '../api/dictation'
import { createDictation, type DictationDeps, placeDictation } from './use-dictation'

const ready: DictationStatus = {
  ready: true,
  missing: [],
  canInstall: true,
  requirement: null,
  install: { state: 'idle' },
}

function setup(overrides: Partial<DictationDeps> = {}) {
  const inserted: string[] = []
  const log = { stops: 0, opens: 0 }
  let handlers: Parameters<DictationDeps['open']>[0] | undefined
  const deps: DictationDeps = {
    anchor: () => ({ draft: '', start: 0, end: 0 }),
    insert: (text) => inserted.push(text),
    visible: () => true,
    getStatus: async () => ready,
    install: async () => ({ state: 'running' }),
    prepare: async () => {},
    transcribe: async () => ({ text: ' hola ' }),
    open: async (value) => {
      log.opens++
      handlers = value
      return {
        stop: () => {
          log.stops++
          return new Blob()
        },
      }
    },
    language: () => 'es',
    now: () => 0,
    ...overrides,
  }
  return {
    dictation: createDictation(() => deps),
    inserted,
    log,
    audio: () => handlers?.onAudio(0.1),
    lose: () => handlers?.onLost(),
  }
}

test('listening starts with the first audio; confirm inserts once and releases the mic', async () => {
  const t = setup()
  await t.dictation.start()
  expect(t.dictation.getState().status).toBe('requesting')
  t.audio()
  expect(t.dictation.getState().status).toBe('listening')
  await t.dictation.confirm()
  expect(t.inserted).toEqual(['hola'])
  expect(t.log.stops).toBe(1)
  expect(t.dictation.getState().status).toBe('idle')
})

test('a permission granted after cancel is released', async () => {
  let grant = () => {}
  let stops = 0
  const t = setup({
    open: () =>
      new Promise((resolve) => {
        grant = () =>
          resolve({
            stop: () => {
              stops++
              return new Blob()
            },
          })
      }),
  })
  const starting = t.dictation.start()
  await Bun.sleep(0)
  t.dictation.cancel()
  grant()
  await starting
  expect(stops).toBe(1)
  expect(t.dictation.getState().status).toBe('idle')
})

test('a late transcription is aborted and ignored', async () => {
  let answer = (_: { text: string }) => {}
  let signal: AbortSignal | undefined
  const t = setup({
    transcribe: (_wav, _lang, _id, value) => {
      signal = value
      return new Promise((resolve) => {
        answer = resolve
      })
    },
  })
  await t.dictation.start()
  t.audio()
  const confirming = t.dictation.confirm()
  t.dictation.cancel()
  answer({ text: 'tarde' })
  await confirming
  expect(signal?.aborted).toBe(true)
  expect(t.inserted).toEqual([])
})

test('not ready shows setup without asking for the microphone', async () => {
  const t = setup({
    getStatus: async () => ({ ...ready, ready: false, missing: ['model'] }),
  })
  await t.dictation.start()
  expect(t.dictation.getState().status).toBe('setup')
  expect(t.log.opens).toBe(0)
})

test('errors: denied, no speech, lost device and hidden composer', async () => {
  const denied = setup({
    open: async () => {
      throw new DOMException('no', 'NotAllowedError')
    },
  })
  await denied.dictation.start()
  expect(denied.dictation.getState()).toEqual({ status: 'error', message: 'Mic blocked' })

  const silent = setup({
    transcribe: async () => {
      throw new DictationError('No speech detected', 422)
    },
  })
  await silent.dictation.start()
  silent.audio()
  await silent.dictation.confirm()
  expect(silent.dictation.getState()).toEqual({ status: 'error', message: 'No speech' })

  const lost = setup()
  await lost.dictation.start()
  lost.audio()
  lost.lose()
  expect(lost.dictation.getState()).toEqual({ status: 'error', message: 'Mic lost' })
  expect(lost.log.stops).toBe(1)

  const hidden = setup({ visible: () => false })
  await hidden.dictation.start()
  hidden.audio()
  expect(hidden.dictation.getState().status).toBe('idle')
  expect(hidden.log.stops).toBe(1)
})

test('insertion keeps the saved selection, or uses the cursor if the draft changed', () => {
  const anchor = { draft: 'Agrega aquí.', start: 7, end: 11 }
  expect(placeDictation(anchor, { ...anchor, start: 0, end: 0 }, 'todo').value).toBe(
    'Agrega todo.',
  )
  expect(placeDictation(anchor, { draft: 'otro', start: 4, end: 4 }, 'texto').value).toBe(
    'otro texto',
  )
})

test('the engine opens with the mic and cancel aborts it', async () => {
  let signal: AbortSignal | undefined
  let opened = ''
  let used = ''
  const t = setup({
    prepare: async (_language, id, value) => {
      opened = id
      signal = value
    },
    transcribe: async (_wav, _language, id) => {
      used = id
      return { text: 'hola' }
    },
  })
  await t.dictation.start()
  t.audio()
  await t.dictation.confirm()
  expect(used).toBe(opened)
  expect(used).not.toBe('')
  await t.dictation.start()
  expect(signal?.aborted).toBe(false)
  t.dictation.cancel()
  expect(signal?.aborted).toBe(true)
})
