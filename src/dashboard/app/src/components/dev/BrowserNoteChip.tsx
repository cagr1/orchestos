import { X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { t } from '../../i18n'
import { pickLabel, type StagedPick } from './browser-picks'

export function useCapture(capture: Promise<string | undefined>) {
  const [shot, setShot] = useState<{ dataUrl?: string } | null>(null)
  useEffect(() => {
    let current = true
    setShot(null)
    void capture.then((dataUrl) => {
      if (current) setShot({ dataUrl })
    })
    return () => {
      current = false
    }
  }, [capture])
  return shot
}

export function BrowserNoteChip({
  pick,
  number,
  domain,
  onOpen,
  onReselect,
  onRemove,
  removeLabel,
}: {
  pick: StagedPick
  number: number
  domain?: string
  onOpen?: () => void
  onReselect?: () => void
  onRemove?: () => void
  removeLabel?: string
}) {
  const shot = useCapture(pick.capture)
  return (
    <div
      data-note-chip
      className="flex w-60 max-w-full items-start gap-1 rounded-card border border-app bg-app-surface p-1 text-xs motion-safe:animate-in motion-safe:fade-in"
    >
      <button
        type="button"
        aria-label={t('Note {number}', { number })}
        disabled={!onOpen}
        onClick={onOpen}
        className="flex min-w-0 flex-1 items-start gap-2 text-left"
      >
        <span
          className={`relative size-14 shrink-0 overflow-hidden rounded-control bg-app-bg ${shot ? '' : 'motion-safe:animate-pulse'}`}
        >
          {shot?.dataUrl && <img src={shot.dataUrl} alt="" className="size-full object-contain" />}
          <span className="absolute left-0 top-0 grid min-w-4 place-items-center rounded-br-md bg-app-accent px-1 text-white">
            {number}
          </span>
        </span>
        <span className="min-w-0 flex-1">
          <span className="line-clamp-2 break-words">{pick.note.trim() || pickLabel(pick)}</span>
          {domain && <span className="block truncate text-app-muted">{domain}</span>}
        </span>
      </button>
      {onReselect && (
        <button type="button" className="shrink-0 underline" onClick={onReselect}>
          {t('Reselect')}
        </button>
      )}
      {onRemove && (
        <button
          type="button"
          aria-label={removeLabel}
          className="shrink-0 rounded-control p-1 text-app-muted hover:bg-app-hover hover:text-app disabled:opacity-50"
          disabled={pick.queued}
          onClick={onRemove}
        >
          <X aria-hidden size={14} />
        </button>
      )}
    </div>
  )
}
