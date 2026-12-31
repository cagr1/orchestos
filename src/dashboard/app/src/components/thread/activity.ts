import type { TimelineStep } from '../../api/chat'
import { msg, t, tn } from '../../i18n'
import { latestAgentActivity } from './agentActivity'

export type ToolCategory = 'commands' | 'edits' | 'reads' | 'searches' | 'web' | 'other'
export interface ToolSummary {
  commands: number
  edits: number
  reads: number
  searches: number
  web: number
  other: number
  added: number
  removed: number
  failed: number
  running: number
}
export type ActivitySegment =
  | { kind: 'reasoning'; seq: number; text: string; durationMs: number }
  | { kind: 'tools'; seq: number; items: TimelineStep[]; summary: ToolSummary }
  | { kind: 'text'; seq: number; text: string }

export function toolCategory(tool: string | null): ToolCategory {
  const name = (tool ?? '').toLowerCase()
  if (/(^|__)preview_/.test(name)) return 'web'
  if (/^(bash|shell)$|^(exec|command)|(^|__)run(_|$)/.test(name)) return 'commands'
  if (['edit', 'write', 'apply_patch', 'multiedit', 'file_change'].includes(name)) return 'edits'
  if (/(^|__)read(_file)?$/.test(name)) return 'reads'
  if (name.includes('search') || name === 'grep' || name === 'glob') return 'searches'
  if (name.startsWith('web') || /(^|__)fetch(_url)?$/.test(name)) return 'web'
  return 'other'
}

