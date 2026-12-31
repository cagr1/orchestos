import { msg } from '../i18n'
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import {
  DictationError,
  type DictationStatus,
  getDictationStatus,
  installDictation,
  prepareDictation,
  transcribeDictation,
} from '../api/dictation'
import { readChatSettings } from './chat-settings'
import { type Capture, MAX_DICTATION_MS, openCapture } from './dictation-audio'

export type DictationState =
  | { status: 'idle' }
  | { status: 'requesting' }
  | { status: 'listening'; startedAt: number }
  | { status: 'transcribing' }
  | { status: 'setup'; info: DictationStatus }
  | { status: 'error'; message: string }

export type DictationAnchor = { draft: string; start: number; end: number }

/** La selección guardada vale mientras el borrador no cambie; si cambió, manda el cursor actual. */
export function placeDictation(anchor: DictationAnchor, current: DictationAnchor, text: string) {
  const { draft, start, end } = current.draft === anchor.draft ? anchor : current
  const before = draft.slice(0, start)
  const after = draft.slice(end)
  const inserted = `${before && !/\s$/.test(before) ? ' ' : ''}${text}${
    after && !/^[\s.,;:!?)]/.test(after) ? ' ' : ''
  }`
  return { start, end, inserted, value: before + inserted + after }
}

function captureError(error: unknown): string {
  const name = error instanceof Error ? error.name : ''
  if (name === 'NotAllowedError' || name === 'SecurityError') return msg('Mic blocked')
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return msg('No mic')
  return msg('Mic failed')
}

const TRANSCRIBE_ERRORS: Record<number, string> = {
  413: msg('Too long'),
  422: msg('No speech'),
  429: msg('Busy'),
}

export type DictationDeps = {
  anchor: () => DictationAnchor
  insert: (text: string, anchor: DictationAnchor) => void
  visible: () => boolean
  getStatus: typeof getDictationStatus
  install: typeof installDictation
  prepare: typeof prepareDictation
  transcribe: typeof transcribeDictation
  open: typeof openCapture
  language: () => string
  now: () => number
}

