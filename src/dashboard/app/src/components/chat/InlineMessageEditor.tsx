import { Button } from '@/components/ui/button'
import { t } from '../../i18n'

export function InlineMessageEditor({
  value,
  onChange,
  onCancel,
  onSend,
  sendDisabled,
}: {
  value: string
  onChange: (value: string) => void
  onCancel: () => void
  onSend: () => void
  sendDisabled: boolean
}) {
  return (
    <div className="flex w-full min-w-[min(32rem,60vw)] flex-col gap-2">
      <textarea
        // biome-ignore lint/a11y/noAutofocus: el usuario acaba de pulsar Edit; el foco va al texto que edita.
        autoFocus
        aria-label={t('Edit message')}
        value={value}
        rows={Math.min(10, value.split('\n').length + 1)}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Escape') onCancel()
          if (event.key === 'Enter' && !event.shiftKey) {
            event.preventDefault()
            if (!sendDisabled) onSend()
          }
        }}
        className="w-full resize-none bg-transparent text-app outline-none"
      />
      <div className="flex justify-end gap-2">
        <Button size="compact" variant="secondary" onClick={onCancel}>
          {t('Cancel')}
        </Button>
        <Button size="compact" disabled={sendDisabled} onClick={onSend}>
          {t('Send')}
        </Button>
      </div>
    </div>
  )
}

/**
 * The edited text is already the composer's draft: pressing its own Send makes the turn run with the
 * model and effort the composer shows. Falls back to focusing the composer if it cannot send yet.
 */
export async function sendThroughComposer(region: HTMLElement | null) {
  await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  const send = region?.querySelector<HTMLButtonElement>('button[aria-label="Send message"]')
  if (send && !send.disabled) send.click()
  else region?.querySelector('textarea')?.focus()
}
