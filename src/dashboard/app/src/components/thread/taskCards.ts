import type { PendingApproval } from '../../api/runs'
import { t } from '../../i18n'
import { failureSentence } from '../../lib/failureKind'
import type { ChatMessage, ChatThread, ProjectItem, TaskItem } from '../../types/orchestos'

export type TaskCardState =
  | 'paused'
  | 'held'
  | 'queued'
  | 'running'
  | 'failed'
  | 'pending'
  | 'done'
  | 'unknown'

export interface TaskCardReport {
  diagnosis?: NonNullable<ChatMessage['taskReport']>['diagnosis']
  interrupted?: boolean
  messageId: string
  state: TaskCardState
  attempt?: number
  maxAttempts?: number
  model?: string
  summary?: string
  content: string
  dirtyFiles: string[]
  notes?: string[]
  designOnly?: boolean
  excludedFiles?: number
  review?: NonNullable<ChatMessage['taskReport']>['review']
  unreviewed?: boolean
  executor?: NonNullable<ChatMessage['taskReport']>['executor']
  runId?: string | null
  approvalMode?: 'supervised' | 'auto-edit' | 'full'
  requestedApprovalMode?: 'supervised' | 'auto-edit' | 'full'
  approvalCli?: string
}

export interface TaskCardData {
  retryReason?: string | null
  spend?: TaskItem['spend']
  resume?: TaskItem['resume']
  failureKind?: TaskItem['failureKind']
  /** Inicio del intento en curso, tal como lo guarda el servidor. */
  startedAt?: string | null
  waitingFor?: { name: string; blocked: boolean }
  taskId: string
  anchorId: string
  /** Nombre dado a `create_task`; las tareas antiguas no lo tienen. */
  title?: string
  /** Descripción completa de la tarea ('' si no se conoce). */
  description: string
  reports: TaskCardReport[]
  state: TaskCardState
  /** Clave de acción del último reporte, ancla o tarea encadenada. */
  actionKey: string
  /** Texto del ancla sin el aviso "Created task `id`…" (el id vive en la tarjeta). */
  anchorText: string
  /** El texto del ancla se dibuja aparte solo si aporta algo distinto de la tarjeta. */
  showAnchorText: boolean
}

export interface TaskCards {
  byTask: Map<string, TaskCardData>
  /** Mensajes que alimentan una tarjeta y no se dibujan como burbuja. */
  hidden: Set<string>
}

function reportState(report: NonNullable<ChatMessage['taskReport']>, content: string) {
  if (report.outcome === 'paused') return 'paused' as const
  if (report.outcome === 'done') return 'done' as const
  if (report.outcome === 'pending') {
    if (report.attempt !== undefined || /failed · attempt/.test(content)) return 'failed' as const
    return 'pending' as const
  }
  return 'failed' as const
}

function stripCreatedNotice(content: string, taskId: string): string {
  return content
    .replace(/\s*(?:⏸ Created task|▶ (?:Started task|Run requested for task))[^\n]*$/, '')
    .replaceAll(`\`${taskId}\``, '')
    .trim()
}

