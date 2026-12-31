import { Check, Download, RefreshCw } from 'lucide-react'
import { motion, useReducedMotion } from 'motion/react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { spring } from '@/lib/springs'
import { type CliUpdateEntry, getCliUpdates, updateProvider } from '../../api/settings'
import { msg, t } from '../../i18n'
import { serverText } from '../../i18n/server-messages'
import { ProviderLogo } from '../common/ProviderLogos'
import { Button } from '../ui/button'
import { cliUpdatesLabel, runCliUpdatesSequentially } from './cli-updates-helpers'

/** `from`: versión instalada cuando falló; si el sondeo ve otra, el error ya no aplica. */
type Result = {
  ok: boolean
  text: string
  version?: string
  detail?: string
  from?: string | null
}
const POLL_MS = 30 * 60_000
export function CliUpdatesEntry({
  onVisibilityChange,
}: {
  onVisibilityChange: (visible: boolean) => void
}) {
  const [clis, setClis] = useState<CliUpdateEntry[]>([])
  const [open, setOpen] = useState(false)
  const [running, setRunning] = useState<string | null>(null)
  const [results, setResults] = useState<Record<string, Result>>({})
  const [retained, setRetained] = useState<CliUpdateEntry[]>([])
  const root = useRef<HTMLDivElement>(null)
  const alive = useRef(false)
  const lastFetch = useRef(0)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const requestSeq = useRef(0)
  const lock = useRef(false)
  const popoverGeneration = useRef(0)
  const reduceMotion = useReducedMotion()
  const fetchStatus = useCallback(async function fetchStatus(attempt = 0) {
    const seq = ++requestSeq.current
    clearTimeout(timer.current)
    try {
      const snapshot = await getCliUpdates()
      if (!alive.current || seq !== requestSeq.current) return
      lastFetch.current = Date.now()
      setClis(snapshot.clis)
      clearTimeout(timer.current)
      timer.current = setTimeout(
        () => {
          void fetchStatus(snapshot.checking && attempt < 15 ? attempt + 1 : 0)
        },
        snapshot.checking && attempt < 15 ? 4_000 : POLL_MS,
      )
    } catch {
      if (!alive.current || seq !== requestSeq.current) return
      clearTimeout(timer.current)
      timer.current = setTimeout(() => {
        void fetchStatus()
      }, POLL_MS)
    }
  }, [])
  useEffect(() => {
    alive.current = true
    void fetchStatus()
    const visible = () => {
      if (document.visibilityState === 'visible' && Date.now() - lastFetch.current > POLL_MS)
        void fetchStatus()
    }
    document.addEventListener('visibilitychange', visible)
    return () => {
      alive.current = false
      clearTimeout(timer.current)
      document.removeEventListener('visibilitychange', visible)
    }
  }, [fetchStatus])
  const updates = clis.filter((cli) => cli.updateAvailable)
  // Un CLI que el sondeo ya ve al día (p. ej. actualizado por fuera) no conserva su error.
  useEffect(() => {
    setResults((previous) => {
      const stale = Object.keys(previous).filter(
        (id) =>
          !previous[id]?.ok &&
          clis.some(
            (cli) => cli.id === id && (!cli.updateAvailable || cli.version !== previous[id]?.from),
          ),
      )
      if (!stale.length) return previous
      const next = { ...previous }
      for (const id of stale) delete next[id]
      return next
    })
  }, [clis])
  const visible = updates.length > 0 || open
  useEffect(() => {
    onVisibilityChange(visible)
  }, [visible, onVisibilityChange])
  const close = useCallback(() => {
    popoverGeneration.current++
    setOpen(false)
    setResults({})
    setRetained([])
  }, [])
  useEffect(() => {
    if (!open) return
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close()
    }
    const outside = (event: MouseEvent) => {
      if (!root.current?.contains(event.target as Node)) close()
    }
    document.addEventListener('keydown', key)
    document.addEventListener('mousedown', outside)
    return () => {
      document.removeEventListener('keydown', key)
      document.removeEventListener('mousedown', outside)
    }
  }, [open, close])
  const resultText = (result?: Result) => {
    const key = result?.text ?? ''
    return t(key, { version: result?.version ?? '' })
  }
  async function update(cli: CliUpdateEntry) {
    if (!alive.current) return
    const generation = popoverGeneration.current
    setRunning(cli.id)
    setResults(({ [cli.id]: _stale, ...rest }) => rest)
    let result: Result
    try {
      const response = await updateProvider(cli.id)
      result = response.ok
        ? {
            ok: true,
            text: response.version ? msg('Updated to {version}') : msg('Updated'),
            version: response.version,
          }
        : { ok: false, text: msg('Update failed'), detail: response.output, from: cli.version }
    } catch (error) {
      result = {
        ok: false,
        text: msg('Update failed'),
        detail: error instanceof Error ? error.message : String(error),
        from: cli.version,
      }
    }
    if (alive.current) {
      if (generation === popoverGeneration.current)
        setResults((previous) => ({ ...previous, [cli.id]: result }))
      await fetchStatus()
    }
  }
  async function run(rows: CliUpdateEntry[]) {
    if (lock.current) return
    lock.current = true
    try {
      await runCliUpdatesSequentially(rows, update)
    } finally {
      lock.current = false
      if (alive.current) setRunning(null)
    }
  }
  if (!visible) return null
  const rows = [
    ...retained,
    ...updates.filter((cli) => !retained.some((row) => row.id === cli.id)),
  ].map((row) => clis.find((cli) => cli.id === row.id) ?? row)
  const enter = {
    initial: reduceMotion ? false : { opacity: 0, y: 4 },
    animate: { opacity: 1, y: 0 },
    transition: reduceMotion ? { duration: 0 } : spring.fast,
  }
  return (
    <div ref={root} className="relative ml-auto">
      <button
        type="button"
        data-cli-updates-entry
        aria-label={cliUpdatesLabel(updates.length)}
        title={cliUpdatesLabel(updates.length)}
        onClick={() => {
          if (open) close()
          else {
            setResults(
              Object.fromEntries(
                updates.flatMap((cli) =>
                  cli.lastFailure
                    ? [
                        [
                          cli.id,
                          {
                            ok: false,
                            text: msg('Update failed'),
                            detail: cli.lastFailure.output,
                            from: cli.lastFailure.from,
                          },
                        ],
                      ]
                    : [],
                ),
              ),
            )
            setRetained(updates)
            setOpen(true)
          }
        }}
        className="flex items-center gap-1.5 py-0.5 px-1 rounded-control transition-colors hover:bg-app-surface/60 text-app-muted hover:text-app"
      >
        <Download size={14} />
        {updates.length}
      </button>
      {open && (
        <motion.div
          {...enter}
          className="absolute right-0 bottom-full mb-1.5 w-80 max-w-[calc(100vw-1rem)] max-h-[calc(100vh-4rem)] overflow-y-auto p-3 rounded-control bg-app-surface border border-app shadow-2xl z-50 text-app font-sans space-y-3"
        >
          {rows.map((cli) => (
            <div key={cli.id} data-cli-update-row={cli.id} className="space-y-1">
              <div className="flex items-center gap-2">
                <ProviderLogo id={cli.id} size={16} />
                <span className="font-semibold text-xs">{cli.label}</span>
                {!results[cli.id]?.ok && (
                  <Button
                    variant="secondary"
                    size="sm"
                    className={`ml-auto ${running === cli.id ? '[&_svg]:animate-spin' : ''}`}
                    leadingIcon={running === cli.id ? RefreshCw : undefined}
                    disabled={!cli.canUpdate || running !== null}
                    onClick={() => {
                      void run([cli])
                    }}
                  >
                    {t('Update')}
                  </Button>
                )}
              </div>
              {!results[cli.id]?.ok && (
                <div className="font-mono text-[11px]">
                  {cli.version ?? '—'} → {cli.latestVersion ?? '—'}
                </div>
              )}
              {!cli.canUpdate && (
                <p className="text-app-muted text-[11px]">{cli.reason && serverText(cli.reason)}</p>
              )}
              {results[cli.id] && (
                <motion.div
                  {...enter}
                  data-cli-update-result={results[cli.id]?.ok ? 'ok' : 'error'}
                  className="text-[11px]"
                >
                  {results[cli.id]?.ok ? (
                    <span className="flex items-center gap-1">
                      <Check size={12} aria-hidden="true" />
                      {resultText(results[cli.id])}
                    </span>
                  ) : results[cli.id]?.detail ? (
                    <details>
                      <summary>{resultText(results[cli.id])}</summary>
                      <pre className="max-h-40 overflow-y-auto whitespace-pre-wrap break-words">
                        {results[cli.id]?.detail?.slice(-4000)}
                      </pre>
                    </details>
                  ) : (
                    resultText(results[cli.id])
                  )}
                </motion.div>
              )}
            </div>
          ))}
          <div className="border-t border-app pt-2">
            <Button
              variant="secondary"
              size="sm"
              disabled={
                running !== null || !updates.some((cli) => cli.canUpdate && !results[cli.id]?.ok)
              }
              onClick={() => {
                void run(updates.filter((cli) => cli.canUpdate && !results[cli.id]?.ok))
              }}
            >
              {t('Update all')}
            </Button>
          </div>
        </motion.div>
      )}
    </div>
  )
}
