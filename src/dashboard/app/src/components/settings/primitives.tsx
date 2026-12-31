import { Info, Minus, Plus } from 'lucide-react'
import { motion, useReducedMotion } from 'motion/react'
import { type ComponentPropsWithoutRef, type ReactNode, useId } from 'react'
import { PageHeader } from '@/components/layout/page'
import { Button } from '@/components/ui/button'
import { Tooltip } from '@/components/ui/tooltip'
import { spring } from '@/lib/springs'
import { cn } from '@/lib/utils'
import { t } from '../../i18n'

export function SettingsPage({
  title,
  description,
  status,
  actions,
  wide,
  children,
}: {
  wide?: boolean
  title: ReactNode
  description?: ReactNode
  status?: ReactNode
  actions?: ReactNode
  children: ReactNode
}) {
  const reduce = useReducedMotion()
  return (
    <div data-ff data-settings-page className="flex-1 overflow-y-auto px-6 py-8">
      <motion.div
        initial={reduce ? false : { opacity: 0, y: 4 }}
        animate={{ opacity: 1, y: 0 }}
        transition={reduce ? { duration: 0 } : { duration: 0.15, ease: 'easeOut' }}
        className={cn('mx-auto flex w-full flex-col gap-6', 'max-w-[1040px]')}
      >
        <PageHeader title={title} description={description} actions={status} />
        <div className={cn('flex w-full flex-col gap-6', !wide && 'max-w-[760px]')}>{children}</div>
        {actions ? <div className="flex justify-end">{actions}</div> : null}
      </motion.div>
    </div>
  )
}

export function SettingsTooltipLabel({ label, content }: { label: ReactNode; content: string }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span>{label}</span>
      <TooltipInfo content={content} />
    </span>
  )
}

function TooltipInfo({ content }: { content: string }) {
  return (
    <Tooltip content={content}>
      <button
        type="button"
        aria-label={content}
        className="rounded-sm focus-visible:outline-app-accent"
      >
        <Info aria-hidden="true" className="size-3.5 text-app-muted" />
      </button>
    </Tooltip>
  )
}

export function SettingsGroup({ title, children }: { title?: ReactNode; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      {title ? <h2 className="px-1 text-xs font-medium text-app-muted">{title}</h2> : null}
      <div
        data-settings-group
        className="[&>*+*]:border-t [&>*+*]:[border-top-color:color-mix(in_srgb,var(--app-border)_50%,transparent)] overflow-hidden rounded-card border border-app bg-app-card"
      >
        {children}
      </div>
    </section>
  )
}

export function SettingsRow({
  label,
  description,
  children,
  'data-settings-anchor': settingsAnchor,
}: {
  'data-settings-anchor'?: string
  label: ReactNode
  description?: ReactNode
  children?: ReactNode
}) {
  return (
    <div
      data-settings-row
      data-settings-anchor={settingsAnchor}
      className="flex min-h-[52px] items-center justify-between gap-4 px-4 py-2"
    >
      <div className="min-w-0">
        <div className="text-[13px] font-medium text-app">{label}</div>
        {description ? <div className="text-xs text-app-muted">{description}</div> : null}
      </div>
      {children ? <div className="flex shrink-0 items-center">{children}</div> : null}
    </div>
  )
}

export function SettingsSegmented<T extends string>({
  value,
  onChange,
  options,
  ariaLabel,
}: {
  value: T
  onChange: (value: T) => void
  options: { value: T; label: ReactNode }[]
  ariaLabel: string
}) {
  const id = useId()
  const reduce = useReducedMotion()
  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      className="inline-flex h-7 items-stretch gap-0.5 rounded-control bg-app-bg p-0.5"
    >
      {options.map((opt) => {
        const active = opt.value === value
        return (
          // biome-ignore lint/a11y/useSemanticElements: radio ARIA sobre button; la selección y aria-checked son el contrato de Settings y de los gates
          <button
            key={opt.value}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => onChange(opt.value)}
            className={cn(
              'relative isolate rounded-control px-3 text-xs font-medium outline-none transition-colors',
              active ? 'text-app' : 'text-app-muted hover:text-app',
            )}
          >
            {active ? (
              <motion.span
                layoutId={`seg-${id}`}
                aria-hidden
                className="absolute inset-0 -z-10 rounded-control border border-app bg-app-elevated [[data-theme=light]_&]:bg-app-card"
                transition={reduce ? { duration: 0 } : spring.moderate}
              />
            ) : null}
            {opt.label}
          </button>
        )
      })}
    </div>
  )
}

export function SettingsStepper({
  value,
  onChange,
  min = 1,
  max,
  step = 1,
  unit,
  ariaLabel,
  editable,
  inputStep = step,
}: {
  editable?: boolean
  /** Granularidad del valor escrito, si difiere del salto de los botones. */
  inputStep?: number
  value: number
  onChange: (value: number) => void
  min?: number
  max?: number
  step?: number
  unit?: string
  ariaLabel: string
}) {
  const clamp = (n: number) =>
    Math.min(max ?? Infinity, Math.max(min, Number.isFinite(n) ? Number(n.toFixed(2)) : min))
  return (
    <fieldset aria-label={ariaLabel} className="min-w-0 flex items-center gap-1">
      <Button
        variant="ghost"
        size="icon-compact"
        aria-label={t('Decrease {ariaLabel}', { ariaLabel })}
        disabled={value <= min}
        onClick={() => onChange(clamp(value - step))}
      >
        <Minus />
      </Button>
      {editable ? (
        <input
          type="number"
          aria-label={ariaLabel}
          min={min}
          max={max}
          step={inputStep}
          value={value}
          onChange={(event) => onChange(event.target.valueAsNumber)}
          className="h-7 w-20 rounded-control border border-app bg-app-elevated px-2 text-center text-xs tabular-nums text-app [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none"
        />
      ) : (
        <span className="min-w-[56px] text-center text-xs tabular-nums text-app">
          {value}
          {unit ? <span className="ml-1 text-xs text-app-muted">{unit}</span> : null}
        </span>
      )}
      <Button
        variant="ghost"
        size="icon-compact"
        aria-label={t('Increase {ariaLabel}', { ariaLabel })}
        disabled={max !== undefined && value >= max}
        onClick={() => onChange(clamp(value + step))}
      >
        <Plus />
      </Button>
    </fieldset>
  )
}

export function SettingsSwitch({
  checked,
  className,
  ...props
}: Omit<ComponentPropsWithoutRef<'input'>, 'type' | 'role' | 'checked'> & { checked: boolean }) {
  return (
    <input
      {...props}
      type="checkbox"
      role="switch"
      aria-checked={checked}
      checked={checked}
      className={cn(
        'relative h-5 w-9 shrink-0 cursor-pointer appearance-none rounded-full bg-app-elevated shadow-[inset_0_0_0_1px_var(--app-border)] transition-colors after:absolute after:left-0.5 after:top-0.5 after:size-4 after:rounded-full after:bg-app-muted after:transition-transform checked:bg-[var(--app-primary)] checked:after:translate-x-4 checked:after:bg-[var(--app-on-primary)] disabled:cursor-default disabled:opacity-50',
        className,
      )}
    />
  )
}
