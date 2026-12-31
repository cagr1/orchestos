import { FitAddon } from '@xterm/addon-fit'
import { Terminal } from '@xterm/xterm'
import { Loader2, RotateCcw } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Tooltip } from '@/components/ui/tooltip'
import { t } from '../../i18n'
import { useAppearanceSettings } from '../../lib/appearance-settings'
import { readDashboardToken } from '../../lib/dashboard-token'
import { KEYBINDINGS, reachesAppFromTerminal } from '../../lib/keybindings'
import { readTerminalSettings, subscribeTerminalSettings } from '../../lib/terminal-settings'
import '@xterm/xterm/css/xterm.css'

type Props = {
  projectId: string
  /** `shell` abre la shell del usuario; por defecto OpenCode. */
  kind?: 'opencode' | 'shell' | 'process'
  processId?: string
  focusOnMount?: boolean
  pendingInput?: { id: string; data: string }[]
  onInputConsumed?: (id: string) => void
}

/** OpenCode's own background (measured 2026-11-19 from its TUI cells), so the tab reads as one black surface. */
const OPENCODE_BLACK = '#0a0a0a'

export function OpenCodeTerminal({
  projectId,
  kind = 'opencode',
  processId,
  focusOnMount = true,
  pendingInput,
  onInputConsumed,
}: Props) {
  const inputRef = useRef({ pendingInput, onInputConsumed })
  inputRef.current = { pendingInput, onInputConsumed }
  const sentInputs = useRef(new Set<string>())
  const flushInput = useCallback((socket: WebSocket) => {
    if (socket.readyState !== WebSocket.OPEN) return
    for (const input of inputRef.current.pendingInput ?? []) {
      if (sentInputs.current.has(input.id)) continue
      socket.send(JSON.stringify({ type: 'input', data: input.data }))
      sentInputs.current.add(input.id)
      inputRef.current.onInputConsumed?.(input.id)
    }
  }, [])
  const { uiScale } = useAppearanceSettings()
  const isShell = kind === 'shell' || kind === 'process'
  const isProcess = kind === 'process'
  const [exitCode, setExitCode] = useState<number | null>(null)
  const hostRef = useRef<HTMLDivElement>(null)
  const socketRef = useRef<WebSocket | null>(null)
  const terminalRef = useRef<Terminal | null>(null)
  const resizeRef = useRef<(() => void) | null>(null)
  const uiScaleRef = useRef(uiScale)
  uiScaleRef.current = uiScale
  const [attempt, setAttempt] = useState(0)
  const [state, setState] = useState<'connecting' | 'connected' | 'error' | 'exited'>('connecting')
  const [message, setMessage] = useState('')
  const [hasOutput, setHasOutput] = useState(false)
  const stateRef = useRef(state)
  stateRef.current = state

  const reopen = useCallback(() => {
    terminalRef.current?.clear()
    setMessage('')
    setHasOutput(false)
    stateRef.current = 'connecting'
    setState('connecting')
    setAttempt((value) => value + 1)
  }, [])

  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    const getTerminalTheme = () => {
      const styles = getComputedStyle(host)
      return {
        // USO.23: the center of Dev is the lighter surface; the terminal sits on it, not on the dark frame.
        // USO.25: OpenCode paints its own #0a0a0a; matching it makes the whole tab one black surface.
        background: isShell
          ? styles.getPropertyValue('--app-surface').trim() || '#111827'
          : OPENCODE_BLACK,
        foreground: styles.getPropertyValue('--app-text').trim() || '#e5e7eb',
        cursor: styles.getPropertyValue('--app-accent').trim() || '#8b5cf6',
      }
    }
    const settings = readTerminalSettings()
    const terminal = new Terminal({
      ...settings,
      fontSize: Math.round(settings.fontSize * uiScaleRef.current),
      convertEol: false,
      theme: getTerminalTheme(),
    })
    const fit = new FitAddon()
    terminal.loadAddon(fit)
    // Keep control keys in xterm, except the new-terminal shortcut.
    terminal.attachCustomKeyEventHandler(
      (event) =>
        !KEYBINDINGS.some(
          (binding) => binding.match(event) && reachesAppFromTerminal(binding, event),
        ),
    )
    terminal.open(host)
    const viewport = host.querySelector<HTMLElement>('.xterm-viewport')
    if (viewport) viewport.style.backgroundColor = getTerminalTheme().background
    terminalRef.current = terminal
    if (isShell && (focusOnMount || attempt > 0) && host.getClientRects().length) terminal.focus()
    const connect = () => {
      if (host.clientWidth > 0 && host.clientHeight > 0) fit.fit()
      const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
      const socket = new WebSocket(
        `${protocol}//${location.host}/api/terminal?project=${encodeURIComponent(projectId)}${isProcess ? `&kind=process&id=${encodeURIComponent(processId ?? '')}` : isShell ? '&kind=shell' : ''}&t=${encodeURIComponent(readDashboardToken())}&cols=${terminal.cols}&rows=${terminal.rows}`,
      )
      socket.binaryType = 'arraybuffer'
      socketRef.current = socket
      socket.onopen = () => {
        setState('connected')
        flushInput(socket)
      }
      socket.onmessage = (event) => {
        if (event.data instanceof ArrayBuffer) {
          setHasOutput(true)
          terminal.write(new Uint8Array(event.data))
        } else {
          try {
            const payload = JSON.parse(String(event.data))
            if (payload.type === 'error') {
              setMessage(payload.message)
              setState('error')
            }
            // NORTE.2.14: el servidor se reemplazó en esta misma pestaña.
            if (payload.type === 'start' && isProcess) {
              terminal.clear()
              setHasOutput(false)
              setExitCode(null)
              stateRef.current = 'connected'
              setState('connected')
            }
            if (payload.type === 'exit') {
              if (isProcess) setExitCode(payload.code)
              if (payload.binaryChanged === true) reopen()
              else {
                stateRef.current = 'exited'
                setState('exited')
              }
            }
          } catch {
            /* Ignore malformed control messages. */
          }
        }
      }
      socket.onerror = () => {
        setMessage(
          isShell ? t('Could not connect to the terminal.') : t('Could not connect to OpenCode.'),
        )
        setState('error')
      }
      socket.onclose = () => {
        if (socketRef.current !== socket) return
        setState((current) => (current === 'connected' ? 'exited' : current))
      }
    }
    connect()
    const input = terminal.onData((data) => {
      if (!isProcess && stateRef.current === 'exited' && data === '\r') {
        reopen()
        return
      }
      if (socketRef.current?.readyState === WebSocket.OPEN)
        socketRef.current.send(JSON.stringify({ type: 'input', data }))
    })
    const resize = () => {
      if (!host.clientWidth || !host.clientHeight) return
      fit.fit()
      if (socketRef.current?.readyState === WebSocket.OPEN)
        socketRef.current.send(
          JSON.stringify({ type: 'resize', cols: terminal.cols, rows: terminal.rows }),
        )
    }
    resizeRef.current = resize
    const unsubscribeSettings = subscribeTerminalSettings(() => {
      const settings = readTerminalSettings()
      Object.assign(terminal.options, settings, {
        fontSize: Math.round(settings.fontSize * uiScaleRef.current),
      })
      resize()
    })
    const observer = new ResizeObserver(resize)
    observer.observe(host)
    const themeHost = host.closest('[data-theme]')
    const themeObserver = new MutationObserver(() => {
      const theme = getTerminalTheme()
      terminal.options.theme = theme
      const viewport = host.querySelector<HTMLElement>('.xterm-viewport')
      if (viewport) viewport.style.backgroundColor = theme.background
    })
    if (themeHost)
      themeObserver.observe(themeHost, { attributes: true, attributeFilter: ['data-theme'] })
    return () => {
      unsubscribeSettings()
      observer.disconnect()
      themeObserver.disconnect()
      input.dispose()
      socketRef.current?.close()
      socketRef.current = null
      terminal.dispose()
      terminalRef.current = null
      resizeRef.current = null
    }
  }, [projectId, processId, attempt, isShell, isProcess, focusOnMount, reopen, flushInput])

  useEffect(() => {
    if (!pendingInput?.some((input) => !sentInputs.current.has(input.id))) return
    // Shell terminada o caída: reabrir; `onopen` envía lo pendiente.
    if (stateRef.current === 'exited' || stateRef.current === 'error') reopen()
    else if (socketRef.current) flushInput(socketRef.current)
  }, [pendingInput, flushInput, reopen])

  useEffect(() => {
    if (!terminalRef.current) return
    terminalRef.current.options.fontSize = Math.round(readTerminalSettings().fontSize * uiScale)
    resizeRef.current?.()
  }, [uiScale])

  return (
    <section
      className="flex-1 min-w-0 h-full flex flex-col overflow-hidden"
      style={{ backgroundColor: isShell ? 'var(--app-surface)' : OPENCODE_BLACK }}
      aria-label={isShell ? t('Project terminal') : t('OpenCode terminal')}
    >
      {isProcess && (
        <header className="flex shrink-0 items-center justify-end gap-3 border-b border-app px-3 py-2 text-xs">
          {state === 'exited' && (
            <span>{t('Exited ({code})', { code: String(exitCode ?? '—') })}</span>
          )}
          <button
            type="button"
            className="text-app-accent"
            onClick={() => {
              void fetch(
                `/api/dev-processes/${encodeURIComponent(processId ?? '')}/${state === 'exited' ? 'restart' : 'stop'}?project=${encodeURIComponent(projectId)}`,
                { method: 'POST' },
              )
                .then(async (response) => {
                  if (!response.ok) throw new Error(await response.text())
                  if (state === 'exited') reopen()
                })
                .catch((error: unknown) => {
                  setMessage(String(error))
                  setState('error')
                })
            }}
          >
            {state === 'exited' ? t('Restart') : t('Stop')}
          </button>
        </header>
      )}
      <div className="relative flex-1 min-h-0 p-2">
        {/* xterm mouse coordinates use unscaled CSS cells; cancel the ancestor zoom here.
            Chromium resolves percentages against the parent at this zoom, so 100% already
            fills its content box; multiplying by uiScale would overflow the panel. */}
        <div
          ref={hostRef}
          className="min-h-0"
          style={{ zoom: 1 / uiScale, width: '100%', height: '100%' }}
        />
        {!hasOutput && state !== 'error' && state !== 'exited' && (
          <div className="absolute inset-0 z-10 flex items-center justify-center text-[var(--app-text-muted)]">
            <Loader2
              size={16}
              className="animate-spin"
              role="status"
              aria-label={isShell ? t('Starting terminal') : t('Starting OpenCode')}
            />
          </div>
        )}
        {(state === 'error' || (!isProcess && state === 'exited')) && (
          <div className="absolute inset-0 z-10 flex items-center justify-center gap-3 text-sm text-[var(--app-text-muted)]">
            {state === 'error' && <span role="alert">{message}</span>}
            <Tooltip content={t('Reopen')}>
              <button
                type="button"
                onClick={reopen}
                className="text-[var(--app-accent)]"
                aria-label={t('Reopen')}
              >
                <RotateCcw size={16} />
              </button>
            </Tooltip>
          </div>
        )}
      </div>
    </section>
  )
}
