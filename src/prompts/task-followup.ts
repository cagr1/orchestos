import type { ChatFollowup } from '../db/chat-followups.ts'
import { redactSensitive } from '../security/secrets.ts'
import { untrustedContent } from '../security/untrusted-content.ts'

export function taskFollowupPrompt(
  event: ChatFollowup,
  runningNext: string[],
  stopped?: { user_only?: boolean },
): string {
  const chain = runningNext.map(
    (id) => `Task ${JSON.stringify(id)} is already running; do not call run_task for it.`,
  )
  return [
    'OrchestOS task event. Explain in plain language what happened.',
    'This event is not written by the user: reply in the language the user has used in this conversation.',
    'If you can continue on your own under the existing permissions, do so: retry the task, repair a verification command, or move to the next task.',
    'Preserve the user’s intent when changing how you carry out the request. If you cannot decide, ask one question.',
    ...(stopped ? repeatedStop(event.task_id, stopped.user_only) : []),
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

function repeatedStop(taskId: string, userOnly?: boolean): string[] {
  if (userOnly)
    return [
      `Task ${JSON.stringify(taskId)} stopped again after a new method. Do not call run_task for it; ask the user one question.`,
    ]
  return [
    `Task ${JSON.stringify(taskId)} stopped after repeated rejections for the same reason.`,
    'Before relaunching, find out whether the method can work at all: a tool that cannot do it, an impossible criterion or the environment.',
    'Relaunch with run_task passing cause and a different new_method. If a criterion is wrong, correct it without lowering what the user asked for.',
  ]
}
