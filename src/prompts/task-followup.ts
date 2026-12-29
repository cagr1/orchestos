import type { ChatFollowup } from '../db/chat-followups.ts'
import { redactSensitive } from '../security/secrets.ts'
import { untrustedContent } from '../security/untrusted-content.ts'

export function taskFollowupPrompt(
  event: ChatFollowup,
  runningNext: string[],
  stopped?: { user_only?: boolean; judge?: true },
  notes: DoneNotes = {},
): string {
  const chain = runningNext.map(
    (id) => `Task ${JSON.stringify(id)} is already running; do not call run_task for it.`,
  )
  return [
    'OrchestOS task event. Explain in plain language what happened.',
    'This event is not written by the user: reply in the language the user has used in this conversation.',
    'If you can continue on your own under the existing permissions, do so: retry the task, repair a verification command, or move to the next task.',
    'Preserve the user’s intent when changing how you carry out the request. If you cannot decide, ask one question.',
    ...(stopped ? repeatedStop(event.task_id, stopped) : []),
    ...doneNotes(notes),
    ...chain,
    untrustedContent(
      'task-event',
      redactSensitive(
        [
          `Task: ${event.task_id}`,
          `Outcome: ${event.outcome}`,
          `Reason: ${event.reason ?? 'None recorded'}`,
          event.evidence,
        ].join('\n'),
      ),
    ),
  ].join('\n')
}

/** Kinds of note a finished task carries, read from its run and never from the event's text. */
export interface DoneNotes {
  design?: boolean
  objective?: boolean
}

function doneNotes(notes: DoneNotes): string[] {
  return [
    ...(notes.design
      ? [
          'The task is done with design notes, which the user decides: list them in plain language and ask which ones they want changed. Do not relaunch on your own.',
        ]
      : []),
    ...(notes.objective
      ? ['The task is done with an objective note: propose the next step in one sentence.']
      : []),
  ]
}

function repeatedStop(taskId: string, stopped: { user_only?: boolean; judge?: true }): string[] {
  if (stopped.user_only)
    return [
      `Task ${JSON.stringify(taskId)} stopped again after a new method. Do not call run_task for it; ask the user one question.`,
    ]
  if (stopped.judge)
    return [
      `Task ${JSON.stringify(taskId)} stopped: the reviewer still sees a serious problem (access, secrets, personal data, payments or data loss).`,
      'If a test can show it, relaunch with run_task passing cause and a new_method that first writes that failing test and then fixes only that. If not, ask the user one question.',
      'Accepting the work as it is (run_task with accept_work true and cause) is the user’s decision: only after they say so.',
      'Do not redo the whole task or lower what the user asked for.',
    ]
  return [
    `Task ${JSON.stringify(taskId)} stopped after repeated rejections for the same reason.`,
    'Before relaunching, find out whether the method can work at all: a tool that cannot do it, an impossible criterion or the environment.',
    'Relaunch with run_task passing cause and a different new_method. If a criterion is wrong, correct it without lowering what the user asked for.',
  ]
}
