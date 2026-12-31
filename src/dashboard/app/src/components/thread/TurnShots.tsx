import { ChevronLeft, ChevronRight, X } from 'lucide-react'
import { motion, useReducedMotion } from 'motion/react'
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { t } from '../../i18n'

const source = (projectId: string, name: string) =>
  `/api/projects/${encodeURIComponent(projectId)}/previews/${encodeURIComponent(name)}`

/** `null` cuando la captura ya no está en el servidor. */
function useShot(url: string | undefined, onMissing: () => void): string | null {
  const [image, setImage] = useState<{ source: string; url: string } | null>(null)
  const missing = useRef(onMissing)
  missing.current = onMissing
  useEffect(() => {
    if (!url) return
    const controller = new AbortController()
    let objectUrl: string | undefined
    void fetch(url, { signal: controller.signal })
      .then(async (response) => {
        if (response.status === 404 || response.status === 410) missing.current()
        return response.ok ? response.blob() : null
      })
      .then((blob) => {
        if (!blob || controller.signal.aborted) return
        objectUrl = URL.createObjectURL(blob)
        setImage({ source: url, url: objectUrl })
      })
      .catch(() => {})
    return () => {
      controller.abort()
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [url])
  return image && image.source === url ? image.url : null
}

function Gallery({
  projectId,
  names,
  onMissing,
  onClose,
}: {
  projectId: string
  names: string[]
  onMissing: (name: string) => void
  onClose: () => void
}) {
  const [position, setPosition] = useState(names.length - 1)
  const index = Math.min(position, names.length - 1)
  const name = names[index] ?? ''
  const image = useShot(source(projectId, name), () => onMissing(name))
  const panel = useRef<HTMLDivElement>(null)
  useEffect(() => panel.current?.focus(), [])
  const move = (delta: number) => setPosition((index + delta + names.length) % names.length)
  const button = 'rounded-control p-1 text-app-muted hover:bg-app-elevated hover:text-app'
  return createPortal(
    // biome-ignore lint/a11y/noNoninteractiveElementInteractions: Captura flechas, Escape y foco, como los demás diálogos.
    <div
      ref={panel}
      role="dialog"
      aria-modal="true"
      aria-label={t('Screenshots')}
      tabIndex={-1}
      className="fixed inset-0 z-50 flex flex-col items-center justify-center gap-3 bg-black/70 p-6 backdrop-blur-xs"
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault()
          event.stopPropagation()
          onClose()
        } else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
          event.preventDefault()
          move(event.key === 'ArrowRight' ? 1 : -1)
        } else if (event.key === 'Tab') {
          const controls = panel.current?.querySelectorAll<HTMLElement>('button')
          if (!controls?.length) return
          const first = controls[0]
          const last = controls[controls.length - 1]
          if (
            event.shiftKey &&
            (document.activeElement === first || document.activeElement === panel.current)
          ) {
            event.preventDefault()
            last?.focus()
          } else if (!event.shiftKey && document.activeElement === last) {
            event.preventDefault()
            first?.focus()
          }
        }
      }}
    >
      <div className="flex min-h-0 flex-1 items-center">
        {image && (
          <img
            src={image}
            alt={t('Preview screenshot')}
            className="max-h-full max-w-full rounded-control border border-app"
          />
        )}
      </div>
      <div className="flex items-center gap-2 rounded-control border border-app bg-app-surface p-1 text-sm">
        <button
          type="button"
          aria-label={t('Previous')}
          className={button}
          onClick={() => move(-1)}
        >
          <ChevronLeft className="size-4" />
        </button>
        <span data-shot-position="" className="tabular-nums text-app-muted">
          {index + 1}/{names.length}
        </span>
        <button type="button" aria-label={t('Next')} className={button} onClick={() => move(1)}>
          <ChevronRight className="size-4" />
        </button>
        <button type="button" aria-label={t('Close')} className={button} onClick={onClose}>
          <X className="size-4" />
        </button>
      </div>
    </div>,
    document.body,
  )
}

/** USO.21 — las capturas de Preview se ven sin desplegar la actividad. */
export function TurnShots({ projectId, names }: { projectId: string; names: string[] }) {
  const [gone, setGone] = useState<ReadonlySet<string>>(new Set())
  const [open, setOpen] = useState(false)
  const thumbnail = useRef<HTMLButtonElement>(null)
  const reducedMotion = useReducedMotion()
  const present = [...new Set(names)].filter((name) => !gone.has(name))
  const cover = present.at(-1)
  const missing = (name: string) => setGone((current) => new Set(current).add(name))
  const image = useShot(cover && source(projectId, cover), () => cover && missing(cover))
  if (!cover) return null
  return (
    <>
      <button
        ref={thumbnail}
        type="button"
        data-turn-shots=""
        aria-label={t('Screenshots')}
        onClick={() => setOpen(true)}
        className="relative my-1 block size-20 overflow-hidden rounded-control border border-app empty:hidden"
      >
        {image && (
          <motion.span
            key={cover}
            initial={reducedMotion ? false : { opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ duration: 0.14, ease: 'easeOut' }}
            className="block size-full"
          >
            <img src={image} alt={t('Preview screenshot')} className="size-full object-cover" />
            {present.length > 1 && (
              <span className="absolute right-1 bottom-1 rounded-control bg-black/70 px-1 text-xs tabular-nums text-white">
                +{present.length - 1}
              </span>
            )}
          </motion.span>
        )}
      </button>
      {open && (
        <Gallery
          projectId={projectId}
          names={present}
          onMissing={missing}
          onClose={() => {
            setOpen(false)
            thumbnail.current?.focus()
          }}
        />
      )}
    </>
  )
}
