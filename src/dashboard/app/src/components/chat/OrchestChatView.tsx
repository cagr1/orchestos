import { BookmarkPlus, Check, Copy, FileText } from 'lucide-react'
import { MotionConfig } from 'motion/react'
import type React from 'react'
import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { ChatMessage } from '@/components/ui/chat-message'
import { FileThumbnail } from '@/components/ui/file-thumbnail'
import { IconSwap } from '@/components/ui/icon-swap'
import { Tooltip } from '@/components/ui/tooltip'
import type { CliNotice } from '../../../../../run/executors/cli-failure'
import {
  downloadChatDocument,
  getDefaultChatAgent,
  getSessionContext,
  getTimeline,
  mapMessage,
  rewindSession,
  type TimelineResponse,
} from '../../api/chat'
import type { PendingApproval } from '../../api/runs'
import { type ConfigResponse, getConfig } from '../../api/settings'
import { useConfigRevision } from '../../hooks/useConfigRevision'
import { useStickToBottom } from '../../hooks/useStickToBottom'
import { useStopChatTurn } from '../../hooks/useStopChatTurn'
import type { useUserProfile } from '../../hooks/useUserProfile'
import { getLanguage, t } from '../../i18n'
import { writeComposerDraft } from '../../lib/composer-drafts'
import type { ChatAttachment, ChatThread, SessionStatus, TaskItem } from '../../types/orchestos'
import { AgentComposer, type CliId } from '../common/AgentComposer'
import { MessageTime } from '../common/MessageTime'
import { visibleFeedback } from '../dev/design-feedback'
import { answerCopyText, answerText, turnOffersOpenDev } from '../thread/activity'
import {
  type EntranceMode,
  enterSession,
  entranceModes,
  hasStreamed,
  markEntered,
  noteLocalSend,
  noteStreamed,
} from '../thread/entrance'
import { FileLinksScope } from '../thread/FileLinksScope'
import { ProjectGitNotice } from '../thread/ProjectGitNotice'
import { SessionMessageCard } from '../thread/SessionMessageCard'
import { StoppedResponse } from '../thread/StoppedResponse'
import { TaskCard } from '../thread/TaskCard'
import { ThreadEmpty } from '../thread/ThreadEmpty'
import { ThreadMarkdown } from '../thread/ThreadMarkdown'
import { ThreadThinking } from '../thread/ThreadThinking'
import { TurnActivity } from '../thread/TurnActivity'
import { TurnChanges } from '../thread/TurnChanges'
import { buildTaskCards } from '../thread/taskCards'
import { formatElapsed, parseDbTime } from '../thread/thinking'
import { useRewindFiles } from '../thread/useRewindFiles'
import { InlineMessageEditor, sendThroughComposer } from './InlineMessageEditor'
import { RememberDialog } from './RememberDialog'

interface OrchestChatViewProps {
  profile?: ReturnType<typeof useUserProfile>
  mode?: 'chat' | 'dev'
  tasks?: TaskItem[]
  approvals?: Record<string, PendingApproval[]>
  thread?: ChatThread
  projectExists?: boolean
  projectName?: string
  projectPath?: string
  onSendMessage: (
    content: string,
    attachments?: ChatAttachment[],
    agent?: string,
    model?: string,
    effort?: string,
    approvalMode?: import('../../types/orchestos').ApprovalMode,
  ) => unknown
  onApproveHeldTask?: (taskId: string) => void | Promise<void>
  onRejectHeldTask?: (taskId: string) => void | Promise<void>
  onViewEvidence?: (runId: string) => void | Promise<void>
  onApplyTask?: (taskId: string) => void | Promise<void>
  onRetryTask?: (taskId: string) => void | Promise<void>
  onCommitRunTask?: (taskId: string, files: string[]) => void | Promise<void>
  sessionStatus?: SessionStatus | null
  onSlashCommand?: (command: string, argument?: string) => void
  onTurnSettled?: () => void | Promise<void>
  onOpenDev?: () => void
}

// Se lee en cada render: el hook de motion no reacciona a un cambio de la preferencia en caliente.
const prefersReducedMotion = () =>
  typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