/** Agrupa los reportes por tarea y ancla las tareas encadenadas al mensaje del turno. */
export function buildTaskCards(
  messages: ChatMessage[],
  busyMessageIds: Record<string, boolean> = {},
  tasks: readonly (Pick<TaskItem, 'id' | 'title' | 'depends_on' | 'description' | 'status'> &
    Partial<
      Pick<TaskItem, 'resume' | 'spend' | 'retryReason' | 'failureKind' | 'launch' | 'lastRunAt'>
    >)[] = [],
): TaskCards {
  const byTask = new Map<string, TaskCardData>()
  const hidden = new Set<string>()
  const anchors = new Map<string, ChatMessage>()
  const reports = new Map<string, TaskCardReport[]>()

  for (const message of messages) {
    if (!message.taskId) continue
    if (!anchors.has(message.taskId)) anchors.set(message.taskId, message)
    if (!message.taskReport) continue
    const list = reports.get(message.taskId) ?? []
    list.push({
      messageId: message.id,
      state: reportState(message.taskReport, message.content),
      attempt: message.taskReport.attempt,
      maxAttempts: message.taskReport.maxAttempts,
      model: modelName(message.taskReport.provider, message.taskReport.model),
      summary: message.taskReport.summary,
      diagnosis: message.taskReport.diagnosis,
      interrupted: message.taskReport.interrupted,
      approvalMode: message.taskReport.approvalMode,
      requestedApprovalMode: message.taskReport.requestedApprovalMode,
      approvalCli: message.taskReport.approvalCli,
      content: message.content,
      dirtyFiles: message.taskReport.dirtyFiles ?? [],
      review: message.taskReport.review,
      unreviewed: message.taskReport.unreviewed,
      executor: message.taskReport.executor,
      notes: message.taskReport.notes,
      designOnly: message.taskReport.designOnly,
      excludedFiles: message.taskReport.excludedFiles,
      runId: message.taskReport.runId,
    })
    reports.set(message.taskId, list)
  }

  const taskById = new Map(tasks.map((task) => [task.id, task]))
  const chained = new Map<string, (typeof tasks)[number][]>()
  const attached = new Set<string>()
  for (const [taskId, anchor] of anchors) {
    if (attached.has(taskId) || anchor.taskDeleted) continue
    const children: (typeof tasks)[number][] = []
    let previous = taskId
    for (let index = 2; ; index++) {
      const child = taskById.get(`${taskId}-${index}`)
      if (!child?.depends_on.includes(previous)) break
      previous = child.id
      const ownAnchor = anchors.get(child.id)
      if (ownAnchor && !ownAnchor.taskReport) continue
      children.push(child)
      attached.add(child.id)
    }
    if (children.length) chained.set(taskId, children)
  }

  const entries = [...anchors].flatMap(([taskId, anchor]) =>
    attached.has(taskId)
      ? []
      : [
          { taskId, anchor, child: undefined },
          ...(chained.get(taskId) ?? []).map((child) => ({
            taskId: child.id,
            anchor,
            child,
          })),
        ],
  )
  for (const { taskId, anchor, child } of entries) {
    const list = reports.get(taskId) ?? []
    // Tarea rechazada sin reportes: no hay tarjeta, el texto del orquestador es un mensaje normal.
    if (anchor.taskDeleted && list.length === 0) continue
    const last = list.at(-1)
    for (const report of list) {
      if (report.messageId !== anchor.id) hidden.add(report.messageId)
    }
    const anchorText = child || anchor.taskReport ? '' : stripCreatedNotice(anchor.content, taskId)
    // Solo la descripción real de la tarea (proposedTask o taskDescription que pone App); `heldTask` y el
    // texto del ancla son el mensaje del orquestador, no la descripción: no se usan de respaldo.
    const description =
      child?.description ??
      stripCreatedNotice(anchor.proposedTask?.description ?? anchor.taskDescription ?? '', taskId)
    const actionKey = last?.messageId ?? (child ? `task:${taskId}` : anchor.id)
    const task = taskById.get(taskId)
    const held = !child && anchor.taskHeld && anchor.proposedTask
    let state: TaskCardState
    if (busyMessageIds[actionKey]) state = 'running'
    else if (task?.status === 'running' || task?.status === 'done' || task?.status === 'paused')
      state = task.status
    else if (last) state = last.state
    else if (held && (!task || task.status === 'pending')) state = 'held'
    else state = task ? STATUS_STATE[task.status] : 'unknown'
    byTask.set(taskId, {
      taskId,
      anchorId: anchor.id,
      title: task?.title,
      resume: task?.resume,
      retryReason: task?.retryReason,
      spend: task?.spend,
      failureKind: task?.failureKind,
      startedAt: (task?.launch?.settled === null ? task.launch.startedAt : null) ?? task?.lastRunAt,
      description,
      reports: list,
      state,
      actionKey,
      anchorText,
      showAnchorText: anchorText !== '' && anchorText !== description.trim(),
    })
  }
  for (const card of byTask.values()) {
    if (card.state !== 'queued') continue
    for (const id of taskById.get(card.taskId)?.depends_on ?? []) {
      const dependency = taskById.get(id)
      if (!dependency || dependency.status === 'done') continue
      const name = taskName(dependency.title || dependency.description)
      card.waitingFor = {
        // Dos tareas con el mismo nombre: repetirlo se leería como que se espera a sí misma.
        name: name === taskHeading(card).name ? t('the previous task') : name,
        blocked:
          dependency.status === 'failed' ||
          dependency.status === 'failed_permanent' ||
          dependency.status === 'paused' ||
          byTask.get(id)?.state === 'held',
      }
      // Una dependencia que ya no avanza explica más que la primera de la lista.
      if (card.waitingFor.blocked) break
    }
  }
  return { byTask, hidden }
}

