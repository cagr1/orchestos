/** Espejo de `ROLE_COLOR_IDS` y `DEFAULT_ROLE_COLORS` (src/config/schema.ts): el front no importa código del run. */
export const ROLE_COLOR_IDS = ['sky', 'violet', 'amber', 'emerald', 'rose', 'slate'] as const
export type RoleColorId = (typeof ROLE_COLOR_IDS)[number]

export const DEFAULT_ROLE_COLORS: Record<string, RoleColorId> = {
  orchestrator: 'violet',
  executor: 'sky',
  executor_judgment: 'emerald',
  reviewer: 'amber',
  auxiliary: 'slate',
}

export function isRoleColorId(value: unknown): value is RoleColorId {
  return typeof value === 'string' && (ROLE_COLOR_IDS as readonly string[]).includes(value)
}

/** Color efectivo de un rol: el elegido si pertenece a la paleta, si no el de defecto. */
export function roleColor(
  role: string,
  assignments?: Record<string, { color?: string } | null | undefined> | null,
): RoleColorId {
  const chosen = assignments?.[role]?.color
  return isRoleColorId(chosen) ? chosen : (DEFAULT_ROLE_COLORS[role] ?? 'slate')
}

export function roleColorVar(color: RoleColorId): string {
  return `var(--role-${color})`
}
