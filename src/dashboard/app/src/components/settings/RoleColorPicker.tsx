import { ROLE_COLOR_IDS, type RoleColorId, roleColorVar } from '@/lib/roleColors'
import { cn } from '@/lib/utils'

/** USO.80 — 6 muestras; radios nativos del mismo grupo: las flechas mueven la selección. */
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
  return (
    <div className="flex items-center gap-2">
      <span className="text-xs text-app-muted">Color</span>
      <fieldset
        aria-label={`${label} color`}
        disabled={disabled}
        className="m-0 flex items-center gap-1.5 border-0 p-0 disabled:opacity-40"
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
    </div>
  )
}