const STATUS_STATE: Record<TaskItem['status'], TaskCardState> = {
  pending: 'queued',
  running: 'running',
  done: 'done',
  failed: 'failed',
  failed_permanent: 'failed',
  paused: 'paused',
  blocked: 'pending',
}

function modelName(provider?: string, model?: string): string | undefined {
  if (!provider || !model || provider === 'unknown' || model === 'unknown') return undefined
  return `${provider}/${model}`
}

/** Reportes viejos sin `summary`: la cita del reporte, sin el titular que repite el id. */
export function reportText(report: TaskCardReport, taskId: string): string {
  const quote = report.content
    .split('\n')
    .filter((line) => line.startsWith('>'))
    .map((line) => line.replace(/^>\s?/, ''))
    .join('\n')
  return (
    quote || report.content.replace(new RegExp(`^[✓✗]\\s*Task\\s*\`?${taskId}\`?\\s*`), '').trim()
  )
}

/** Frase llana y causa cruda de una tarea que no terminó. */
export function taskFailure(card: TaskCardData): { sentence: string; cause: string } {
  const last = card.reports.at(-1)
  const cause = (
    last?.diagnosis?.cause ||
    card.retryReason ||
    last?.summary ||
    (last ? reportText(last, card.taskId) : '')
  )
    .replaceAll('unknown/unknown', '')
    .trim()
  return { sentence: failureSentence(last?.diagnosis?.kind ?? card.failureKind, cause), cause }
}

/** Lo que copia el botón Copy del mensaje que lleva la tarjeta. */
export function taskCopyText(card: TaskCardData): string {
  if (card.state === 'failed' && !card.reports.at(-1)?.interrupted) {
    const { sentence, cause } = taskFailure(card)
    return [sentence, cause].filter(Boolean).join('\n')
  }
  return card.description.trim() || taskHeading(card).name
}

/** Nombre y texto de la tarjeta: el título dado se muestra tal cual y no se repite debajo. */
export function taskHeading(card: { title?: string; description: string }) {
  if (!card.title) return { name: taskName(card.description), detail: taskDetail(card.description) }
  const [first = '', ...rest] = card.description.trim().split('\n')
  const repeated = taskName(first, Infinity) === taskName(card.title, Infinity)
  return { name: card.title, detail: (repeated ? rest.join('\n') : card.description).trim() }
}

