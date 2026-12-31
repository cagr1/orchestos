import { useEffect, useRef, useState } from 'react'
import { t } from '../../i18n'
import type { RunItem } from '../../types/orchestos'

// Un <img src> no lleva el token del dashboard; la captura se pide con fetch y se muestra como blob.
function RunScreenshot({ name, url }: { name: string; url: string }) {
  const [image, setImage] = useState<{ source: string; url: string } | null>(null)
  const [open, setOpen] = useState(false)
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const element = dialog.current
    if (!open || !element) return
    // Escape cierra la captura, no el panel que la contiene.
    const keepPanel = (event: KeyboardEvent) => {
      if (event.key === 'Escape') event.stopPropagation()
    }
    element.addEventListener('keydown', keepPanel)
    element.showModal()
    return () => element.removeEventListener('keydown', keepPanel)
  }, [open])
  useEffect(() => {
    const controller = new AbortController()
    let blobUrl: string | undefined
    void fetch(url, { signal: controller.signal })
      .then(async (response) => (response.ok ? response.blob() : null))
      .then((blob) => {
        if (!blob || controller.signal.aborted) return
        blobUrl = URL.createObjectURL(blob)
        setImage({ source: url, url: blobUrl })
      })
      .catch(() => {})
    return () => {
      controller.abort()
      if (blobUrl) URL.revokeObjectURL(blobUrl)
    }
  }, [url])
  return image?.source === url ? (
    <>
      <button
        type="button"
        aria-label={t('Open {name}', { name })}
        onClick={() => setOpen(true)}
        className="cursor-zoom-in rounded-control"
      >
        <img
          src={image.url}
          alt={name}
          data-screenshot-source={url}
          loading="lazy"
          className="max-w-full w-[240px] rounded-control border border-app"
        />
      </button>
      {open && (
        <dialog
          ref={dialog}
          aria-label={name}
          onClose={() => setOpen(false)}
          className="m-auto max-h-[94vh] max-w-[94vw] overflow-auto rounded-control border border-app bg-app-surface p-0 backdrop:bg-black/60"
        >
          <button
            type="button"
            aria-label={t('Close')}
            onClick={() => dialog.current?.close()}
            className="block cursor-zoom-out"
          >
            <img src={image.url} alt={name} className="max-w-full" />
          </button>
        </dialog>
      )}
    </>
  ) : null
}

export function RunScreenshots({ screenshots }: Pick<RunItem, 'screenshots'>) {
  if (!screenshots?.length) return null
  return (
    <div className="flex flex-wrap items-start gap-2">
      {screenshots.map(({ name, url }) => (
        <RunScreenshot key={url} name={name} url={url} />
      ))}
    </div>
  )
}
