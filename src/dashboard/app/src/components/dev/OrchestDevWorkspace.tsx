import { BookmarkPlus, Check, ChevronDown, ChevronRight, Copy, Terminal, X } from 'lucide-react'
import type React from 'react'
import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { InboundSessionMessage } from '@/api/chat'
import { ChatMessage } from '@/components/ui/chat-message'
import { FileThumbnail } from '@/components/ui/file-thumbnail'
import { IconSwap } from '@/components/ui/icon-swap'
import { Tooltip } from '@/components/ui/tooltip'
import type { ChatMessageRow, TimelineStep, TimelineTurn } from '../../api/chat'
import {
  getSessionContext,
  getTimeline,
  rewindSession,
  type TimelineResponse,
} from '../../api/chat'
import type { PendingApproval } from '../../api/runs'
import { type ConfigResponse, getConfig } from '../../api/settings'
import { useConfigRevision } from '../../hooks/useConfigRevision'
import { useStickToBottom } from '../../hooks/useStickToBottom'
import { useStopChatTurn } from '../../hooks/useStopChatTurn'
import { t } from '../../i18n'
import { serverText } from '../../i18n/server-messages'
import type { ComposerMessageContext } from '../../lib/chat-queue'
import { writeComposerDraft } from '../../lib/composer-drafts'
import type {
  AgentItem,
  SessionStatus as ApiSessionStatus,
  ApprovalMode,
  ChatAttachment,
  ProjectItem,
  TaskItem,
  ChatMessage as ThreadMessage,
} from '../../types/orchestos'
import { InlineMessageEditor, sendThroughComposer } from '../chat/InlineMessageEditor'
import { RememberDialog } from '../chat/RememberDialog'
import { AgentComposer, type CliId } from '../common/AgentComposer'
import { MessageTime } from '../common/MessageTime'
import { ApprovalRequests } from '../thread/ApprovalRequests'
import { answerCopyText, answerText } from '../thread/activity'
import { CutReportCard, cutContinuation } from '../thread/CutReportCard'
import { FileLinksScope } from '../thread/FileLinksScope'
import { LiveAgentsStrip } from '../thread/LiveAgentsStrip'
import { ProjectGitNotice } from '../thread/ProjectGitNotice'
import { RoleChoiceCard } from '../thread/RoleChoiceCard'
import { InboundSessionMessageBlock, SessionMessageCard } from '../thread/SessionMessageCard'
import { StoppedResponse } from '../thread/StoppedResponse'
import { TaskCard } from '../thread/TaskCard'
import { ThreadMarkdown } from '../thread/ThreadMarkdown'
import { ThreadThinking } from '../thread/ThreadThinking'
import { TurnActivity } from '../thread/TurnActivity'
import { TurnChanges } from '../thread/TurnChanges'
import { buildTaskCards, interleaveReportCards } from '../thread/taskCards'
import { formatElapsed, parseDbTime, workedMs } from '../thread/thinking'
import { useRewindFiles } from '../thread/useRewindFiles'
import { assistantCopyTarget } from './copy-target'
import {
  type FeedbackTarget,
  feedbackAfterTask,
  feedbackAfterTurn,
  feedbackSelectors,
  type PreviewAfterShot,
  visibleFeedback,
} from './design-feedback'
import type { BrowserComposerPlacement } from './dev-browser'
import { resolveNewSessionAgent } from './new-session-agent'

interface OrchestDevWorkspaceProps {
  codes?: boolean | null
  mode?: 'chat' | 'dev'
  activeProject: ProjectItem
  messages?: ThreadMessage[]
  tasks?: TaskItem[]
  approvals?: Record<string, PendingApproval[]>
  onApproveHeldTask?: (taskId: string) => void | Promise<void>
  onRejectHeldTask?: (taskId: string) => void | Promise<void>
  onApplyTask?: (taskId: string) => void | Promise<void>
  onRetryTask?: (taskId: string) => void | Promise<void>
  onCommitRunTask?: (taskId: string, files: string[]) => void | Promise<void>
  onViewEvidence?: (runId: string) => void | Promise<void>
  activeAgent?: AgentItem | null
  obscured?: boolean
  browserComposer?: 'hidden' | BrowserComposerPlacement
  onCollapseComposer?: () => void
  messageContext?: ComposerMessageContext
  browserSelection?: React.ReactNode
  newSessionAgent?: string
  onCloseAgent?: (agentId: string) => void
  onRunCommand?: (cmd: string) => void
  onSelectAgent?: (agentId: string) => void
  onSendMessage?: (
    content: string,
    attachments?: ChatAttachment[],
    agent?: string,
    model?: string,
    effort?: string,
    approvalMode?: ApprovalMode,
    // biome-ignore lint/suspicious/noConfusingVoidType: preserve void callbacks alongside async acceptance.
  ) => void | Promise<boolean>
  onTimelinePending?: (sessionId: string, pending: boolean) => void
  sessionStatus?: ApiSessionStatus
  onContinueSession?: (message: string) => void
  onSlashCommand?: (command: string, argument?: string) => void
}

const readingPositions = new Map<string, number>()
const browserComposerPosition = {
  hidden: '',
  top: 'top-24',
  reserved: 'top-4',
  bottom: 'bottom-12',
}

export type SessionStatus = 'working' | 'waiting for approval' | 'done' | 'failed'

interface DevExchangeData {
  id: string
  userMessage?: ChatMessageRow
  assistantMessage?: ChatMessageRow
  turn?: TimelineTurn
  steps: TimelineStep[]
  commands: TimelineResponse['commands']
  inbound?: InboundSessionMessage
  optimistic?: boolean
}

function requestPreviewAfter(
  requests: Map<string, string>,
  projectId: string | null | undefined,
  content: string,
  selectors: FeedbackTarget[],
) {
  const requestId = crypto.randomUUID()
  requests.set(requestId, content)
  window.dispatchEvent(
    new CustomEvent('orchestos-preview-after', { detail: { projectId, requestId, selectors } }),
  )
}

// The whole element, not a square crop: a heading is wide and its center is often background.
function ElementShot({ file }: { file: File }) {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    const next = URL.createObjectURL(file)
    setUrl(next)
    return () => URL.revokeObjectURL(next)
  }, [file])
  return url ? (
    <img src={url} alt="" className="max-w-full w-[240px] rounded-control border border-app" />
  ) : null
}

