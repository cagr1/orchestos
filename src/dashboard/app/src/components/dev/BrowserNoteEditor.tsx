import { Check } from 'lucide-react'
import { type RefObject, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { t } from '../../i18n'
import { useCapture } from './BrowserNoteChip'
import type { StagedPick } from './browser-picks'
import { browserComposerPlacement } from './dev-browser'

export type BrowserNote = {
  pick: StagedPick
  text: string
  onText: (text: string) => void
  onSave: () => void
  onCancel: () => void
}

export function noteKey(event: {
  key: string
  shiftKey: boolean
  isComposing: boolean
  keyCode: number
}): 'save' | 'cancel' | null {
  // 229 is the key that confirms an IME composition in Safari.
  if (event.isComposing || event.keyCode === 229) return null
  if (event.key === 'Escape') return 'cancel'
  return event.key === 'Enter' && !event.shiftKey ? 'save' : null
}

const EDITOR_WIDTH = 288

type Box = { x: number; y: number; width: number; height: number }

/** Beside the element when it is in view; at the bottom for a drawing or a narrow panel. */
export function notePosition({
  width,
  height,
  editor,
  frame,
  rect,
}: {
  width: number
  height: number
  editor: { width: number; height: number }
  frame?: Box
  rect?: Box
}): { left: number; right?: number; top?: number; bottom?: number; width?: number } {
  if (width < 480) return { left: 8, right: 8, bottom: 8 }
  const centred = { left: (width - editor.width) / 2, bottom: 8, width: editor.width }
  if (!frame || !rect) return centred
  if (
    rect.y + rect.height <= 0 ||
    rect.y >= frame.height ||
    rect.x + rect.width <= 0 ||
    rect.x >= frame.width
  )
    return centred
  const y = frame.y + rect.y
  const side = browserComposerPlacement({ y, height: rect.height }, height, editor.height)
  if (side === 'reserved') return centred
  return {
    left: Math.max(8, Math.min(frame.x + rect.x, width - editor.width - 8)),
    top: Math.max(8, side === 'bottom' ? y + rect.height + 8 : y - editor.height - 8),
    width: editor.width,
  }
}

export function BrowserNoteEditor({
  pick,
  text,
  onText,
  onSave,
  onCancel,
  frame,
  rect,
}: BrowserNote & { frame: RefObject<HTMLIFrameElement | null>; rect?: Box }) {
  const shot = useCapture(pick.capture)
  const [value, setValue] = useState(text)
  const box = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const [style, setStyle] = useState<ReturnType<typeof notePosition> & { marginBottom?: string }>({
    left: 8,
    bottom: 8,
    width: EDITOR_WIDTH,
  })
  useEffect(() => input.current?.focus(), [])
  useLayoutEffect(() => {
    const editor = box.current
    const container = editor?.offsetParent as HTMLElement | null
    if (!editor || !container) return
    const measure = () => {
      const outer = container.getBoundingClientRect()
      const inner = frame.current?.getBoundingClientRect()
      // The floating composer of the expanded Browser covers the bottom.
      const cover =
        Number.parseFloat(getComputedStyle(editor).getPropertyValue('--browser-composer-cover')) ||
        0
      setStyle({
        ...notePosition({
          width: outer.width,
          height: outer.height - cover,
          editor: { width: EDITOR_WIDTH, height: editor.offsetHeight },
          frame: inner && {
            x: inner.x - outer.x,
            y: inner.y - outer.y,
            width: inner.width,
            height: inner.height,
          },
          rect,
        }),
        marginBottom: 'var(--browser-composer-cover, 0px)',
      })
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(container)
    return () => observer.disconnect()
  }, [frame, rect])
  return (
    <div
      ref={box}
      role="dialog"
      aria-label={t('Note')}
      data-note-editor
      style={style}
      className="absolute z-20 flex max-h-full flex-col gap-2 overflow-auto rounded-card border border-app bg-app-surface p-2 text-sm shadow-2xl focus-within:border-app-accent motion-safe:animate-in motion-safe:fade-in duration-150"
    >
      <div
        className={`size-24 shrink-0 overflow-hidden rounded-control border border-app bg-app-bg ${shot ? '' : 'motion-safe:animate-pulse'}`}
      >
        {shot?.dataUrl && <img src={shot.dataUrl} alt="" className="size-full object-contain" />}
      </div>
      <textarea
        ref={input}
        aria-label={t('Note')}
        placeholder={t('What to change')}
        rows={2}
        value={value}
        className="shrink-0 resize-none bg-transparent px-1 text-app outline-none placeholder:text-app-muted"
        onChange={(event) => {
          setValue(event.target.value)
          onText(event.target.value)
        }}
        onKeyDown={(event) => {
          const action = noteKey({
            key: event.key,
            shiftKey: event.shiftKey,
            isComposing: event.nativeEvent.isComposing,
            keyCode: event.keyCode,
          })
          if (!action) return
          event.preventDefault()
          event.stopPropagation()
          if (action === 'save') onSave()
          else onCancel()
        }}
      />
      <button
        type="button"
        aria-label={t('Save')}
        className="grid size-7 shrink-0 place-items-center self-end rounded-control bg-app-accent text-white hover:opacity-90"
        onClick={onSave}
      >
        <Check aria-hidden className="size-4" />
      </button>
    </div>
  )
}