/** Primera línea sin markdown, cortada a `max` caracteres con `…`. */
export function taskName(description: string, max = 60): string {
  const line =
    description
      .split('\n')
      .map((item) => item.trim())
      .find(Boolean) ?? ''
  const plain = line
    .replace(/^(?:#{1,6}\s+|[-*+]\s+|>\s+|\d+[.)]\s+)/, '')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[`*_~]/g, '')
    .trim()
  if (!plain) return t('Task')
  return plain.length > max ? `${plain.slice(0, max - 1).trimEnd()}…` : plain
}

/** Texto secundario: omite la primera línea si coincide con el nombre sin truncar. */
export function taskDetail(description: string, max = 60): string {
  const firstLine =
    description
      .split('\n')
      .map((item) => item.trim())
      .find(Boolean) ?? ''
  const plain = firstLine
    .replace(/^(?:#{1,6}\s+|[-*+]\s+|>\s+|\d+[.)]\s+)/, '')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[`*_~]/g, '')
    .trim()
  if (!plain) return description.trim()
  if (plain.length > max) return description.trim()
  return description.slice(description.indexOf(firstLine) + firstLine.length).trim()
}

/** Remove an OrchestOS worktree root from a path when the path is inside one. */
export function taskWorktreeRelativePath(path: string): string {
  return path.replace(/^.*\/\.orchestos\/worktrees\/[^/]+\//, '')
}

/** Preserve the server's request order and full command/diff text. */
export function approvalBlocks(pending: PendingApproval[]) {
  return pending.map((request) => ({
    ...request,
    label: request.kind === 'command' ? t('Command') : t('Edit'),
    files: request.kind === 'edit' ? (request.detail.files ?? []) : [],
  }))
}

/** Only the selected project's session ids participate; never mutate the stored agent status. */
export function projectsWithApprovals(
  projects: ProjectItem[],
  projectId: string | undefined,
  tasks: TaskItem[],
): ProjectItem[] {
  const waiting = new Set(
    tasks
      .filter((task) => task.status === 'running' && (task.pendingApprovals ?? 0) > 0)
      .map((task) => task.sessionId)
      .filter(Boolean),
  )
  return projects.map((project) =>
    project.id !== projectId
      ? project
      : {
          ...project,
          agents: project.agents.map((agent) =>
            waiting.has(agent.id) ? { ...agent, status: 'waiting_approval' as const } : agent,
          ),
        },
  )
}

/** Session ids come from task_run_watch, scoped to each polled project. */
export function threadsWithApprovals(
  threads: ChatThread[],
  sources: { projectId: string | null | undefined; tasks: TaskItem[] }[],
): ChatThread[] {
  return threads.map((thread) => {
    const waiting = sources.some(
      (source) =>
        source.projectId === thread.projectId &&
        source.tasks.some(
          (task) =>
            task.sessionId === thread.id &&
            task.status === 'running' &&
            (task.pendingApprovals ?? 0) > 0,
        ),
    )
    return waiting ? { ...thread, status: 'waiting_approval' } : thread
  })
}

export function approvalModeNotice(
  report?: Pick<TaskCardReport, 'approvalMode' | 'requestedApprovalMode' | 'approvalCli'>,
): string | null {
  return report?.approvalMode === 'full' &&
    report.requestedApprovalMode &&
    report.requestedApprovalMode !== report.approvalMode &&
    report.approvalCli
    ? t("Full access: {cli} can't ask per action yet", { cli: report.approvalCli })
    : null
}

/** Report cards follow their message anchors, including cut reports between tasks. */
export function orderedReportCards(
  messages: { id: string | number; cutReport?: ChatMessage['cutReport'] }[],
  tasks: TaskCards,
): (
  | { kind: 'cut'; id: string; report: NonNullable<ChatMessage['cutReport']> }
  | { kind: 'task'; card: TaskCardData }
)[] {
  const anchors = new Map<string, TaskCardData[]>()
  for (const card of tasks.byTask.values()) {
    const cards = anchors.get(card.anchorId) ?? []
    cards.push(card)
    anchors.set(card.anchorId, cards)
  }
  return messages.flatMap((message): ReturnType<typeof orderedReportCards> => {
    if (message.cutReport)
      return [{ kind: 'cut', id: String(message.id), report: message.cutReport }]
    return (anchors.get(String(message.id)) ?? []).map((card) => ({ kind: 'task', card }))
  })
}

/** Interleave exchanges and report cards at their message positions, before later user turns. */
export function interleaveReportCards<T>(
  exchanges: { value: T; messageId?: string | number; at?: string }[],
  messages: { id: string | number; createdAt?: string; cutReport?: ChatMessage['cutReport'] }[],
  tasks: TaskCards,
): ({ kind: 'exchange'; value: T } | ReturnType<typeof orderedReportCards>[number])[] {
  const position = (id?: string | number, at?: string) => {
    const index = messages.findIndex((message) => String(message.id) === String(id))
    if (index >= 0) return index
    const next = at
      ? messages.findIndex((message) => Date.parse(message.createdAt ?? '') > Date.parse(at))
      : -1
    return next >= 0 ? next - 0.5 : messages.length
  }
  const entries = exchanges.map(({ value, messageId, at }) => ({
    position: position(messageId, at),
    entry: { kind: 'exchange' as const, value },
  }))
  const cards = orderedReportCards(messages, tasks).map((entry) => ({
    position: position(entry.kind === 'cut' ? entry.id : entry.card.anchorId),
    entry,
  }))
  return [...entries, ...cards].sort((a, b) => a.position - b.position).map(({ entry }) => entry)
}