export function previewShotName(output: string | null): string | null {
  const name = output?.match(/preview-shot:([\w.-]+\.(?:jpg|png))(?=$|[\s"}\],])/u)?.[1]
  return name && !name.includes('..') ? name : null
}

export function toolLabel(step: TimelineStep): string {
  const preview = step.tool?.match(
    /(?:^|__)preview_(screenshot|console|click|navigate|scroll|evaluate|hover|type)$/,
  )?.[1]
  if (preview) return t('Preview {action}', { action: preview })
  if (toolCategory(step.tool) === 'commands' && step.detail) {
    const shell = step.detail.match(/^\/bin\/(?:z|ba)?sh -lc (['"])([\s\S]*)\1$/)
    if (shell) return shell[2] ?? step.detail
    // Sin `boundary`: arrastraría zod y yaml al bundle del navegador (+430 KB).
    try {
      const { argv, command } = JSON.parse(step.detail) as { argv?: unknown; command?: unknown }
      if (typeof command === 'string') return command
      if (Array.isArray(argv) && argv.every((part) => typeof part === 'string'))
        return argv.join(' ')
    } catch {
      // `detail` no es JSON: se muestra tal cual.
    }
    return step.detail
  }
  return step.target || step.detail || step.tool || 'tool'
}

const PAUSED = msg('Paused') as 'Paused'
const FAILED = msg('Failed') as 'Failed'
const THINKING = msg('Thinking') as 'Thinking'
const activityVerbs = {
  commands: msg('Running') as 'Running',
  edits: msg('Editing') as 'Editing',
  reads: msg('Reading') as 'Reading',
  searches: msg('Searching') as 'Searching',
  web: msg('Fetching') as 'Fetching',
  other: msg('Working') as 'Working',
} as const

interface CurrentActivity {
  verb:
    | (typeof activityVerbs)[ToolCategory]
    | 'Browsing'
    | 'Thinking'
    | 'Writing'
    | 'Paused'
    | 'Failed'
    | 'Worked for'
  target?: string
  /** Aviso de silencio del CLI (NORTE.2.6): sustituye al verbo mientras no haya respuesta ni error. */
  waiting?: string
  extra: number
  state: 'active' | 'blocked' | 'finished'
}

function fileTarget(target: string, projectPath?: string): string {
  const path = target.replaceAll('\\', '/').replace(/^\.\//, '')
  const root = projectPath?.replaceAll('\\', '/').replace(/\/+$/, '')
  if (root !== undefined && path.startsWith(`${root}/`)) return path.slice(root.length + 1)
  if (/^(\/|[a-z]:\/|\.\.\/)/i.test(path)) return path.split('/').at(-1) ?? path
  return path
}

export function toolFailed(step: TimelineStep): boolean {
  return step.ok === false || (step.exitCode !== null && step.exitCode !== 0)
}

function pendingTool(step: TimelineStep): boolean {
  return (
    step.type === 'tool_use' &&
    step.ok === null &&
    step.exitCode === null &&
    // Codex only emits file_change on completion, without an outcome.
    step.tool !== 'file_change'
  )
}

export function classifyTurnActivity(
  steps: readonly TimelineStep[],
  {
    pending,
    hasLiveText,
    projectPath,
  }: {
    pending: boolean
    hasLiveText?: boolean
    projectPath?: string
  },
): CurrentActivity {
  if (!pending) return { verb: msg('Worked for') as 'Worked for', extra: 0, state: 'finished' }

  const ordered = [...steps].sort((a, b) => a.seq - b.seq)
  const action = ordered.findLast(
    (step) =>
      step.type === 'reasoning' ||
      step.type === 'tool_use' ||
      (step.type === 'text' && step.detail?.trim()) ||
      (step.notice && !['no-response', 'shared-project'].includes(step.notice.kind)),
  )
  if (action?.notice) {
    const verb = action.notice.kind === 'retrying' ? PAUSED : FAILED
    return { verb, extra: 0, state: 'blocked' }
  }
  if (action?.type === 'tool_use' && toolFailed(action))
    return { verb: FAILED, extra: 0, state: 'blocked' }

  const silence = ordered.find((step) => step.notice?.kind === 'no-response')
  if (
    silence?.notice &&
    !hasLiveText &&
    !ordered.some(
      (step) => step.seq > silence.seq && step.type !== 'notice' && step.type !== 'agent_activity',
    )
  )
    return {
      verb: THINKING,
      waiting: `${silence.notice.message} — ${silence.notice.detail}`,
      extra: 0,
      state: 'active',
    }

  const heartbeat = latestAgentActivity(ordered)
  if (heartbeat?.openCommands === 0 && !hasLiveText && action?.type !== 'text')
    return { verb: PAUSED, extra: 0, state: 'blocked' }

  const tools = ordered.filter(pendingTool)
  const tool = tools.at(-1)
  if (tool) {
    const category = toolCategory(tool.tool)
    const verb = /(^|__)preview_/.test(tool.tool ?? '')
      ? (msg('Browsing') as 'Browsing')
      : activityVerbs[category]
    const command =
      category === 'commands' && tool.detail ? toolLabel(tool).trim().split('\n')[0] : undefined
    const target =
      (category === 'reads' || category === 'edits') && tool.target
        ? fileTarget(tool.target, projectPath)
        : command && command.length > 64
          ? `${command.slice(0, 63)}…`
          : command
    const knownCommands = tools.filter((step) => toolCategory(step.tool) === 'commands').length
    const extra = tools.length - 1 + Math.max(0, (heartbeat?.openCommands ?? 0) - knownCommands)
    return { verb, ...(target ? { target } : {}), extra, state: 'active' }
  }
  if (heartbeat && heartbeat.openCommands > 0)
    return { verb: activityVerbs.commands, extra: heartbeat.openCommands - 1, state: 'active' }
  const verb = hasLiveText || action?.type === 'text' ? (msg('Writing') as 'Writing') : THINKING
  return { verb, extra: 0, state: 'active' }
}

export function answerText(content: string, steps: TimelineStep[]): string {
  const ordered = [...steps].sort((a, b) => a.seq - b.seq)
  const lastTool = ordered.findLast((step) => step.type === 'tool_use')
  if (!lastTool) return content
  // El contenido concatena los textos en orden: solo se quita un intermedio si encabeza lo que queda.
  let answer = content.trimStart()
  for (const step of ordered) {
    if (step.type === 'text' && step.seq < lastTool.seq) {
      const text = step.detail?.trim()
      const next = answer.charAt(text?.length ?? 0)
      if (text && answer.startsWith(text) && (next === '' || /\s/.test(next)))
        answer = answer.slice(text.length).trimStart()
    }
  }
  return answer.trim()
}

// USO.45 — Copy entrega el turno entero en markdown (también lo plegado en la actividad);
// si lo persistido no contiene lo visible (respuesta en vivo más larga), copia lo visible.
export function answerCopyText(full: string, visible: string): string {
  if (!visible) return ''
  const whole = full.trim()
  return whole.includes(visible.trim()) ? whole : visible
}

export function buildTurnActivity(
  steps: TimelineStep[],
  opts: { pending: boolean },
): ActivitySegment[] {
  const ordered = [...steps].sort((a, b) => a.seq - b.seq)
  const lastTool = ordered.findLastIndex((step) => step.type === 'tool_use')
  const segments: ActivitySegment[] = []
  let previousType: TimelineStep['type'] | undefined
  for (const [index, step] of ordered.entries()) {
    const previous = segments.at(-1)
    if (step.type === 'reasoning') {
      const text = (step.detail ?? '').replace(/^\*\*(.*?)\*\*$/s, '$1')
      // Razonamiento sin texto (cifrado por el CLI): no hay nada que desplegar ni parte un grupo de herramientas.
      if (!text.trim()) continue
      if (previousType === 'reasoning' && previous?.kind === 'reasoning') {
        previous.text = [previous.text, text].filter(Boolean).join('\n\n')
        previous.durationMs += step.durationMs ?? 0
      } else {
        segments.push({ kind: 'reasoning', seq: step.seq, text, durationMs: step.durationMs ?? 0 })
      }
    } else if (step.type === 'tool_use') {
      const segment =
        previousType === 'tool_use' && previous?.kind === 'tools'
          ? previous
          : {
              kind: 'tools' as const,
              seq: step.seq,
              items: [],
              summary: {
                commands: 0,
                edits: 0,
                reads: 0,
                searches: 0,
                web: 0,
                other: 0,
                added: 0,
                removed: 0,
                failed: 0,
                running: 0,
              },
            }
      if (segment !== previous) segments.push(segment)
      segment.items.push(step)
      segment.summary[toolCategory(step.tool)]++
      segment.summary.added += step.added ?? 0
      segment.summary.removed += step.removed ?? 0
      if (toolFailed(step)) segment.summary.failed++
      if (opts.pending && pendingTool(step)) segment.summary.running++
    } else if (step.type === 'text' && index < lastTool) {
      segments.push({ kind: 'text', seq: step.seq, text: step.detail ?? '' })
    }
    // Avisos y fin de paso no parten un grupo de herramientas.
    if (step.type !== 'notice' && step.type !== 'step_finish' && step.type !== 'agent_activity')
      previousType = step.type
  }
  return segments
}

export function summarizeTools(summary: ToolSummary): string {
  const phrases: Record<ToolCategory, (count: number) => string> = {
    commands: (count) => tn(count, 'ran {count} command', 'ran {count} commands'),
    edits: (count) => tn(count, 'edited {count} file', 'edited {count} files'),
    reads: (count) => tn(count, 'read {count} file', 'read {count} files'),
    searches: (count) => tn(count, 'searched {count} time', 'searched {count} times'),
    web: (count) => tn(count, 'fetched {count} page', 'fetched {count} pages'),
    other: (count) => tn(count, 'used {count} tool', 'used {count} tools'),
  }
  const text = (['commands', 'edits', 'reads', 'searches', 'web', 'other'] as const)
    .flatMap((category) => (summary[category] ? [phrases[category](summary[category])] : []))
    .join(', ')
  return text.charAt(0).toUpperCase() + text.slice(1)
}

export function turnOffersOpenDev(steps: TimelineStep[] = []): boolean {
  return steps.some(
    (step) =>
      step.type === 'tool_use' &&
      (step.tool === 'open_in_dev' || step.tool === 'mcp__orchestos__open_in_dev'),
  )
}

const countNouns: Record<ToolCategory, (count: number) => string> = {
  commands: (count) => tn(count, '{count} command', '{count} commands'),
  edits: (count) => tn(count, '{count} file', '{count} files'),
  reads: (count) => tn(count, '{count} file', '{count} files'),
  searches: (count) => tn(count, '{count} time', '{count} times'),
  web: (count) => tn(count, '{count} page', '{count} pages'),
  other: (count) => tn(count, '{count} tool', '{count} tools'),
}

/** «3 files» cuando el grupo en curso lleva más de una herramienta del mismo tipo. */
export function currentGroupCount(
  segments: readonly ActivitySegment[],
  verb: string,
): string | undefined {
  const group = segments.at(-1)
  const last = group?.kind === 'tools' ? group.items.at(-1) : undefined
  if (group?.kind !== 'tools' || !last) return undefined
  const category = toolCategory(last.tool)
  // El verbo sale de la herramienta pendiente, que puede no ser la última del grupo.
  if (activityVerbs[category] !== verb && !(verb === 'Browsing' && category === 'web'))
    return undefined
  const count = group.summary[category]
  return count > 1 ? countNouns[category](count) : undefined
}

export function lastSentence(text: string): string {
  return (
    text
      .split(/(?<=[.!?])\s+|\n+/)
      .map((part) => part.trim())
      .filter(Boolean)
      .at(-1) ?? ''
  )
}