function buildExchanges(timeline: TimelineResponse | null): DevExchangeData[] {
  if (!timeline) return []
  const exchanges: DevExchangeData[] = timeline.turns
    .map((turn) => ({
      id: turn.id,
      turn,
      steps: turn.steps,
      commands: [] as TimelineResponse['commands'],
      userMessage: timeline.messages.find(
        (message) =>
          message.role === 'user' && message.origin !== 'task-event' && message.turnId === turn.id,
      ),
      assistantMessage: timeline.messages.find(
        (message) => message.role === 'assistant' && message.turnId === turn.id,
      ),
    }))
    .sort((a, b) => Date.parse(a.turn?.createdAt ?? '') - Date.parse(b.turn?.createdAt ?? ''))
  const turnExchanges = new Map(exchanges.map((exchange) => [exchange.id, exchange]))
  const legacyMessages = timeline.messages.filter((message) => {
    if (message.turnId || message.cutReport || message.origin === 'task-event') return false
    if (message.role !== 'user') return true
    const next = timeline.messages.find((candidate) => candidate.id === message.id + 1)
    const exchange =
      next?.role === 'assistant' && next.turnId ? turnExchanges.get(next.turnId) : null
    if (!exchange) return true
    exchange.userMessage = message
    return false
  })
  for (const message of legacyMessages) {
    if (message.role === 'user') {
      exchanges.push({ id: `legacy-${message.id}`, userMessage: message, steps: [], commands: [] })
      continue
    }
    const preceding = [...exchanges]
      .reverse()
      .find((exchange) => exchange.userMessage && !exchange.assistantMessage && !exchange.turn)
    if (preceding) preceding.assistantMessage = message
    else
      exchanges.push({
        id: `legacy-${message.id}`,
        assistantMessage: message,
        steps: [],
        commands: [],
      })
  }
  for (const event of timeline.events ?? []) {
    if (event.kind === 'session-message')
      exchanges.push({ id: `session-message-${event.id}`, inbound: event, steps: [], commands: [] })
  }
  exchanges.sort((a, b) => {
    const aAt =
      a.inbound?.at ??
      a.turn?.createdAt ??
      a.userMessage?.createdAt ??
      a.assistantMessage?.createdAt ??
      ''
    const bAt =
      b.inbound?.at ??
      b.turn?.createdAt ??
      b.userMessage?.createdAt ??
      b.assistantMessage?.createdAt ??
      ''
    return Date.parse(aAt) - Date.parse(bAt)
  })
  const commandExchanges = exchanges.filter((exchange) => !exchange.inbound)
  for (const command of timeline.commands) {
    const at = Date.parse(command.createdAt)
    const first = commandExchanges[0]
    const firstStart = Date.parse(first?.turn?.createdAt ?? first?.userMessage?.createdAt ?? '')
    const containing =
      at < firstStart
        ? first
        : commandExchanges.find((exchange) => {
            const start = Date.parse(
              exchange.turn?.createdAt ?? exchange.userMessage?.createdAt ?? '',
            )
            const next = commandExchanges[commandExchanges.indexOf(exchange) + 1]
            const end = next
              ? Date.parse(next.turn?.createdAt ?? next.userMessage?.createdAt ?? '')
              : Number.POSITIVE_INFINITY
            return Number.isFinite(at) && at >= start && at < end
          })
    ;(containing ?? commandExchanges.at(-1))?.commands.push(command)
  }
  return exchanges
}

// La pestaña nueva no tiene sesión hasta enviar: pasar de ninguna a la recién creada es el mismo
// envío, y descartar ahí el optimista deja la burbuja vacía hasta que termina el primer turno.
export function dropsPendingOnAgentChange(previous?: string, next?: string): boolean {
  return previous !== undefined && previous !== next
}

