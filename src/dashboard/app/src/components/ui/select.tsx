import * as SelectPrimitive from '@radix-ui/react-select'
import { Check, ChevronDown, ChevronUp } from 'lucide-react'
import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

export const MENU_SURFACE =
  'rounded-card border border-app bg-app-elevated p-1 text-xs text-app shadow-2xl [[data-theme=light]_&]:bg-app-card'
export const MENU_ITEM =
  'flex w-full cursor-pointer items-center gap-2 rounded-control px-2 py-1.5 text-left text-app-muted outline-none hover:bg-hover hover:text-app focus-visible:bg-hover focus-visible:text-app data-[highlighted]:bg-hover data-[highlighted]:text-app'
export const MENU_CHECK = 'size-3.5 shrink-0 text-app-accent'

// Radix reserva `value=""` para "sin selección".
const EMPTY = '__empty__'
const encode = (value: string) => value || EMPTY

export type SelectOption = {
  value: string
  label: ReactNode
  icon?: ReactNode
  hint?: ReactNode
  disabled?: boolean
}

export function Select({
  value,
  onChange,
  options,
  ariaLabel,
  placeholder,
  disabled,
  className,
}: {
  value: string
  onChange: (value: string) => void
  options: SelectOption[]
  ariaLabel: string
  placeholder?: string
  disabled?: boolean
  className?: string
}) {
  const known = options.some((option) => option.value === value)
  return (
    <SelectPrimitive.Root
      value={known ? encode(value) : ''}
      onValueChange={(next) => onChange(next === EMPTY ? '' : next)}
      disabled={disabled}
    >
      <SelectPrimitive.Trigger
        aria-label={ariaLabel}
        className={cn(
          'inline-flex h-7 cursor-pointer items-center justify-between gap-2 rounded-control border border-app bg-app-elevated px-3 text-xs text-app outline-none disabled:cursor-default disabled:opacity-50 [&>span:first-child]:truncate',
          className,
        )}
      >
        <SelectPrimitive.Value placeholder={placeholder} />
        <SelectPrimitive.Icon asChild>
          <ChevronDown aria-hidden="true" className="size-3.5 shrink-0 text-app-muted" />
        </SelectPrimitive.Icon>
      </SelectPrimitive.Trigger>
      <SelectPrimitive.Portal>
        <SelectPrimitive.Content
          position="popper"
          sideOffset={4}
          className={cn(
            MENU_SURFACE,
            'z-[100] max-h-[min(20rem,calc(var(--radix-select-content-available-height)/var(--ui-scale,1)))] min-w-[calc(var(--radix-select-trigger-width)/var(--ui-scale,1))] overflow-hidden',
          )}
        >
          <SelectPrimitive.ScrollUpButton className="flex justify-center text-app-muted">
            <ChevronUp aria-hidden="true" className="size-3.5" />
          </SelectPrimitive.ScrollUpButton>
          <SelectPrimitive.Viewport>
            {options.map((option) => (
              <SelectPrimitive.Item
                key={option.value}
                value={encode(option.value)}
                disabled={option.disabled}
                className={cn(MENU_ITEM, 'data-[disabled]:cursor-default data-[disabled]:opacity-50')}
              >
                {option.icon}
                <SelectPrimitive.ItemText>{option.label}</SelectPrimitive.ItemText>
                {option.hint ? <span className="text-app-muted">{option.hint}</span> : null}
                <SelectPrimitive.ItemIndicator className="ml-auto">
                  <Check aria-hidden="true" className={MENU_CHECK} />
                </SelectPrimitive.ItemIndicator>
              </SelectPrimitive.Item>
            ))}
          </SelectPrimitive.Viewport>
          <SelectPrimitive.ScrollDownButton className="flex justify-center text-app-muted">
            <ChevronDown aria-hidden="true" className="size-3.5" />
          </SelectPrimitive.ScrollDownButton>
        </SelectPrimitive.Content>
      </SelectPrimitive.Portal>
    </SelectPrimitive.Root>
  )
}
