import { parseJson, z } from '../boundary/index.ts'
import {
  type ChatFollowup,
  chatFollowupRecoveryCount,
  isChatFollowupPending,
  listPendingChatFollowups,
  markChatFollowup,
  recordChatFollowupError,
} from '../db/chat-followups.ts'
import { appendTaskReport, getChatSession, listChatMessages } from '../db/chat-sessions.ts'
import { getActiveTurn, getTurnByRequestKey } from '../db/chat-turns.ts'
import { getRun } from '../db/runs.ts'
import { db } from '../db/sqlite.ts'
import { latestTaskLaunch } from '../db/task-launches.ts'
import { getTaskRunWatch } from '../db/task-run-watch.ts'
import { type DoneNotes, taskFollowupPrompt } from '../prompts/task-followup.ts'
import { stoppedState } from '../run/repetition.ts'
import { redactSensitive } from '../security/secrets.ts'
import { loadTasks, tasksExist } from '../tasks/loader.ts'

type ChatHandler = typeof import('./handlers/chat.ts').handleApiChat

const responseSchema = z.object({
  claim: z.string().optional(),
  turnId: z.string().optional(),
  error: z.string().optional(),
})

function currentTasks(event: ChatFollowup) {
  if (!tasksExist(event.root)) return null
  const tasks = loadTasks(event.root).tasks
  const task = tasks.find(({ id }) => id === event.task_id)
  const watched = getTaskRunWatch(event.root, event.task_id)
  const latest = latestTaskLaunch(event.root, event.task_id)
  if (
    task?.status !== event.task_status ||
    (watched && watched.launch_id !== event.launch_id) ||
    (latest && latest.id !== event.launch_id)
  )
    return null
  return tasks
}

const NotedCriteria = z.array(
  z.object({ pass: z.boolean().optional(), design: z.boolean().optional() }),
)

function doneNotesOf(task: { status: string; run_id?: string } | undefined): DoneNotes {
  const run = task?.status === 'done' && task.run_id ? getRun(task.run_id) : null
  if (run?.status !== 'done' || run.qa_verdict !== 'fail') return {}
  const stored = parseJson(NotedCriteria, run.qa_criteria_json ?? '[]')
  const failed = stored.ok ? stored.data.filter(({ pass }) => pass === false) : []
  return {
    design: failed.some(({ design }) => design),
    // A gate can object without failing any criterion.
    objective: !failed.length || failed.some(({ design }) => !design),
  }
}

export function createChatFollowupDispatcher(chat: ChatHandler, port = 80) {
  const delivering = new Set<string>()

  async function deliver(event: ChatFollowup) {
    const session = getChatSession(event.session_id)
    if (!session || session.project_id !== event.project_id || session.archived_at) {
      markChatFollowup(event.id, 'skipped', 'session-unavailable')
      return
    }
    const requestKey = `followup:${event.id}:${event.attempts}`
    const existing = getTurnByRequestKey(session.id, requestKey)
    if (existing?.status === 'failed') throw new Error(existing.error ?? 'follow-up turn failed')
    if (existing && existing.status !== 'pending' && existing.status !== 'interrupted') {
      markChatFollowup(event.id, 'delivered', null, existing.id)
      return
    }

    const tasks = currentTasks(event)
    if (!tasks) {
      markChatFollowup(event.id, 'skipped', 'stale-result')
      return
    }

    if (event.outcome !== 'completed' && chatFollowupRecoveryCount(event) >= 2) {
      db.transaction(() => {
        if (markChatFollowup(event.id, 'skipped', 'recovery-limit')) {
          const reason = redactSensitive(event.reason ?? event.outcome).replace(/\s+/g, ' ')
          appendTaskReport(
            session.id,
            event.task_id,
            `La tarea \`${event.task_id}\` sigue ${event.task_status}: ${reason}. Dejé de reintentar solo.`,
          )
        }
      }).immediate()
      return
    }

    const runningNext = tasks
      .filter(
        (task) =>
          task.depends_on?.includes(event.task_id) &&
          getTaskRunWatch(event.root, task.id)?.session_id === session.id,
      )
      .map(({ id }) => id)
    const last = listChatMessages(session.id).findLast(
      (row) => row.role === 'assistant' && row.model && row.agent,
    )
    const model = last?.model?.replace(/\s+via\s+.+$/i, '').replace(/\s*\(effort: [^)]+\)/i, '')
    const response = await chat(
      // The turn's tools reach the dashboard through this port.
      new Request(`http://127.0.0.1:${port}/api/chat`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...(event.project_id ? { 'x-orchestos-project-id': event.project_id } : {}),
        },
        body: JSON.stringify({
          sessionId: session.id,
          requestKey,
          ...(last ? { agent: last.agent ?? session.agent, model } : {}),
          // A task result carries no grant to edit files in a new turn.
          approvalMode: 'supervised',
          message:
            existing?.user_content ??
            taskFollowupPrompt(
              event,
              runningNext,
              stoppedState(tasks.find(({ id }) => id === event.task_id)),
              doneNotesOf(tasks.find(({ id }) => id === event.task_id)),
            ),
        }),
      }),
      undefined,
      {
        origin: 'task-event',
        taskApprovalMode:
          tasks.find(({ id }) => id === event.task_id)?.approvalMode ?? 'supervised',
        isCurrent: () =>
          isChatFollowupPending(event.id) &&
          currentTasks(event) !== null &&
          !getChatSession(event.session_id)?.archived_at,
      },
    )
    const parsed = parseJson(responseSchema, await response.text())
    if (!parsed.ok) throw new Error(parsed.error)
    const result = parsed.data
    if (result.claim === 'session-busy' || result.claim === 'duplicate-pending') return
    if (result.claim === 'stale-result') {
      markChatFollowup(event.id, 'skipped', 'stale-result')
      return
    }
    if (response.ok || result.claim === 'duplicate-result') {
      markChatFollowup(event.id, 'delivered', null, result.turnId ?? null)
      return
    }
    throw new Error(result.error ?? `HTTP ${response.status}`)
  }

  return async function drainChatFollowups(): Promise<void> {
    await Promise.all(
      listPendingChatFollowups().map(async (event) => {
        if (delivering.has(event.session_id) || getActiveTurn(event.session_id)) return
        delivering.add(event.session_id)
        try {
          await deliver(event)
        } catch (error) {
          const detail = redactSensitive(error instanceof Error ? error.message : String(error))
          console.error(`[chat-followup ${event.id}] ${detail}`)
          recordChatFollowupError(event.id, detail)
        } finally {
          delivering.delete(event.session_id)
        }
      }),
    )
  }
}

let drain: ReturnType<typeof createChatFollowupDispatcher> | null = null

export function startChatFollowups(chat: ChatHandler, port: number): () => void {
  const dispatcher = createChatFollowupDispatcher(chat, port)
  drain = dispatcher
  return () => {
    if (drain === dispatcher) drain = null
  }
}

export function scheduleChatFollowups(): void {
  if (!drain) return
  queueMicrotask(() => {
    void drain?.().catch((error) => console.error('Could not drain chat followups', error))
  })
}
