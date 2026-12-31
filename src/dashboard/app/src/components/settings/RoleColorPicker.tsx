import { ROLE_COLOR_IDS, type RoleColorId, roleColorVar } from '@/lib/roleColors'
import { cn } from '@/lib/utils'
import { t } from '../../i18n'

/** USO.80 — punto que abre 6 muestras; radios nativos del mismo grupo: las flechas mueven la selección. */
export function RoleColorPicker({
  label,
  value,
  disabled,
  onChange,
}: {
  label: string
  value: RoleColorId
  disabled?: boolean
  onChange: (color: RoleColorId) => void
}) {
  const dot = (
    <span className="block size-4 rounded-full" style={{ backgroundColor: roleColorVar(value) }} />
  )
  if (disabled)
    return <span className="flex size-6 items-center justify-center opacity-40">{dot}</span>
  return (
    // biome-ignore lint/a11y/noNoninteractiveElementInteractions: Cierra el desplegable con Escape; details no lo trae.
    <details
      className="relative"
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') event.currentTarget.open = false
      }}
    >
      <summary
        aria-label={t('{label} color: {color}', { label, color: value })}
        className="flex size-6 cursor-pointer list-none items-center justify-center rounded-control hover:bg-app-elevated [&::-webkit-details-marker]:hidden"
      >
        {dot}
      </summary>
      <fieldset
        aria-label={t('{label} color', { label })}
        className="absolute right-0 top-full z-40 m-0 mt-1 flex items-center gap-2 rounded-card border border-app bg-app-surface p-2 shadow-2xl"
      >
        {ROLE_COLOR_IDS.map((color) => (
          <input
            key={color}
            type="radio"
            name={`${label}-color`}
            aria-label={color}
            checked={value === color}
            onChange={() => onChange(color)}
            style={{ backgroundColor: roleColorVar(color) }}
            className={cn(
              'm-0 size-4 cursor-pointer appearance-none rounded-full border border-transparent',
              value === color && 'ring-2 ring-app-text ring-offset-1 ring-offset-app-surface',
            )}
          />
        ))}
      </fieldset>
    </details>
  )
}