export const OrchestChatView: React.FC<OrchestChatViewProps> = ({
  profile,
  mode = 'chat',
  thread,
  tasks = [],
  approvals = {},
  projectExists = true,
  projectName,
  projectPath,
  onSendMessage,
  onApproveHeldTask,
  onRejectHeldTask,
  onRetryTask,
  onApplyTask,
  onViewEvidence,
  onCommitRunTask,
  sessionStatus,
  onSlashCommand,
  onOpenDev,
  onTurnSettled,
}) => {
  const scrollContainerRef = useRef<HTMLDivElement>(null)
  const contentRef = useRef<HTMLDivElement>(null)
  const composerRegionRef = useRef<HTMLDivElement>(null)
  const [editing, setEditing] = useState<{
    sessionId: string
    messageId: number
    text: string
  } | null>(null)
  const [rewinding, setRewinding] = useState(false)
  const { stickToBottom } = useStickToBottom(scrollContainerRef, contentRef)
  const [rememberMessage, setRememberMessage] = useState<{
    id: string
    content: string
    sessionId: string
  } | null>(null)
  const [copiedMessageId, setCopiedMessageId] = useState<string | null>(null)
  const [documentError, setDocumentError] = useState<string | null>(null)
  const [isWorking, setIsWorking] = useState(false)
  // Ref: el padre pasa una flecha nueva en cada render y no debe reiniciar el poll.
  const onTurnSettledRef = useRef(onTurnSettled)
  onTurnSettledRef.current = onTurnSettled
  const sendLock = useRef(false)
  const [taskActionErrors, setTaskActionErrors] = useState<Record<string, string>>({})
  const [reportActionErrors, setReportActionErrors] = useState<Record<string, string>>({})
  const [busyReportActions, setBusyReportActions] = useState<Record<string, boolean>>({})
  const [sendNotice, setSendNotice] = useState<CliNotice | null>(null)
  const [sendError, setSendError] = useState<string | null>(null)
  // ERP.4.14: `undefined` = la config aún se lee; `null` = leída y sin orquestador.
  const [orchestrator, setOrchestrator] = useState<
    | {
        agent: string
        model: string
        effort?: string
      }
    | null
    | undefined
  >(undefined)
  const [permissions, setPermissions] = useState<NonNullable<ConfigResponse['permissions']> | null>(
    null,
  )
  const configRevision = useConfigRevision()
  const lastProjectId = useRef(thread?.projectId)
  const [composerModel, setComposerModel] = useState('')

  // biome-ignore lint/correctness/useExhaustiveDependencies: configRevision re-reads the config after Settings saves it
  useEffect(() => {
    let disposed = false
    const projectId = thread?.projectId
    if (lastProjectId.current !== projectId) {
      lastProjectId.current = projectId
      setOrchestrator(undefined)
      setPermissions(null)
    }
    if (projectId && !projectExists) {
      setOrchestrator(null)
      return
    }
    const controller = new AbortController()
    void getConfig(projectId ?? 'none', controller.signal)
      .then((config) => {
        if (disposed) return
        setOrchestrator(config.roleAssignments?.orchestrator ?? null)
        setPermissions(config.permissions ?? null)
      })
      .catch(() => {
        if (!disposed) setOrchestrator(null)
      })
    return () => {
      disposed = true
      controller.abort()
    }
  }, [thread?.projectId, projectExists, configRevision])

  const loadedMessages = thread?.messages || []
  // UI.24.5 — una tarjeta por tarea; los reportes posteriores la alimentan y no son burbujas
  const taskCards = buildTaskCards([], busyReportActions)
  const runReportAction = (messageId: string, action: () => void | Promise<void> | undefined) => {
    setBusyReportActions((prev) => ({ ...prev, [messageId]: true }))
    setReportActionErrors((prev) => {
      const { [messageId]: _cleared, ...rest } = prev
      return rest
    })
    void Promise.resolve(action())
      .catch((error: unknown) =>
        setReportActionErrors((prev) => ({
          ...prev,
          [messageId]: error instanceof Error ? error.message : String(error),
        })),
      )
      .finally(() => setBusyReportActions((prev) => ({ ...prev, [messageId]: false })))
  }
  const sessionId = thread?.id
  const [polled, setPolled] = useState<{ sessionId: string; timeline: TimelineResponse } | null>(
    null,
  )
  const liveTimeline = polled && polled.sessionId === sessionId ? polled.timeline : null
  const working = isWorking || (liveTimeline?.pending ?? thread?.running === true)
  const lastMessageId = useRef<string | undefined>(undefined)
  lastMessageId.current = loadedMessages.findLast((message) => message.origin !== 'task-event')?.id
  const newReports = liveTimeline?.messages.filter(
    (row) => row.taskReport && !loadedMessages.some(({ id }) => id === String(row.id)),
  )
  const messages = newReports?.length
    ? [...loadedMessages, ...newReports.map(mapMessage)]
    : loadedMessages
  const pollFast = working || liveTimeline?.followupPending === true
  const messagesLoaded = thread?.messagesLoaded !== false
  // UI.24.7 — la entrada se decide una vez por instancia (la ref) con un registro de módulo
  // que sobrevive a los re-montajes; `markEntered` corre tras el commit.
  const decidedEntrance = useRef(new Map<string, EntranceMode>())
  const decidedSession = useRef<string | undefined>(undefined)
  if (decidedSession.current !== sessionId) {
    decidedSession.current = sessionId
    if (sessionId) enterSession(sessionId)
    decidedEntrance.current = new Map()
  }
  const entrances = sessionId ? entranceModes(sessionId, messages) : new Map<string, EntranceMode>()
  for (const message of messages) {
    if (!decidedEntrance.current.has(message.id)) {
      decidedEntrance.current.set(message.id, entrances.get(message.id) ?? 'static')
    }
  }
  const entranceOf = (id: string): EntranceMode => decidedEntrance.current.get(id) ?? 'static'
  const motionProps = (mode: EntranceMode) =>
    mode === 'animate' && !prefersReducedMotion() ? {} : { initial: false as const }
  const sentMotionProps = (mode: EntranceMode) =>
    mode === 'animate' && !prefersReducedMotion()
      ? {
          initial: { opacity: 0, x: -12, y: 28 },
          animate: { opacity: 1, x: 0, y: 0 },
          transition: { duration: 0.24, ease: 'easeOut' as const },
        }
      : { initial: false as const }
  useEffect(() => {
    if (sessionId) markEntered(sessionId, messages, messagesLoaded)
  }, [sessionId, messages, messagesLoaded])
  // biome-ignore lint/correctness/useExhaustiveDependencies: nuevos mensajes invalidan el contexto compartido del composer.
  useEffect(() => {
    if (!sessionId || !projectExists) return
    const controller = new AbortController()
    void getSessionContext(
      sessionId,
      composerModel,
      thread?.projectId ?? null,
      controller.signal,
    ).catch(() => {})
    return () => {
      controller.abort()
    }
  }, [sessionId, composerModel, messages.length, thread?.projectId, projectExists])
  // Abrir otra conversación siempre la muestra desde el último mensaje.
  // biome-ignore lint/correctness/useExhaustiveDependencies: solo al cambiar de sesión.
  useEffect(() => stickToBottom(), [sessionId, stickToBottom])

  useEffect(() => {
    if (!sessionId || !projectExists) return
    let disposed = false
    let controller: AbortController | null = null
    const refresh = () => {
      if (controller) return
      controller = new AbortController()
      void getTimeline(sessionId, thread?.projectId ?? null, controller.signal)
        .then((timeline) => {
          if (disposed) return
          setPolled({ sessionId, timeline })
          const last = timeline.messages.findLast((message) => message.origin !== 'task-event')
          if (
            !isWorking &&
            !timeline.pending &&
            (working || (last && String(last.id) !== lastMessageId.current))
          )
            onTurnSettledRef.current?.()
        })
        .catch(() => {})
        .finally(() => {
          controller = null
        })
    }
    refresh()
    const timer = window.setInterval(refresh, pollFast ? 300 : 5000)
    return () => {
      disposed = true
      controller?.abort()
      window.clearInterval(timer)
    }
  }, [working, pollFast, isWorking, sessionId, thread?.projectId, projectExists])
  const liveText = liveTimeline?.live?.text ?? ''
  const liveMode = useRef<EntranceMode | null>(null)
  if (!liveText) liveMode.current = null
  else if (liveMode.current === null)
    liveMode.current = sessionId && hasStreamed(sessionId) ? 'static' : 'animate'
  useEffect(() => {
    if (sessionId && liveText) noteStreamed(sessionId)
  }, [sessionId, liveText])
  const liveTurnId = liveTimeline?.live?.turnId
  const liveTurn = liveTimeline
    ? liveTurnId
      ? liveTimeline.turns.find((turn) => turn.id === liveTurnId)
      : [...liveTimeline.turns].reverse().find((turn) => turn.status === 'pending')
    : undefined
  // La respuesta en vivo es lo que queda tras quitar los textos intermedios (Codex emite el paso al final).
  const liveAnswer = answerText(liveText, liveTurn?.steps ?? [])
  const stop = useStopChatTurn(
    sessionId,
    liveTurn?.status === 'pending' ? liveTurn.id : undefined,
    working,
    thread?.projectId ?? null,
  )
  const [workStartedAt, setWorkStartedAt] = useState(0)
  const [nowMs, setNowMs] = useState(0)
  useEffect(() => {
    if (!working) return
    const start = Date.now()
    setWorkStartedAt(start)
    setNowMs(start)
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [working])
  const [defaultAgent, setDefaultAgent] = useState<string | null | undefined>(undefined)
  useEffect(() => {
    let disposed = false
    void getDefaultChatAgent()
      .then(({ agent }) => {
        if (!disposed) setDefaultAgent(agent)
      })
      .catch(() => {
        if (!disposed) setDefaultAgent(null)
      })
    return () => {
      disposed = true
    }
  }, [])
  const cliId: CliId = thread?.agent ? thread.agent : (defaultAgent ?? 'api')
  const lastAssistant = [...messages].reverse().find((message) => message.role === 'assistant')
  const lastModel = lastAssistant?.model
    ?.replace(/\s+via\s+.+$/i, '')
    .replace(/\s*\(effort: [^)]+\)/i, '')
  const lastEffort = lastAssistant?.model?.match(/\(effort: ([^)]+)\)/i)?.[1]
  const sessionUsesOrchestrator = Boolean(orchestrator && thread?.agent === orchestrator.agent)
  const initialModel = sessionUsesOrchestrator
    ? orchestrator?.model
    : cliId === 'api' || cliId === 'local'
      ? lastModel
      : undefined
  const initialEffort = sessionUsesOrchestrator
    ? orchestrator?.effort
    : cliId === 'api'
      ? lastEffort
      : undefined

  useEffect(() => {
    if (messages.at(-1)?.role === 'assistant') setIsWorking(false)
  }, [messages])

  const copyMessage = async (id: string, content: string) => {
    await navigator.clipboard.writeText(content)
    setCopiedMessageId(id)
    window.setTimeout(
      () => setCopiedMessageId((current) => (current === id ? null : current)),
      1500,
    )
  }

  const rewindFiles = useRewindFiles()
  // Like an ADE: the message is edited in place and nothing is discarded until it is sent. The edited
  // text goes through the composer's own Send, so it runs with the model and effort shown there.
  const editMessage = async () => {
    if (!thread || editing?.sessionId !== thread.id || working || rewinding) return
    const text = editing.text.trim()
    if (!text) return
    const targetSession = thread.id
    const edited = editing
    const projectId = thread.projectId ?? null
    setRewinding(true)
    setSendError(null)
    let rewound = false
    try {
      const at = loadedMessages.findIndex(({ id }) => id === String(edited.messageId))
      const files = await rewindFiles.ask(
        targetSession,
        projectId,
        loadedMessages[at]?.turnId,
        loadedMessages.slice(at).some(({ changes }) => changes?.state === 'applied'),
      )
      if (!files) return
      setEditing(null)
      const result = await rewindSession(
        targetSession,
        edited.messageId,
        projectId,
        files.restoreFiles
          ? { restoreFiles: true, fingerprint: files.fingerprint ?? '' }
          : undefined,
      )
      if (!result) return
      writeComposerDraft(targetSession, text)
      await onTurnSettledRef.current?.()
      rewound = true
    } catch (error) {
      setEditing(edited)
      setSendError(error instanceof Error ? error.message : String(error))
    } finally {
      setRewinding(false)
    }
    if (rewound) await sendThroughComposer(composerRegionRef.current)
  }

  const handleSendFromComposer = async (
    text: string,
    attachments?: ChatAttachment[],
    cli?: string,
    model?: string,
    effort?: string,
    _isShellCmd?: boolean,
    approvalMode?: import('../../types/orchestos').ApprovalMode,
  ) => {
    if (sendLock.current) return false
    sendLock.current = true
    setSendError(null)
    setSendNotice(null)
    if (sessionId) noteLocalSend(sessionId)
    setIsWorking(true)
    stickToBottom()
    try {
      const accepted = await onSendMessage(text, attachments, cli, model, effort, approvalMode)
      return accepted !== false
    } catch (error) {
      setSendError(error instanceof Error ? error.message : String(error))
      setSendNotice((error as { notice?: CliNotice })?.notice ?? null)
      return false
    } finally {
      sendLock.current = false
      setIsWorking(false)
    }
  }

  return (
    <FileLinksScope projectId={thread?.projectId}>
      <MotionConfig reducedMotion="user">
        <div className="flex-1 flex flex-col h-full text-app overflow-hidden relative">
          {/* Scrollable messages container */}
          <div
            ref={scrollContainerRef}
            className="flex-1 overflow-y-auto p-4 md:p-6 space-y-6 [mask-image:linear-gradient(to_bottom,transparent,#000_32px)]"
          >
            <div ref={contentRef}>
              {messages.length === 0 ? (
                <ThreadEmpty title={projectName || t('Chat')}>
                  {profile?.codes === null && (
                    <div className="mt-4 rounded-card border border-app bg-app-surface p-4 space-y-3">
                      <p className="text-sm font-medium text-app">{t('Do you write code?')}</p>
                      <div className="flex flex-wrap gap-2">
                        <Button
                          size="compact"
                          disabled={profile.saving}
                          onClick={() => void profile.save(true)}
                        >
                          {t('I write code')}
                        </Button>
                        <Button
                          size="compact"
                          variant="secondary"
                          disabled={profile.saving}
                          onClick={() => void profile.save(false)}
                        >
                          {t("I don't write code")}
                        </Button>
                      </div>
                    </div>
                  )}
                  {profile?.error && (
                    <p role="alert" className="mt-2 text-sm text-rose-400">
                      {profile?.error}
                    </p>
                  )}
                </ThreadEmpty>
              ) : (
                <div
                  data-ff
                  data-thread-root
                  className="max-w-3xl lg:max-w-4xl mx-auto flex flex-col gap-2"
                >
                  {messages
                    .filter((msg) => msg.origin !== 'task-event' && !taskCards.hidden.has(msg.id))
                    .map((msg) => {
                      const isUser = msg.role === 'user'

                      if (isUser) {
                        return (
                          <ChatMessage
                            key={msg.id}
                            from="user"
                            time={<MessageTime at={msg.timestamp} />}
                            {...sentMotionProps(entranceOf(msg.id))}
                            data-entered={entranceOf(msg.id)}
                            layout={false}
                            className="max-w-2xl select-text"
                            actions={
                              <>
                                <Tooltip content={t('Copy')}>
                                  <button
                                    type="button"
                                    onClick={() => void copyMessage(msg.id, msg.content)}
                                    className="p-1 rounded-control text-app-muted hover:text-app transition-colors"
                                    aria-label={t('Copy')}
                                  >
                                    <IconSwap
                                      active={copiedMessageId === msg.id}
                                      on={<Check className="w-3 h-3" />}
                                      off={<Copy className="w-3 h-3" />}
                                    />
                                  </button>
                                </Tooltip>
                                {projectExists && (
                                  <button
                                    type="button"
                                    disabled={working || rewinding}
                                    onClick={() =>
                                      sessionId &&
                                      setEditing({
                                        sessionId,
                                        messageId: Number(msg.id),
                                        text: msg.content,
                                      })
                                    }
                                    className="p-1 rounded-control text-app-muted hover:text-app transition-colors"
                                  >
                                    {t('Edit')}
                                  </button>
                                )}
                                {thread?.projectId && projectExists && (
                                  <Tooltip content={t('Remember')}>
                                    <button
                                      type="button"
                                      aria-label={t('Remember')}
                                      className="p-1 rounded-control text-app-muted hover:text-app transition-colors"
                                      onClick={() =>
                                        setRememberMessage({
                                          id: msg.id,
                                          content: msg.content,
                                          sessionId: thread.id,
                                        })
                                      }
                                    >
                                      <BookmarkPlus className="w-3 h-3" />
                                    </button>
                                  </Tooltip>
                                )}
                              </>
                            }
                          >
                            {/* Attachments if any */}
                            {msg.attachments && msg.attachments.length > 0 && (
                              <div className="flex flex-wrap gap-1.5 mb-2">
                                {msg.attachments.map((att) =>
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
                                      <FileText className="w-3 h-3 text-app-accent" />
                                      <span>{att.name}</span>
                                    </div>
                                  ),
                                )}
                              </div>
                            )}

                            {editing?.sessionId === sessionId &&
                            editing.messageId === Number(msg.id) ? (
                              <InlineMessageEditor
                                value={editing.text}
                                onChange={(text) => setEditing({ ...editing, text })}
                                onCancel={() => setEditing(null)}
                                onSend={() => void editMessage()}
                                sendDisabled={!editing.text.trim() || working || rewinding}
                              />
                            ) : (
                              visibleFeedback(msg.content)
                            )}
                          </ChatMessage>
                        )
                      }

                      // Assistant message
                      const card = taskCards.byTask.get(msg.taskId ?? '')
                      const showCard = card?.anchorId === msg.id ? card : undefined
                      const visibleAnswer =
                        !showCard || showCard.showAnchorText
                          ? answerText(
                              showCard ? showCard.anchorText : msg.content,
                              msg.steps ?? [],
                            )
                          : ''
                      const copyText = showCard
                        ? visibleAnswer
                        : answerCopyText(msg.content, visibleAnswer)
                      return (
                        <ChatMessage
                          key={msg.id}
                          from="assistant"
                          data-turn-id={msg.turnId}
                          data-settled={msg.turnId ? msg.settled?.outcome : undefined}
                          time={<MessageTime at={msg.timestamp} />}
                          {...motionProps(entranceOf(msg.id))}
                          data-entered={entranceOf(msg.id)}
                          layout={false}
                          className="max-w-full w-full select-text"
                          actions={
                            <>
                              {visibleAnswer && (
                                <Tooltip content={t('Copy')}>
                                  <button
                                    type="button"
                                    onClick={() => void copyMessage(msg.id, copyText)}
                                    className="p-1 rounded-control text-app-muted hover:text-app transition-colors"
                                    aria-label={t('Copy')}
                                  >
                                    <IconSwap
                                      active={copiedMessageId === msg.id}
                                      on={<Check className="w-3 h-3" />}
                                      off={<Copy className="w-3 h-3" />}
                                    />
                                  </button>
                                </Tooltip>
                              )}
                              {thread?.projectId && projectExists && (
                                <Tooltip content={t('Remember')}>
                                  <button
                                    type="button"
                                    aria-label={t('Remember')}
                                    className="p-1 rounded-control text-app-muted hover:text-app transition-colors"
                                    onClick={() =>
                                      setRememberMessage({
                                        id: msg.id,
                                        content: msg.content,
                                        sessionId: thread.id,
                                      })
                                    }
                                  >
                                    <BookmarkPlus className="w-3 h-3" />
                                  </button>
                                </Tooltip>
                              )}
                            </>
                          }
                        >
                          {((msg.steps?.length ?? 0) > 0 || msg.workedMs !== undefined) && (
                            <div className="mb-3 whitespace-normal">
                              <TurnActivity
                                steps={msg.steps ?? []}
                                projectId={thread?.projectId}
                                projectPath={projectPath}
                                workedMs={msg.workedMs}
                                answerMissing={
                                  !visibleAnswer && (!showCard || showCard.showAnchorText)
                                }
                                failed={Boolean(msg.settled && msg.settled.outcome !== 'completed')}
                                fresh={entranceOf(msg.id) !== 'static'}
                              />
                            </div>
                          )}
                          {(msg.notices?.length ?? 0) > 0 && (
                            <ThreadThinking
                              active={false}
                              label=""
                              steps={[]}
                              notices={msg.notices}
                            />
                          )}
                          {visibleAnswer && (
                            <ThreadMarkdown text={visibleAnswer} streaming={false} />
                          )}
                          {msg.documents && msg.documents.length > 0 && thread && (
                            <div className="flex flex-wrap gap-2 mt-3">
                              {msg.documents.map((file) => (
                                <div
                                  key={file.path}
                                  className="flex items-center gap-3 p-3 rounded-control border border-app bg-app-bg"
                                >
                                  <FileText className="w-4 h-4 text-app-accent" />
                                  <div className="min-w-0">
                                    <div className="text-sm text-app truncate">{file.name}</div>
                                    <div className="text-xs text-app-muted">
                                      {file.size.toLocaleString(getLanguage())} B
                                    </div>
                                  </div>
                                  <Button
                                    size="compact"
                                    variant="secondary"
                                    onClick={() => {
                                      setDocumentError(null)
                                      void downloadChatDocument(
                                        thread.id,
                                        file.path,
                                        file.name,
                                      ).catch((error: unknown) => {
                                        setDocumentError(
                                          error instanceof Error ? error.message : String(error),
                                        )
                                      })
                                    }}
                                  >
                                    {t('Download')}
                                  </Button>
                                </div>
                              ))}
                            </div>
                          )}
                          {onOpenDev && turnOffersOpenDev(msg.steps) && (
                            <Button size="compact" variant="secondary" onClick={onOpenDev}>
                              {t('Open in Dev')}
                            </Button>
                          )}
                          {msg.changes && msg.turnId && thread && (
                            <TurnChanges
                              sessionId={thread.id}
                              projectId={thread.projectId ?? null}
                              turnId={msg.turnId}
                              changes={msg.changes}
                              disabled={working}
                              onChanged={() => onTurnSettledRef.current?.()}
                            />
                          )}
                          <StoppedResponse stopped={msg.stopped} />
                          {msg.sessionMessage && (
                            <SessionMessageCard
                              key={msg.sessionMessage.id}
                              message={msg.sessionMessage}
                            />
                          )}
                          {showCard && (
                            <TaskCard
                              codes={profile?.codes}
                              card={showCard}
                              activeRunId={tasks.find((task) => task.id === showCard.taskId)?.runId}
                              approvals={
                                approvals[
                                  tasks.find((task) => task.id === showCard.taskId)?.runId ?? ''
                                ] ?? []
                              }
                              projectId={thread?.projectId}
                              error={
                                taskActionErrors[showCard.taskId] ??
                                reportActionErrors[showCard.actionKey]
                              }
                              busy={Boolean(busyReportActions[showCard.actionKey])}
                              onApprove={() =>
                                void Promise.resolve(onApproveHeldTask?.(showCard.taskId)).catch(
                                  (error: unknown) =>
                                    setTaskActionErrors((prev) => ({
                                      ...prev,
                                      [showCard.taskId]:
                                        error instanceof Error ? error.message : String(error),
                                    })),
                                )
                              }
                              onReject={() =>
                                void Promise.resolve(onRejectHeldTask?.(showCard.taskId)).catch(
                                  (error: unknown) =>
                                    setTaskActionErrors((prev) => ({
                                      ...prev,
                                      [showCard.taskId]:
                                        error instanceof Error ? error.message : String(error),
                                    })),
                                )
                              }
                              onViewEvidence={(runId) =>
                                runReportAction(showCard.actionKey, () => onViewEvidence?.(runId))
                              }
                              onApply={() =>
                                runReportAction(showCard.actionKey, () =>
                                  onApplyTask?.(showCard.taskId),
                                )
                              }
                              onRetry={() =>
                                runReportAction(showCard.actionKey, () =>
                                  onRetryTask?.(showCard.taskId),
                                )
                              }
                              onCommit={(files) =>
                                runReportAction(showCard.actionKey, () =>
                                  onCommitRunTask?.(showCard.taskId, files),
                                )
                              }
                            />
                          )}
                        </ChatMessage>
                      )
                    })}
                  {working && !liveTurn?.settled && (
                    <div key={sessionId}>
                      <TurnActivity
                        projectId={thread?.projectId}
                        projectPath={projectPath}
                        steps={liveTurn?.steps ?? []}
                        live={{
                          elapsed: formatElapsed(
                            nowMs - (liveTurn ? parseDbTime(liveTurn.createdAt) : workStartedAt),
                          ),
                          hasLiveText: Boolean(liveAnswer.trim()),
                          textLength: liveAnswer.length,
                        }}
                      >
                        {liveAnswer && (
                          <ChatMessage
                            from="assistant"
                            {...motionProps(liveMode.current ?? 'static')}
                            data-entered={liveMode.current ?? 'static'}
                            layout={false}
                            className="max-w-full w-full select-text"
                          >
                            <ThreadMarkdown text={liveAnswer} streaming />
                          </ChatMessage>
                        )}
                      </TurnActivity>
                      {liveTurn?.steps.some(
                        (step) => step.notice && step.notice.kind !== 'no-response',
                      ) && (
                        <ThreadThinking
                          active={false}
                          label=""
                          steps={[]}
                          notices={liveTurn.steps.flatMap((step) =>
                            step.notice ? [step.notice] : [],
                          )}
                        />
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
            {sendError && (
              <div className="mx-auto max-w-3xl text-sm text-app-error" role="alert">
                {sendError}
                {sendNotice?.detail && (
                  <details className="mt-2 text-muted-foreground">
                    <summary className="cursor-pointer text-xs">{t('Details')}</summary>
                    <pre className="whitespace-pre-wrap break-words text-xs">
                      {sendNotice.detail}
                    </pre>
                  </details>
                )}
              </div>
            )}
          </div>

          {thread?.projectId && projectExists && (
            <ProjectGitNotice
              key={`${thread.projectId}:${sessionId}`}
              projectId={thread.projectId}
            />
          )}
          {/* Shared Composer (Nothing under composer: no status line) */}
          {documentError && (
            <div role="alert" className="px-3 text-sm text-app-muted">
              {documentError}
            </div>
          )}
          <div
            ref={composerRegionRef}
            data-composer-region
            data-permission-mode={thread?.projectId ? permissions?.mode : undefined}
            className="p-3 flex-shrink-0"
          >
            <div className="max-w-3xl lg:max-w-4xl mx-auto">
              <AgentComposer
                mode={mode}
                onSendMessage={handleSendFromComposer}
                hasProject={!!thread?.projectId}
                projectId={thread?.projectId ?? undefined}
                contextSessionId={sessionId}
                defaultModel={initialModel}
                defaultEffort={initialEffort}
                defaultCli={cliId}
                orchestratorLoading={
                  orchestrator === undefined || (!thread && defaultAgent === undefined)
                }
                busy={working || rewinding}
                onStop={stop.onStop}
                stopping={stop.stopping}
                onSlashCommand={onSlashCommand}
                onSelectionChange={(_cli, model) => setComposerModel(model)}
              />
            </div>
          </div>
        </div>
        {rememberMessage &&
          rememberMessage.sessionId === sessionId &&
          thread?.projectId &&
          sessionId && (
            <RememberDialog
              key={`${sessionId}:${rememberMessage.id}`}
              projectId={thread.projectId}
              sessionId={sessionId}
              messageId={rememberMessage.id}
              content={rememberMessage.content}
              onClose={() => setRememberMessage(null)}
            />
          )}
        {rewindFiles.dialog}
      </MotionConfig>
    </FileLinksScope>
  )
}
