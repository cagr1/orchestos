export interface AddToChatTarget {
  id: string
  name: string
  agent: string
}

export function addToChatTarget(
  targets: readonly AddToChatTarget[],
  activeTargetId: string | null,
  chosen?: string,
): string | null {
  return (
    targets.find((target) => target.id === (chosen ?? activeTargetId))?.id ?? targets[0]?.id ?? null
  )
}