export const OrchestDevWorkspace: React.FC<OrchestDevWorkspaceProps> = ({
  codes,
  mode = 'dev',
  activeProject,
  messages = [],
  tasks = [],
  approvals = {},
  onApproveHeldTask,
  onRejectHeldTask,
  onRetryTask,
  onApplyTask,
  onCommitRunTask,
  onViewEvidence,
  activeAgent,
  obscured = false,
  browserComposer,
  onCollapseComposer,
  messageContext,
  browserSelection,
  newSessionAgent,
  onRunCommand,
  onSelectAgent,
  onSendMessage,
  onTimelinePending,
  onSlashCommand,
  onContinueSession,
  sessionStatus: apiSessionStatus,
}) => {
  const configRevision = useConfigRevision()
  const [permissions, setPermissions] = useState<ConfigResponse['permissions']>(undefined)
  const [orchestrator, setOrchestrator] = useState<
    | NonNullable<ConfigResponse['roleAssignments']>[string]
    | undefined
    | { agent: string; model?: string; effort?: string }
  >(undefined)
  // biome-ignore lint/correctness/useExhaustiveDependencies: configRevision re-reads the config after Settings saves it
  useEffect(() => {
    let disposed = false
    setOrchestrator(undefined)
    setPermissions(undefined)
    const controller = new AbortController()
    void getConfig(activeProject.id, controller.signal)
      .then((config) => {
        if (!disposed) {
          setPermissions(config.permissions)
          setOrchestrator(
            newSessionAgent
              ? resolveNewSessionAgent(newSessionAgent, config.roleAssignments)
              : (config.roleAssignments?.orchestrator ?? null),
          )
        }
      })
      .catch(() => {
        if (!disposed) setOrchestrator(null)
      })
    return () => {
      disposed = true
      controller.abort()
    }
  }, [activeProject.id, newSessionAgent, configRevision])
  // Session status state: amber pulsing dot when waiting for approval
  const [composerModel, setComposerModel] = useState('')
  const handleComposerSelection = useCallback(
    (_cli: CliId, model: string) => setComposerModel(model),
    [],
  )
  const [sessionStatus, setSessionStatus] = useState<SessionStatus>('done')
  const [isFailingBashExpanded, setIsFailingBashExpanded] = useState(false)
  const [isPassingBashExpanded, setIsPassingBashExpanded] = useState(false)

  // Copy buttons state
  const [copiedFail, setCopiedFail] = useState(false)
  const [copiedPass, setCopiedPass] = useState(false)
  const [copiedMessageId, setCopiedMessageId] = useState<string | null>(null)
  const [roleChoiceShown, setRoleChoiceShown] = useState(false)
  const [rememberMessage, setRememberMessage] = useState<{
    id: string
    content: string
    sessionId: string
  } | null>(null)

  const timelineContainerRef = useRef<HTMLDivElement>(null)
  const timelineContentRef = useRef<HTMLDivElement>(null)
  const { stickToBottom, restoreScrollTop } = useStickToBottom(
    timelineContainerRef,
    timelineContentRef,
  )
  const [taskActionErrors, setTaskActionErrors] = useState<Record<string, string>>({})
  const [busyTaskActions, setBusyTaskActions] = useState<Record<string, boolean>>({})
  const taskCards = buildTaskCards(messages, busyTaskActions, tasks)
  const roleChoiceAnchorId = taskCards.byTask.get(tasks[0]?.id ?? '')?.anchorId
  const runTaskAction = (key: string, action: () => void | Promise<void> | undefined) => {
    setBusyTaskActions((previous) => ({ ...previous, [key]: true }))
    setTaskActionErrors((previous) => ({ ...previous, [key]: '' }))
    void Promise.resolve()
      .then(action)
      .catch((error: unknown) =>
        setTaskActionErrors((previous) => ({
          ...previous,
          [key]: error instanceof Error ? error.message : String(error),
        })),
      )
      .finally(() => setBusyTaskActions((previous) => ({ ...previous, [key]: false })))
  }
  const [timeline, setTimeline] = useState<TimelineResponse | null>(null)
  const readingSession = activeAgent?.id
  const timelineVisible = !browserComposer && !obscured && !!readingSession && !!timeline
  useLayoutEffect(() => {
    if (!timelineVisible || !readingSession) return
    const saved = readingPositions.get(readingSession)
    if (saved === undefined) stickToBottom()
    else restoreScrollTop(saved)
  }, [timelineVisible, readingSession, stickToBottom, restoreScrollTop])
  const [sendError, setSendError] = useState<{ message: string; sentAt: number } | null>(null)
  const [pendingUserMessage, setPendingUserMessage] = useState<{
    content: string
    sentAt: number
  } | null>(null)

  const previousAgentId = useRef(activeAgent?.id)
  // Cambiar de agente descarta el mensaje optimista y reinicia el estado local.
  useEffect(() => {
    const previous = previousAgentId.current
    previousAgentId.current = activeAgent?.id
    if (!dropsPendingOnAgentChange(previous, activeAgent?.id)) return
    setPendingUserMessage(null)
    setSendError(null)
    setSessionStatus('done')
  }, [activeAgent?.id])

  const processSteps = useRef(new Set<string>())
  const previewTurns = useRef(new Set<string>())
  const previewPending = useRef<{ sessionId: string; turnId: string; pending: boolean } | null>(
    null,
  )
  const previewRequests = useRef(new Map<string, string>())
  const [afterShots, setAfterShots] = useState(
    new Map<string, { selector: string; file: File | null }[]>(),
  )
  useEffect(() => {
    const receive = (event: Event) => {
      const { requestId, shots } = (event as CustomEvent).detail as {
        requestId: string
        shots: PreviewAfterShot[]
      }
      const content = previewRequests.current.get(requestId)
      if (content === undefined) return
      previewRequests.current.delete(requestId)
      const files = shots.map(({ selector, dataUrl }) => ({
        selector,
        file: dataUrl
          ? new File(
              [
                Uint8Array.from(atob(dataUrl.slice(dataUrl.indexOf(',') + 1)), (c) =>
                  c.charCodeAt(0),
                ),
              ],
              `${selector}.png`,
              { type: 'image/png' },
            )
          : null,
      }))
      setAfterShots((previous) => new Map(previous).set(content, files))
    }
    window.addEventListener('orchestos-preview-after-result', receive)
    return () => window.removeEventListener('orchestos-preview-after-result', receive)
  }, [])
  useEffect(() => {
    if (!activeAgent?.id) {
      setTimeline(null)
      return
    }
    let disposed = false
    const controllers = new Set<AbortController>()
    const refreshTimeline = () => {
      if (document.hidden) return Promise.resolve()
      const controller = new AbortController()
      controllers.add(controller)
      return getTimeline(activeAgent.id, activeAgent.projectId ?? null, controller.signal)
        .then((next) => {
          if (!disposed) {
            const previous = previewPending.current
            const turnId =
              previous?.sessionId === activeAgent.id && previous.pending
                ? previous.turnId
                : (next.live?.turnId ?? next.turns.at(-1)?.id ?? '')
            const exchange = buildExchanges(next).find((exchange) => exchange.id === turnId)
            const content = exchange?.userMessage?.content ?? ''
            const selectors = feedbackAfterTurn(
              mode === 'dev' && previous?.sessionId === activeAgent.id && previous.pending,
              next.pending,
              turnId,
              content,
              exchange?.steps ?? [],
              previewTurns.current,
            )
            previewPending.current = {
              sessionId: activeAgent.id,
              turnId: next.live?.turnId ?? next.turns.at(-1)?.id ?? '',
              pending: next.pending,
            }
            if (selectors.length) {
              previewTurns.current.add(turnId)
              requestPreviewAfter(
                previewRequests.current,
                activeAgent.projectId,
                content,
                selectors,
              )
            }
            for (const turn of next.turns)
              for (const step of turn.steps) {
                const key = `${turn.id}:${step.seq}`
                if (
                  step.tool !== 'mcp__orchestos__run_in_terminal' ||
                  processSteps.current.has(key)
                )
                  continue
                processSteps.current.add(key)
                window.dispatchEvent(
                  new CustomEvent('orchestos-dev-process', {
                    detail: { projectId: activeAgent.projectId },
                  }),
                )
              }
            setTimeline(next)
            onTimelinePending?.(activeAgent.id, next.pending)
          }
        })
        .catch(() => {
          if (!disposed) setTimeline(null)
        })
        .finally(() => controllers.delete(controller))
    }
    void refreshTimeline()
    // USO.3: quieta basta cada 5 s; un turno en curso sigue a 300 ms.
    const pollInterval =
      sessionStatus === 'working' || timeline?.pending || timeline?.followupPending ? 300 : 5000
    const timer = window.setInterval(() => void refreshTimeline(), pollInterval)
    return () => {
      disposed = true
      window.clearInterval(timer)
      for (const controller of controllers) controller.abort()
    }
  }, [
    activeAgent?.id,
    activeAgent?.projectId,
    sessionStatus,
    timeline?.pending,
    timeline?.followupPending,
    onTimelinePending,
    mode,
  ])

  // biome-ignore lint/correctness/useExhaustiveDependencies: los mensajes nuevos invalidan el contexto compartido del composer.
  useEffect(() => {
    // The fetch fills the shared cache that the composer ring reads.
    if (!activeAgent?.id) return
    const controller = new AbortController()
    void getSessionContext(
      activeAgent.id,
      composerModel || activeAgent.model,
      activeAgent.projectId ?? null,
      controller.signal,
    ).catch(() => {})
    return () => {
      controller.abort()
    }
  }, [
    activeAgent?.id,
    activeAgent?.model,
    composerModel,
    activeAgent?.projectId,
    timeline?.messages.length,
  ])

  const exchanges = buildExchanges(timeline)
  const taskStatuses = useRef(new Map<string, string>())
  useEffect(() => {
    if (mode !== 'dev' || !activeAgent?.projectId) return
    for (const card of taskCards.byTask.values()) {
      const status = tasks.find((task) => task.id === card.taskId)?.status
      if (!status) continue
      const previous = taskStatuses.current.get(card.taskId)
      taskStatuses.current.set(card.taskId, status)
      const content =
        exchanges.find((exchange) => String(exchange.assistantMessage?.id) === card.anchorId)
          ?.userMessage?.content ?? ''
      const key = `task:${card.taskId}`
      const selectors = feedbackAfterTask(previous, status, key, content, previewTurns.current)
      if (!selectors.length) continue
      previewTurns.current.add(key)
      requestPreviewAfter(previewRequests.current, activeAgent.projectId, content, selectors)
    }
  })
  const lastCutReportId = timeline?.messages.findLast((row) => row.cutReport)?.id
  const isWorking = sessionStatus === 'working' || timeline?.pending === true
  const composerRegionRef = useRef<HTMLDivElement>(null)
  const [editing, setEditing] = useState<{
    sessionId: string
    messageId: number
    text: string
  } | null>(null)
  const [rewinding, setRewinding] = useState(false)
  // Same as Chat: edited in place, nothing discarded until sent, and sent through the composer.
  const rewindFiles = useRewindFiles()
  const editMessage = async () => {
    if (!activeAgent || editing?.sessionId !== activeAgent.id || isWorking || rewinding) return
    const text = editing.text.trim()
    if (!text) return
    const sessionId = activeAgent.id
    const projectId = activeAgent.projectId ?? null
    const edited = editing
    setRewinding(true)
    let rewound = false
    try {
      const messages = timeline?.messages ?? []
      const at = messages.findIndex(({ id }) => id === edited.messageId)
      const files = await rewindFiles.ask(
        sessionId,
        projectId,
        messages[at]?.turnId ?? undefined,
        messages.slice(at).some(({ changes }) => changes?.state === 'applied'),
      )
      if (!files) return
      setEditing(null)
      await rewindSession(
        sessionId,
        edited.messageId,
        projectId,
        files.restoreFiles
          ? { restoreFiles: true, fingerprint: files.fingerprint ?? '' }
          : undefined,
      )
      writeComposerDraft(sessionId, text)
      setTimeline(await getTimeline(sessionId, projectId))
      rewound = true
    } catch (error) {
      setEditing(edited)
      setSendError({
        message: error instanceof Error ? error.message : String(error),
        sentAt: Date.now(),
      })
    } finally {
      setRewinding(false)
    }
    if (rewound) await sendThroughComposer(composerRegionRef.current)
  }
  const pendingTurn = timeline?.turns.find((turn) => turn.status === 'pending')
  const [nowMs, setNowMs] = useState(Date.now)
  useEffect(() => {
    if (!isWorking) return
    setNowMs(Date.now())
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [isWorking])
  const stop = useStopChatTurn(
    activeAgent?.id,
    pendingTurn?.id,
    isWorking,
    activeAgent?.projectId ?? null,
  )
  const persistedPendingMessage = (timeline?.messages ?? []).some(
    (message) =>
      message.role === 'user' &&
      message.content === pendingUserMessage?.content &&
      new Date(message.createdAt).getTime() >= (pendingUserMessage?.sentAt ?? 0) - 5000,
  )
  if (pendingUserMessage && !persistedPendingMessage) {
    const pendingExchange =
      exchanges.find((exchange) => exchange.id === timeline?.live?.turnId) ??
      [...exchanges].reverse().find((exchange) => exchange.turn && !exchange.assistantMessage)
    if (pendingExchange) pendingExchange.optimistic = true
    else
      exchanges.push({
        id: `optimistic-${pendingUserMessage.sentAt}`,
        steps: [],
        commands: [],
        optimistic: true,
      })
  }
  useEffect(() => {
    if (persistedPendingMessage) setPendingUserMessage(null)
  }, [persistedPendingMessage])
  // Derive CLI product identity
  const getCliId = (): CliId => {
    const model = (activeAgent?.model || 'claude').toLowerCase()
    if (model.includes('claude')) return 'claude'
    if (model.includes('codex') || model.includes('gpt')) return 'codex'
    if (model.includes('opencode')) return 'opencode'
    if (model.includes('deepseek')) return 'deepseek'
    return 'gemini'
  }

  const cliId = getCliId()
  const handleCopyBash = (text: string, type: 'fail' | 'pass') => {
    navigator.clipboard.writeText(text)
    if (type === 'fail') {
      setCopiedFail(true)
      setTimeout(() => setCopiedFail(false), 1500)
    } else {
      setCopiedPass(true)
      setTimeout(() => setCopiedPass(false), 1500)
    }
  }

  const handleCopyMessage = async (id: string, text: string) => {
    await navigator.clipboard.writeText(text)
    setCopiedMessageId(id)
    window.setTimeout(
      () => setCopiedMessageId((current) => (current === id ? null : current)),
      1500,
    )
  }

  const sentAttachments = useRef(new Map<string, ChatAttachment[]>())

  const handleSendMessage = async (
    content: string,
    attachments?: ChatAttachment[],
    cli?: string,
    model?: string,
    effort?: string,
    isShellCmd?: boolean,
    approvalMode?: ApprovalMode,
  ) => {
    let sent = true
    if (!isShellCmd) {
      const sentAt = Date.now()
      setSendError(null)
      // El servidor no persiste adjuntos: el hilo los recuerda por contenido del mensaje.
      if (attachments?.length) sentAttachments.current.set(content, attachments)
      setPendingUserMessage({ content, sentAt })
      setSessionStatus('working')
      try {
        const accepted = await onSendMessage?.(
          content,
          attachments,
          cli,
          model,
          effort,
          approvalMode,
        )
        sent = !!accepted
        setSessionStatus(accepted ? 'done' : 'failed')
        if (!accepted) setPendingUserMessage(null)
      } catch (error) {
        setSendError({ message: error instanceof Error ? error.message : String(error), sentAt })
        sent = false
        setSessionStatus('failed')
        setPendingUserMessage(null)
      }
    } else {
      setSessionStatus('working')
    }

    if (isShellCmd && onRunCommand) {
      onRunCommand(content)
    }

    stickToBottom()
    return sent
  }

  const effectiveSessionStatus = apiSessionStatus?.clis.some((cli) => cli.available)
    ? sessionStatus
    : sessionStatus

  function DevExchange(exchange: DevExchangeData) {
    if (exchange.inbound)
      return <InboundSessionMessageBlock key={exchange.id} message={exchange.inbound} />
    const turnApprovals = (timeline?.approvals ?? []).filter(
      (request) => request.runId === exchange.id,
    )
    const isCurrentExchange =
      timeline?.live?.turnId === exchange.id || exchange.turn?.status === 'pending'
    const exchangeUserMessage = exchange.userMessage
    const pendingForExchange = exchange.optimistic && pendingUserMessage
    const visibleUserMessage = pendingForExchange
      ? {
          content: pendingUserMessage.content,
          createdAt: new Date(pendingUserMessage.sentAt).toISOString(),
        }
      : exchangeUserMessage
    const steps = exchange.steps
    const comparisons = (afterShots.get(visibleUserMessage?.content ?? '') ?? []).map(
      (shot, index) => {
        const content = visibleUserMessage?.content ?? ''
        // A stroke of a drawing has no picture of its own: nothing to compare with.
        const image = feedbackSelectors(content)[index]?.image
        return {
          ...shot,
          name: image ?? `element-${index + 1}`,
          before:
            image &&
            sentAttachments.current.get(content)?.find((file) => file.name === image)?.file,
        }
      },
    )
    const failedCommands = exchange.commands.filter((command) => command.exitCode !== 0)
    const passedCommands = exchange.commands.filter((command) => command.exitCode === 0)
    const hasRealTurn = Boolean(
      exchangeUserMessage ||
        exchange.assistantMessage ||
        steps.length ||
        exchange.commands.length ||
        (exchange.optimistic && isWorking) ||
        (isCurrentExchange && timeline?.pending),
    )
    // Lo intermedio ya está en la actividad; Codex emite su paso `text` al final, así que se filtra por contenido.
    const fullAssistantMessage =
      isCurrentExchange && timeline?.live?.text
        ? timeline.live.text
        : (exchange.assistantMessage?.content ?? '')
    const rawAssistantMessage = answerText(fullAssistantMessage, steps)
    const messageId = String(exchange.assistantMessage?.id)
    const card = [...taskCards.byTask.values()].find((item) => item.anchorId === messageId)
    const visibleAssistantMessage = taskCards.hidden.has(messageId)
      ? ''
      : card
        ? card.showAnchorText
          ? answerText(card.anchorText, steps)
          : ''
        : rawAssistantMessage
    const assistantCopy = assistantCopyTarget(
      exchange,
      card
        ? visibleAssistantMessage
        : answerCopyText(fullAssistantMessage, visibleAssistantMessage),
    )
    const assistantTimestamp = exchange.assistantMessage?.createdAt
    return (
      <div key={exchange.id} className="space-y-3 pt-2">
        {/* USER MESSAGE: no avatar, no "You" label; time only on hover */}
        {visibleUserMessage && (
          <div className="flex flex-col">
            <ChatMessage
              from="user"
              layout={false}
              className="max-w-2xl select-text"
              time={<MessageTime at={visibleUserMessage.createdAt} />}
              actions={
                exchangeUserMessage && visibleUserMessage === exchangeUserMessage ? (
                  <>
                    <Tooltip content={t('Copy')}>
                      <button
                        type="button"
                        onClick={() =>
                          void handleCopyMessage(
                            exchangeUserMessage.id.toString(),
                            exchangeUserMessage.content,
                          )
                        }
                        className="p-1 rounded-control text-app-muted hover:text-app transition-colors"
                        aria-label={t('Copy')}
                      >
                        <IconSwap
                          active={copiedMessageId === exchangeUserMessage.id.toString()}
                          on={<Check className="w-3 h-3" />}
                          off={<Copy className="w-3 h-3" />}
                        />
                      </button>
                    </Tooltip>
                    {activeAgent && (
                      <button
                        type="button"
                        disabled={isWorking || rewinding}
                        onClick={() =>
                          setEditing({
                            sessionId: activeAgent.id,
                            messageId: exchangeUserMessage.id,
                            text: exchangeUserMessage.content,
                          })
                        }
                        className="p-1 rounded-control text-app-muted hover:text-app transition-colors"
                      >
                        {t('Edit')}
                      </button>
                    )}
                  </>
                ) : undefined
              }
            >
              {sentAttachments.current.get(visibleUserMessage.content)?.length ? (
                <div className="flex flex-wrap gap-1.5 mb-2">
                  {sentAttachments.current.get(visibleUserMessage.content)?.map((att) =>
                    att.file ? (
                      att.name ? (
                        <Tooltip content={att.name} key={att.id}>
                          <div data-attachment-name={att.name}>
                            <FileThumbnail file={att.file} size={64} />
                          </div>
                        </Tooltip>
                      ) : (
                        <div key={att.id} data-attachment-name={att.name}>
                          <FileThumbnail file={att.file} size={64} />
                        </div>
                      )
                    ) : (
                      <div
                        key={att.id}
                        data-attachment-name={att.name}
                        className="flex items-center gap-1.5 px-2 py-0.5 rounded-control bg-app-bg border border-app text-[11px] text-app font-mono"
                      >
                        <span>{att.name}</span>
                      </div>
                    ),
                  )}
                </div>
              ) : null}
              {editing?.sessionId === activeAgent?.id &&
              exchangeUserMessage &&
              editing.messageId === exchangeUserMessage.id ? (
                <InlineMessageEditor
                  value={editing.text}
                  onChange={(text) => setEditing({ ...editing, text })}
                  onCancel={() => setEditing(null)}
                  onSend={() => void editMessage()}
                  sendDisabled={!editing.text.trim() || isWorking || rewinding}
                />
              ) : (
                visibleFeedback(visibleUserMessage.content)
              )}
            </ChatMessage>
          </div>
        )}

        {/* AGENT TURN: FLAT 32px TOOL ROWS (no card borders) */}
        {hasRealTurn && (
          <FileLinksScope projectId={activeAgent ? activeAgent.projectId : activeProject.id}>
            <div className="space-y-1">
              <TurnActivity
                projectId={activeAgent ? activeAgent.projectId : activeProject.id}
                projectPath={
                  !activeAgent || activeAgent.projectId === activeProject.id
                    ? activeProject.path
                    : undefined
                }
                steps={exchange.steps}
                answerMissing={
                  Boolean(exchange.assistantMessage) &&
                  !visibleAssistantMessage &&
                  !taskCards.hidden.has(String(exchange.assistantMessage?.id))
                }
                failed={Boolean(
                  exchange.turn && !['pending', 'completed'].includes(exchange.turn.status),
                )}
                workedMs={exchange.turn ? workedMs(exchange.turn) : undefined}
                live={
                  exchange.turn?.status === 'pending' ||
                  (!exchange.turn && exchange.optimistic && isWorking)
                    ? {
                        elapsed: formatElapsed(
                          nowMs -
                            (exchange.turn
                              ? parseDbTime(exchange.turn.createdAt)
                              : (pendingUserMessage?.sentAt ?? nowMs)),
                        ),
                        hasLiveText: Boolean(rawAssistantMessage.trim()),
                        textLength: rawAssistantMessage.length,
                      }
                    : undefined
                }
              />

              {/* 5. Failing Bash: command output and exit state */}
              {failedCommands.map((failedCommand) => {
                const failingBashOutput = [
                  failedCommand.cmd,
                  failedCommand.stdout,
                  failedCommand.stderr,
                ]
                  .filter(Boolean)
                  .join('\n')
                return (
                  <div key={failedCommand.id} className="text-xs">
                    <button
                      type="button"
                      onClick={() => setIsFailingBashExpanded(!isFailingBashExpanded)}
                      className="h-8 w-full flex items-center justify-between px-2 rounded-control hover:bg-app-surface/60 transition-colors cursor-pointer"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <Terminal className="w-3.5 h-3.5 text-app-muted flex-shrink-0" />
                        <span className="font-mono text-app-muted text-xs">{'Bash'}</span>
                        <span className="font-mono text-app text-xs truncate">
                          {failedCommand?.cmd}
                        </span>
                      </div>
                      <div className="flex items-center gap-2 flex-shrink-0">
                        <X className="w-3.5 h-3.5 text-rose-500" />
                        {isFailingBashExpanded ? (
                          <ChevronDown className="w-3.5 h-3.5 text-app-muted" />
                        ) : (
                          <ChevronRight className="w-3.5 h-3.5 text-app-muted" />
                        )}
                      </div>
                    </button>

                    {/* Expanded Bash -> mono output, max height, scroll, copy icon */}
                    {isFailingBashExpanded && (
                      <div className="mt-1 mb-2 ml-5 relative rounded-control border border-app bg-[#0c1017] p-3 font-mono text-[11px]">
                        <Tooltip content={t('Copy output')}>
                          <button
                            type="button"
                            onClick={() => handleCopyBash(failingBashOutput, 'fail')}
                            className="absolute top-2 right-2 p-1 rounded-control text-app-muted hover:text-app bg-app-surface/40 hover:bg-app-surface transition-colors"
                            aria-label={t('Copy output')}
                          >
                            <IconSwap
                              active={copiedFail}
                              on={<Check className="w-3.5 h-3.5 text-emerald-400" />}
                              off={<Copy className="w-3.5 h-3.5" />}
                            />
                          </button>
                        </Tooltip>
                        <pre className="text-rose-300 leading-relaxed overflow-x-auto max-h-48 whitespace-pre">
                          {failingBashOutput}
                        </pre>
                      </div>
                    )}
                  </div>
                )
              })}

              {/* 6. Passing Bash: command output and exit state */}
              {passedCommands.map((passedCommand) => {
                const passingBashOutput = [
                  passedCommand.cmd,
                  passedCommand.stdout,
                  passedCommand.stderr,
                ]
                  .filter(Boolean)
                  .join('\n')
                return (
                  <div key={passedCommand.id} className="text-xs">
                    <button
                      type="button"
                      onClick={() => setIsPassingBashExpanded(!isPassingBashExpanded)}
                      className="h-8 w-full flex items-center justify-between px-2 rounded-control hover:bg-app-surface/60 transition-colors cursor-pointer"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <Terminal className="w-3.5 h-3.5 text-app-muted flex-shrink-0" />
                        <span className="font-mono text-app-muted text-xs">{'Bash'}</span>
                        <span className="font-mono text-app text-xs truncate">
                          {passedCommand?.cmd}
                        </span>
                      </div>
                      <div className="flex items-center gap-2 flex-shrink-0">
                        <Check className="w-3.5 h-3.5 text-emerald-400" />
                        {isPassingBashExpanded ? (
                          <ChevronDown className="w-3.5 h-3.5 text-app-muted" />
                        ) : (
                          <ChevronRight className="w-3.5 h-3.5 text-app-muted" />
                        )}
                      </div>
                    </button>

                    {/* Expanded Bash -> mono output, max height, scroll, copy icon */}
                    {isPassingBashExpanded && (
                      <div className="mt-1 mb-2 ml-5 relative rounded-control border border-app bg-[#0c1017] p-3 font-mono text-[11px]">
                        <Tooltip content={t('Copy output')}>
                          <button
                            type="button"
                            onClick={() => handleCopyBash(passingBashOutput, 'pass')}
                            className="absolute top-2 right-2 p-1 rounded-control text-app-muted hover:text-app bg-app-surface/40 hover:bg-app-surface transition-colors"
                            aria-label={t('Copy output')}
                          >
                            <IconSwap
                              active={copiedPass}
                              on={<Check className="w-3.5 h-3.5 text-emerald-400" />}
                              off={<Copy className="w-3.5 h-3.5" />}
                            />
                          </button>
                        </Tooltip>
                        <pre className="text-emerald-300 leading-relaxed overflow-x-auto max-h-48 whitespace-pre">
                          {passingBashOutput}
                        </pre>
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          </FileLinksScope>
        )}

        {turnApprovals.length > 0 && (
          <div className="mt-3 flex flex-col gap-2 whitespace-normal rounded-card border border-app bg-app-surface p-4">
            <ApprovalRequests
              approvals={turnApprovals}
              runId={exchange.id}
              projectId={activeAgent?.projectId}
            />
          </div>
        )}

        {steps.some((step) => step.notice) && (
          <ThreadThinking
            active={false}
            label=""
            steps={[]}
            notices={steps.flatMap((step) => (step.notice ? [step.notice] : []))}
          />
        )}

        {/* 8. FINAL ANSWER IN MARKDOWN */}
        {hasRealTurn && (visibleAssistantMessage || exchange.assistantMessage?.stopped) && (
          <ChatMessage
            from="assistant"
            time={assistantTimestamp ? <MessageTime at={assistantTimestamp} /> : undefined}
            layout={false}
            data-dev-assistant-message
            data-turn-id={exchange.assistantMessage?.turnId ?? undefined}
            data-settled={
              exchange.assistantMessage?.turnId === exchange.turn?.id
                ? exchange.turn?.settled?.outcome
                : undefined
            }
            className="max-w-full w-full select-text"
            actions={
              assistantCopy && (
                <>
                  <Tooltip content={t('Copy')}>
                    <button
                      type="button"
                      onClick={() => {
                        if (assistantCopy)
                          void handleCopyMessage(assistantCopy.id, assistantCopy.text)
                      }}
                      className="p-1 rounded-control text-app-muted hover:text-app hover:bg-app-elevated transition-colors"
                      aria-label={t('Copy')}
                    >
                      <IconSwap
                        active={assistantCopy && copiedMessageId === assistantCopy.id}
                        on={<Check className="w-3 h-3" />}
                        off={<Copy className="w-3 h-3" />}
                      />
                    </button>
                  </Tooltip>
                  {activeAgent?.projectId && exchange.assistantMessage && (
                    <Tooltip content={t('Remember')}>
                      <button
                        type="button"
                        aria-label={t('Remember')}
                        className="p-1 rounded-control text-app-muted hover:text-app hover:bg-app-elevated transition-colors"
                        onClick={() =>
                          setRememberMessage({
                            id: assistantCopy.id,
                            content: assistantCopy.text,
                            sessionId: activeAgent.id,
                          })
                        }
                      >
                        <BookmarkPlus className="w-3 h-3" />
                      </button>
                    </Tooltip>
                  )}
                </>
              )
            }
          >
            {visibleAssistantMessage && (
              <ThreadMarkdown
                text={visibleAssistantMessage}
                streaming={Boolean(isCurrentExchange && timeline?.pending)}
              />
            )}
            {comparisons.some((shot) => shot.before || shot.file) && (
              <div className="space-y-2 mt-2">
                {comparisons.map((shot) => (
                  <div key={shot.name} className="flex gap-3 text-xs text-app-muted">
                    <div className="flex flex-col gap-1">
                      <span>{t('Before')}</span>
                      {shot.before ? (
                        <ElementShot file={shot.before} />
                      ) : (
                        <div>{t('Not found')}</div>
                      )}
                    </div>
                    <div className="flex flex-col gap-1">
                      <span>{t('After')}</span>
                      {shot.file ? <ElementShot file={shot.file} /> : <div>{t('Not found')}</div>}
                    </div>
                  </div>
                ))}
              </div>
            )}
            {exchange.assistantMessage?.changes &&
              exchange.assistantMessage.turnId &&
              activeAgent && (
                <TurnChanges
                  sessionId={activeAgent.id}
                  projectId={activeAgent.projectId ?? null}
                  turnId={exchange.assistantMessage.turnId}
                  changes={exchange.assistantMessage.changes}
                  disabled={isWorking}
                  onChanged={async () =>
                    setTimeline(await getTimeline(activeAgent.id, activeAgent.projectId ?? null))
                  }
                />
              )}
            <StoppedResponse stopped={exchange.assistantMessage?.stopped} />
          </ChatMessage>
        )}
      </div>
    )
  }

  return (
    <main
      data-dev-new-session={!activeAgent ? '' : undefined}
      className={
        browserComposer
          ? 'contents'
          : `flex-1 flex flex-col text-app overflow-hidden ${activeAgent ? 'h-full relative' : 'items-center justify-center p-8'}`
      }
    >
      {/* 1. TIMELINE (Centered, same max width as Chat) */}
      <div
        ref={timelineContainerRef}
        data-dev-timeline
        onScroll={(event) => {
          if (!timelineVisible || !activeAgent) return
          const { scrollHeight, clientHeight, scrollTop } = event.currentTarget
          if (!clientHeight) return
          if (scrollHeight - clientHeight - scrollTop <= 80) readingPositions.delete(activeAgent.id)
          else readingPositions.set(activeAgent.id, scrollTop)
        }}
        className={
          activeAgent && !browserComposer
            ? 'flex-1 overflow-y-auto p-4 md:p-6 space-y-4 [mask-image:linear-gradient(to_bottom,transparent,#000_32px)]'
            : 'hidden'
        }
      >
        <div ref={timelineContentRef} className="max-w-3xl lg:max-w-4xl mx-auto space-y-3">
          {activeAgent &&
            timeline?.messages.map((row) =>
              row.sessionMessage ? (
                <SessionMessageCard key={row.sessionMessage.id} message={row.sessionMessage} />
              ) : null,
            )}
          {activeAgent &&
            interleaveReportCards(
              exchanges.map((exchange) => ({
                value: exchange,
                messageId: exchange.assistantMessage?.id ?? exchange.userMessage?.id,
                at: exchange.inbound?.at ?? exchange.turn?.createdAt,
              })),
              mode === 'dev' ? (timeline?.messages ?? messages) : messages,
              taskCards,
            ).map((entry, index, entries) => {
              if (entry.kind === 'exchange') return DevExchange(entry.value)
              if (entry.kind === 'cut')
                return mode === 'dev' ? (
                  <CutReportCard
                    key={`cut-${entry.id}`}
                    report={entry.report}
                    superseded={entry.id !== String(lastCutReportId)}
                    onContinue={() => onContinueSession?.(cutContinuation(entry.report.handoff))}
                  />
                ) : null
              const card = entry.card
              const task = tasks.find((item) => item.id === card.taskId)
              const next = entries[index + 1]
              const lastAtAnchor = next?.kind !== 'task' || next.card.anchorId !== card.anchorId
              return (
                <Fragment key={card.taskId}>
                  <TaskCard
                    codes={codes}
                    offerReviewer={!(roleChoiceShown && tasks[0]?.id === card.taskId)}
                    card={card}
                    activeRunId={task?.runId}
                    approvals={approvals[task?.runId ?? ''] ?? []}
                    projectId={activeProject.id}
                    error={taskActionErrors[card.actionKey]}
                    busy={Boolean(busyTaskActions[card.actionKey])}
                    onApprove={() =>
                      runTaskAction(card.actionKey, () => onApproveHeldTask?.(card.taskId))
                    }
                    onReject={() =>
                      runTaskAction(card.actionKey, () => onRejectHeldTask?.(card.taskId))
                    }
                    onApply={() => runTaskAction(card.actionKey, () => onApplyTask?.(card.taskId))}
                    onRetry={() => runTaskAction(card.actionKey, () => onRetryTask?.(card.taskId))}
                    onCommit={(files) =>
                      runTaskAction(card.actionKey, () => onCommitRunTask?.(card.taskId, files))
                    }
                    onViewEvidence={(runId) =>
                      runTaskAction(card.actionKey, () => onViewEvidence?.(runId))
                    }
                  />
                  {mode === 'dev' &&
                    activeAgent &&
                    roleChoiceAnchorId === card.anchorId &&
                    lastAtAnchor && (
                      <RoleChoiceCard
                        projectId={activeProject.id}
                        chatCli={activeAgent.agent}
                        chatModel={activeAgent.model ?? ''}
                        onShownChange={setRoleChoiceShown}
                      />
                    )}
                </Fragment>
              )
            })}
        </div>
      </div>

      {/* 2. COMPOSER (Chat and Dev share it) */}
      {/* Keep the composer mounted while a selected session hydrates: uploads belong to its draft. */}
      {/* biome-ignore lint/a11y/noStaticElementInteractions lint/a11y/noNoninteractiveElementInteractions: Escape returns focus from the floating composer. */}
      <div
        ref={composerRegionRef}
        data-composer-region
        data-permission-mode={permissions?.mode}
        hidden={browserComposer === 'hidden'}
        className={
          browserComposer
            ? `absolute left-[68px] right-4 z-40 ml-auto w-auto max-w-[620px] rounded-card border border-app bg-app-surface p-3 shadow-2xl motion-safe:animate-in motion-safe:fade-in duration-200 ${browserComposerPosition[browserComposer]}`
            : activeAgent
              ? 'p-3 flex-shrink-0'
              : 'w-full max-w-3xl lg:max-w-4xl space-y-4'
        }
        onKeyDown={(event) => {
          if (browserComposer && event.key === 'Escape' && !event.defaultPrevented) {
            event.preventDefault()
            onCollapseComposer?.()
          }
        }}
      >
        {!activeAgent && (
          <h1 className="text-lg font-bold text-app text-center">
            {t('What should we work on in {project}?', { project: activeProject.name })}
          </h1>
        )}
        <div className="max-w-3xl lg:max-w-4xl mx-auto">
          {browserSelection}
          <ProjectGitNotice key={activeProject.id} projectId={activeProject.id} />
          {sendError &&
            !timeline?.turns.some(
              (turn) =>
                turn.status === 'failed' &&
                turn.steps.some(
                  (step) =>
                    step.notice &&
                    step.notice.message === sendError.message &&
                    parseDbTime(step.createdAt) >= sendError.sentAt,
                ),
            ) && (
              <div className="text-sm text-app-error" role="alert">
                {serverText(sendError.message)}
              </div>
            )}
          {mode === 'dev' && activeAgent && !browserComposer && (
            <LiveAgentsStrip
              byTask={taskCards.byTask}
              tasks={tasks}
              projectId={activeProject.id}
              onOpenTask={(taskId) =>
                timelineContentRef.current
                  ?.querySelector(`[data-task-id="${CSS.escape(taskId)}"]`)
                  ?.scrollIntoView({ block: 'nearest' })
              }
            />
          )}
          <AgentComposer
            mode={mode}
            shellMode
            onSendMessage={handleSendMessage}
            hasProject={!!(activeAgent ? activeAgent.projectId : activeProject.id)}
            projectId={(activeAgent ? activeAgent.projectId : activeProject.id) ?? undefined}
            busy={isWorking}
            onStop={stop.onStop}
            stopping={stop.stopping}
            contextSessionId={activeAgent?.id}
            onSelectionChange={handleComposerSelection}
            defaultCli={
              activeAgent ? cliId : ((newSessionAgent ?? orchestrator?.agent ?? cliId) as CliId)
            }
            defaultModel={activeAgent ? activeAgent.model : orchestrator?.model}
            defaultEffort={activeAgent ? activeAgent.effort : orchestrator?.effort}
            lockedCli={activeAgent?.agent as CliId | undefined}
            useCliDefaultModel={!activeAgent && !!newSessionAgent && !orchestrator?.model}
            orchestratorLoading={!activeAgent && orchestrator === undefined}
            onSlashCommand={onSlashCommand}
            messageContext={messageContext}
          />
        </div>
      </div>
      {rememberMessage &&
        rememberMessage.sessionId === activeAgent?.id &&
        activeAgent.projectId && (
          <RememberDialog
            key={`${activeAgent.id}:${rememberMessage.id}`}
            projectId={activeAgent.projectId}
            sessionId={activeAgent.id}
            messageId={rememberMessage.id}
            content={rememberMessage.content}
            onClose={() => setRememberMessage(null)}
          />
        )}
      {rewindFiles.dialog}
    </main>
  )
}
