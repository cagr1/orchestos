import { Check, ChevronDown } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { ProviderLogo } from '@/components/common/ProviderLogos'
import { Tooltip } from '@/components/ui/tooltip'
import { type AddToChatTarget, addToChatTarget } from './add-to-chat-target'

/** `menu` is returned apart so a scrolling tray does not clip it. */
export function useAddToChatGroup({
  targets,
  activeTargetId,
  canSend,
  busy = false,
  onSend,
}: {
  targets: AddToChatTarget[]
  activeTargetId: string | null
  canSend: boolean
  busy?: boolean
  onSend: (chosen?: string) => void
}) {
  const [open, setOpen] = useState(false)
  const picker = useRef<HTMLDivElement>(null)
  const toggle = useRef<HTMLButtonElement>(null)
  const targetId = addToChatTarget(targets, activeTargetId)
  useEffect(() => {
    if (!open) return
    const outside = (event: PointerEvent) => {
      if (
        !picker.current?.contains(event.target as Node) &&
        !toggle.current?.contains(event.target as Node)
      )
        setOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    const onBlur = () => setOpen(false)
    document.addEventListener('pointerdown', outside)
    document.addEventListener('keydown', onKeyDown)
    window.addEventListener('blur', onBlur)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('blur', onBlur)
    }
  }, [open])
  const send = (chosen?: string) => {
    setOpen(false)
    onSend(chosen)
  }

  const menu = open && targets.length > 1 && (
    <div
      ref={picker}
      role="menu"
      className="absolute bottom-full right-0 mb-1.5 max-h-60 overflow-auto min-w-40 rounded-control bg-app-surface border border-app shadow-2xl p-3 z-50"
    >
      {targets.map((target) => (
        <button
          key={target.id}
          type="button"
          role="menuitem"
          onClick={() => send(target.id)}
          className="flex w-full items-center gap-2 rounded-control p-1 text-left hover:bg-app-elevated"
        >
          <ProviderLogo id={target.agent} size={14} />
          <span className="flex-1">{target.name}</span>
          {target.id === activeTargetId && <Check size={14} />}
        </button>
      ))}
    </div>
  )
  const group = (
    <div className="inline-flex shrink-0 items-center">
      <Tooltip content={targetId && canSend ? 'Add to chat' : 'Open a session'}>
        <button
          type="button"
          disabled={!targetId || !canSend || busy}
          aria-busy={busy}
          className={`rounded-control border border-app px-2 py-1 hover:bg-app-elevated disabled:opacity-50 ${targets.length > 1 ? 'rounded-r-none' : ''}`}
          onClick={() => send()}
        >
          {busy ? 'Sending' : 'Add to chat'}
        </button>
      </Tooltip>
      {targets.length > 1 && (
        <button
          type="button"
          ref={toggle}
          aria-label="Choose agent"
          aria-haspopup="menu"
          aria-expanded={open}
          disabled={!canSend || busy}
          onClick={() => setOpen((value) => !value)}
          className="rounded-control rounded-l-none border border-l-0 border-app px-1 py-1 hover:bg-app-elevated disabled:opacity-50"
        >
          <ChevronDown size={16} />
        </button>
      )}
    </div>
  )
  return { menu, group }
}
