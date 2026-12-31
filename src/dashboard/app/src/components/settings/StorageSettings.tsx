import { useEffect, useRef, useState } from 'react'
import {
  cleanStorage,
  getStorage,
  type StorageCategory,
  type StorageResponse,
  saveStorageRetention,
} from '../../api/storage'
import { t, tn } from '../../i18n'
import { serverText } from '../../i18n/server-messages'
import { ConfirmDialog } from '../common/ConfirmDialog'
import { Button } from '../ui/button'
import {
  SettingsGroup,
  SettingsPage,
  SettingsRow,
  SettingsSegmented,
  SettingsTooltipLabel,
} from './primitives'

export function formatStorageBytes(bytes: number): string {
  if (bytes >= 1_000_000_000) return `${(bytes / 1_000_000_000).toFixed(1)} GB`
  if (bytes >= 1_000_000) return `${Math.round(bytes / 1_000_000)} MB`
  if (bytes >= 1000) return `${Math.round(bytes / 1000)} KB`
  return `${bytes} B`
}
const colors = [
  'var(--app-accent)',
  'color-mix(in srgb, var(--app-accent) 65%, transparent)',
  'color-mix(in srgb, var(--app-accent) 35%, transparent)',
  'var(--app-muted, var(--app-text-muted))',
]
const ages = [
  { value: '7', label: '7 d' },
  { value: '30', label: '30 d' },
  { value: '90', label: '90 d' },
]