export function createDictation(deps: () => DictationDeps) {
  let state: DictationState = { status: 'idle' }
  // Cada intento tiene su token; lo que llegue de uno anterior se ignora.
  let token = 0
  let capture: Capture | null = null
  let request: AbortController | null = null
  let timer: ReturnType<typeof setTimeout> | undefined
  let anchor: DictationAnchor = { draft: '', start: 0, end: 0 }
  let level = 0
  let id = ''
  const listeners = new Set<() => void>()
  const set = (next: DictationState) => {
    state = next
    for (const listener of listeners) listener()
  }
  const release = () => {
    clearTimeout(timer)
    const wav = capture?.stop()
    capture = null
    level = 0
    return wav
  }
  const reset = (next: DictationState = { status: 'idle' }) => {
    token++
    request?.abort()
    request = null
    release()
    set(next)
  }
  const fail = (message: string) => reset({ status: 'error', message })

  const poll = (attempt: number) => {
    timer = setTimeout(async () => {
      try {
        const info = await deps().getStatus(request?.signal)
        if (attempt !== token) return
        if (info.ready) return reset()
        set({ status: 'setup', info })
        if (info.install.state === 'running') poll(attempt)
      } catch {
        if (attempt === token) fail(msg('Install failed'))
      }
    }, 1000)
  }

  const showSetup = (info: DictationStatus, attempt: number) => {
    set({ status: 'setup', info })
    if (info.install.state === 'running') poll(attempt)
  }

  const confirm = async () => {
    if (state.status !== 'listening') return
    const attempt = token
    const wav = release()
    if (!wav) return
    set({ status: 'transcribing' })
    try {
      const { text } = await deps().transcribe(wav, deps().language(), id, request?.signal)
      if (attempt !== token) return
      if (!text.trim()) return fail(msg('No speech'))
      reset()
      deps().insert(text.trim(), anchor)
    } catch (error) {
      if (attempt !== token) return
      const status = error instanceof DictationError ? error.status : 0
      if (status !== 503) return fail(TRANSCRIBE_ERRORS[status] ?? msg('Engine failed'))
      try {
        const info = await deps().getStatus(request?.signal)
        if (attempt === token) showSetup(info, attempt)
      } catch {
        if (attempt === token) fail(msg('Engine failed'))
      }
    }
  }

  const start = async () => {
    reset({ status: 'requesting' })
    const attempt = token
    anchor = deps().anchor()
    id = Math.random().toString(36).slice(2)
    request = new AbortController()
    try {
      const info = await deps().getStatus(request.signal)
      if (attempt !== token) return
      if (!info.ready) return showSetup(info, attempt)
    } catch {
      if (attempt === token) fail(msg('Engine failed'))
      return
    }
    try {
      const opened = await deps().open({
        onAudio(value) {
          if (attempt !== token) return
          if (!deps().visible()) return reset()
          level = value
          if (state.status !== 'requesting') return
          set({ status: 'listening', startedAt: deps().now() })
          timer = setTimeout(() => void confirm(), MAX_DICTATION_MS)
        },
        onLost() {
          if (attempt === token) fail(msg('Mic lost'))
        },
      })
      if (attempt !== token) opened.stop()
      else {
        capture = opened
        // Si falla, la transcripción abre el motor ella misma.
        deps().prepare(deps().language(), id, request?.signal).catch(() => {})
      }
    } catch (error) {
      if (attempt === token) fail(captureError(error))
    }
  }

  const install = async () => {
    if (state.status !== 'setup') return
    const { info } = state
    const attempt = token
    set({ status: 'setup', info: { ...info, install: { state: 'running' } } })
    try {
      const result = await deps().install(request?.signal)
      if (attempt !== token) return
      if (result.state === 'failed') set({ status: 'setup', info: { ...info, install: result } })
      else poll(attempt)
    } catch {
      if (attempt === token) fail(msg('Install failed'))
    }
  }

  return {
    start,
    confirm,
    install,
    cancel: () => reset(),
    getState: () => state,
    getLevel: () => level,
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}

export type Dictation = ReturnType<typeof createDictation>

export function useDictation(options: {
  scope: string
  draft: () => string
  setDraft: (value: string) => void
  textarea: React.RefObject<HTMLTextAreaElement | null>
}) {
  const latest = useRef(options)
  latest.current = options
  const [dictation] = useState(() => {
    const position = (): DictationAnchor => {
      const draft = latest.current.draft()
      const element = latest.current.textarea.current
      return {
        draft,
        start: element?.selectionStart ?? draft.length,
        end: element?.selectionEnd ?? draft.length,
      }
    }
    const deps: DictationDeps = {
      anchor: position,
      insert(text, anchor) {
        const element = latest.current.textarea.current
        const next = placeDictation(anchor, position(), text)
        const cursor = next.start + next.inserted.length
        element?.focus()
        element?.setSelectionRange(next.start, next.end)
        // execCommand deja un solo paso de deshacer; sin foco escribiría en otro elemento.
        if (
          element &&
          document.activeElement === element &&
          document.execCommand('insertText', false, next.inserted)
        )
          return
        latest.current.setDraft(next.value)
        requestAnimationFrame(() => {
          element?.focus()
          element?.setSelectionRange(cursor, cursor)
        })
      },
      visible: () => !!latest.current.textarea.current?.getClientRects().length,
      getStatus: getDictationStatus,
      install: installDictation,
      prepare: prepareDictation,
      transcribe: transcribeDictation,
      open: openCapture,
      language: () => readChatSettings().dictationLanguage,
      now: () => performance.now(),
    }
    return createDictation(() => deps)
  })
  const state = useSyncExternalStore(dictation.subscribe, dictation.getState)
  // biome-ignore lint/correctness/useExhaustiveDependencies: el cambio de hilo o proyecto cancela
  useLayoutEffect(() => () => dictation.cancel(), [dictation, options.scope])

  useEffect(() => {
    if (state.status === 'idle') return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || !latest.current.textarea.current?.getClientRects().length) return
      if (state.status !== 'setup' && state.status !== 'error') {
        event.preventDefault()
        event.stopPropagation()
      }
      dictation.cancel()
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [dictation, state.status])

  return { dictation, state }
}