export function StorageSettings() {
  const [data, setData] = useState<StorageResponse | null>(null)
  const [age, setAge] = useState('30')
  const [selected, setSelected] = useState<Set<string> | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [confirm, setConfirm] = useState<StorageCategory[] | null>(null)
  const [cleanup, setCleanup] = useState<Awaited<ReturnType<typeof cleanStorage>> | null>(null)
  const [revision, setRevision] = useState(0)
  const [enableDays, setEnableDays] = useState<number | null>(null)
  const dialogRef = useRef<HTMLDivElement>(null)
  const cancelRef = useRef<HTMLButtonElement>(null)
  const freeRef = useRef<HTMLButtonElement>(null)
  // biome-ignore lint/correctness/useExhaustiveDependencies: revision requests the post-clean rescan.
  useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    setError(null)
    getStorage(Number(age), controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return
        setData(result)
        setSelected(
          (previous) =>
            previous ??
            new Set(
              result.tools.flatMap((tool) =>
                tool.categories.filter((row) => row.preselected).map((row) => row.id),
              ),
            ),
        )
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted)
          setError(error instanceof Error ? error.message : t('Storage scan failed'))
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false)
      })
    return () => controller.abort()
  }, [age, revision])
  useEffect(() => {
    if (confirm) cancelRef.current?.focus()
    else freeRef.current?.focus()
  }, [confirm])
  useEffect(() => {
    if (!confirm) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busy) setConfirm(null)
      if (event.key !== 'Tab') return
      event.preventDefault()
      const buttons = Array.from(
        dialogRef.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [],
      )
      const index = buttons.indexOf(document.activeElement as HTMLButtonElement)
      buttons[(index + (event.shiftKey ? -1 : 1) + buttons.length) % buttons.length]?.focus()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [confirm, busy])
  const rows =
    data?.tools.flatMap((tool) =>
      tool.categories.filter((row) => row.reclaimable && row.files > 0 && selected?.has(row.id)),
    ) ?? []
  const selectedBytes = rows.reduce((sum, row) => sum + row.bytes, 0)
  const status = cleanup
    ? `${t('Freed {size}', { size: formatStorageBytes(cleanup.freedBytes) })}${cleanup.skipped > 0 ? ` · ${t('{count} in use', { count: cleanup.skipped })}` : ''}`
    : data
      ? t('{total} · {reclaimable} reclaimable', {
          total: formatStorageBytes(data.totalBytes),
          reclaimable: formatStorageBytes(data.reclaimableBytes),
        })
      : undefined
  const saveRetention = (days: number) => {
    setEnableDays(null)
    setBusy(true)
    setError(null)
    saveStorageRetention(days)
      .then((result) =>
        setData((current) =>
          current ? { ...current, retentionDays: result.retentionDays } : current,
        ),
      )
      .catch((error: unknown) =>
        setError(error instanceof Error ? error.message : t('Retention save failed')),
      )
      .finally(() => setBusy(false))
  }
  const remove = async () => {
    if (!confirm) return
    setBusy(true)
    setError(null)
    try {
      const result = await cleanStorage(
        confirm.map((row) => row.id),
        Number(age),
      )
      setCleanup(result)
      setConfirm(null)
      setRevision((value) => value + 1)
    } catch (error) {
      setError(error instanceof Error ? error.message : t('Storage cleanup failed'))
    } finally {
      setBusy(false)
    }
  }
  return (
    <SettingsPage
      wide
      title={t('Storage')}
      status={
        <span role="status" className="text-xs text-app-muted tabular-nums">
          {status}
        </span>
      }
      actions={
        !loading && rows.length > 0 ? (
          <Button ref={freeRef} disabled={busy} onClick={() => setConfirm(rows)}>
            {t('Delete {size}…', { size: formatStorageBytes(selectedBytes) })}
          </Button>
        ) : undefined
      }
    >
      {error && !confirm && (
        <div className="flex items-center gap-3">
          <p role="alert" className="text-xs text-app-error">
            {error}
          </p>
          {!data && (
            <Button
              variant="secondary"
              size="compact"
              onClick={() => setRevision((value) => value + 1)}
            >
              {t('Try again')}
            </Button>
          )}
        </div>
      )}
      {loading ? (
        <div
          role="status"
          aria-label={t('Loading storage')}
          className="grid grid-cols-2 gap-3 xl:grid-cols-5 motion-safe:animate-pulse"
        >
          {['codex', 'claude', 'opencode', 'orchestos'].map((key) => (
            <div key={key} className="h-36 rounded-card bg-app-card p-4">
              <div className="h-3 w-16 rounded-control bg-app-elevated" />
              <div className="mt-4 h-7 w-24 rounded-control bg-app-elevated" />
              <div className="mt-4 h-5 rounded-control bg-app-elevated" />
            </div>
          ))}
        </div>
      ) : (
        data && (
          <>
            <div className="space-y-2">
              <div
                aria-hidden="true"
                data-storage-bar
                className="flex h-2 overflow-hidden rounded-full bg-app-elevated"
              >
                {data.tools.map((tool, index) => (
                  <span
                    key={tool.id}
                    style={{
                      width: `${data.totalBytes ? (tool.bytes / data.totalBytes) * 100 : 0}%`,
                      background: colors[index % colors.length],
                    }}
                  />
                ))}
              </div>
              <div className="flex flex-wrap items-center gap-4 text-xs text-app-muted tabular-nums">
                {data.tools.map((tool, index) => (
                  <span key={tool.id} className="inline-flex items-center gap-1">
                    <span aria-hidden="true" style={{ color: colors[index % colors.length] }}>
                      ●
                    </span>
                    {tool.label} {formatStorageBytes(tool.bytes)}
                  </span>
                ))}
              </div>
            </div>
            {data.tools.map((tool) => (
              <SettingsGroup
                key={tool.id}
                title={
                  <span className="flex justify-between pr-3">
                    <span>
                      {tool.label} · {formatStorageBytes(tool.bytes)}
                    </span>
                    {tool.categories.some((row) => row.reclaimable) && <span>{t('Delete')}</span>}
                  </span>
                }
              >
                {tool.categories.map((row) => (
                  <SettingsRow
                    key={row.id}
                    label={serverText(row.label)}
                    description={row.note && serverText(row.note)}
                  >
                    <span className="text-xs text-app-muted tabular-nums">
                      {formatStorageBytes(row.bytes)}
                    </span>
                    <span className="flex w-10 justify-end">
                      {row.reclaimable && (
                        <input
                          type="checkbox"
                          className="size-4 cursor-pointer accent-[var(--app-primary)] [color-scheme:dark] [[data-theme=light]_&]:[color-scheme:light]"
                          aria-label={t('Delete {tool} {category}', {
                            tool: tool.label,
                            category: row.label,
                          })}
                          checked={selected?.has(row.id) ?? false}
                          disabled={busy}
                          onChange={(event) => {
                            const checked = event.target.checked
                            setSelected((previous) => {
                              const next = new Set(previous)
                              if (checked) next.add(row.id)
                              else next.delete(row.id)
                              return next
                            })
                          }}
                        />
                      )}
                    </span>
                  </SettingsRow>
                ))}
              </SettingsGroup>
            ))}
            <SettingsGroup title={t('Sessions')}>
              <SettingsRow label={t('Older than')}>
                <SettingsSegmented
                  value={age}
                  options={ages}
                  ariaLabel={t('Older than')}
                  onChange={(value) => {
                    if (!busy) {
                      setCleanup(null)
                      setAge(value)
                    }
                  }}
                />
              </SettingsRow>
              <SettingsRow
                label={
                  <SettingsTooltipLabel
                    label={t('Auto-clean')}
                    content={t(
                      'Deletes Codex, Claude Code and OrchestOS chat sessions older than the age you pick, daily.',
                    )}
                  />
                }
              >
                <SettingsSegmented
                  value={String(data.retentionDays)}
                  options={[{ value: '0', label: t('Off') }, ...ages]}
                  ariaLabel={t('Auto-clean')}
                  onChange={(value) => {
                    if (busy) return
                    const days = Number(value)
                    // A shorter age deletes more, like turning it on.
                    const deletesMore =
                      days > 0 && (data.retentionDays === 0 || days < data.retentionDays)
                    if (deletesMore) setEnableDays(days)
                    else saveRetention(days)
                  }}
                />
              </SettingsRow>
            </SettingsGroup>
          </>
        )
      )}
      {confirm && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="storage-confirm-title"
          ref={dialogRef}
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-xs"
        >
          <div className="w-full max-w-md rounded-card bg-app-surface border border-app/40 p-5 shadow-2xl space-y-4 text-xs">
            <div id="storage-confirm-title" className="text-app font-bold text-sm">
              {t('Delete from this computer')}
            </div>
            <ul className="space-y-2 text-app-muted">
              {confirm.map((row) => (
                <li key={row.id}>
                  {
                    data?.tools.find((tool) =>
                      tool.categories.some((category) => category.id === row.id),
                    )?.label
                  }{' '}
                  {serverText(row.label)} — {formatStorageBytes(row.bytes)} —{' '}
                  {tn(row.files, '{count} file', '{count} files')}
                </li>
              ))}
            </ul>
            <p className="text-app-muted">{t('Memory, sign-ins, settings and databases stay.')}</p>
            {error && (
              <p role="alert" className="text-xs text-app-error">
                {error}
              </p>
            )}
            <div className="flex justify-end gap-2 pt-2 border-t border-app">
              <Button
                ref={cancelRef}
                variant="ghost"
                disabled={busy}
                onClick={() => setConfirm(null)}
              >
                {t('Cancel')}
              </Button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void remove()}
                className="px-3 py-1.5 rounded-control bg-rose-600 hover:bg-rose-500 text-white font-bold"
              >
                {t('Delete')}
              </button>
            </div>
          </div>
        </div>
      )}
      {enableDays !== null && (
        <ConfirmDialog
          title={t('Auto-clean after {enableDays} days', { enableDays })}
          body={t(
            'Codex, Claude Code and OrchestOS chat sessions older than {days} days are deleted from this computer, daily.',
            { days: enableDays },
          )}
          confirmLabel={t('Auto-clean')}
          dontAsk={false}
          onCancel={() => setEnableDays(null)}
          onConfirm={() => saveRetention(enableDays)}
        />
      )}
    </SettingsPage>
  )
}
