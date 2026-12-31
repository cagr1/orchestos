import { msg, t } from './index'

/** Avisos del servidor que una persona puede provocar desde la interfaz. El detalle técnico no se traduce. */
export const SERVER_MESSAGES = [
  msg('Switch to master to update.'),
  msg('Could not compare with origin/master.'),
  msg('Local commits are absent from origin/master.'),
  msg('A chat turn is active.'),
  msg('Waiting for the task run to finish.'),
  msg('The dashboard is already updating.'),
  msg('The dashboard is up to date.'),
  msg('A graph run is already in progress'),
  msg('A lesson with this trigger already exists'),
  msg('A plan item cannot depend on itself'),
  msg('A response for this conversation is already being generated'),
  msg('Approval is resolved or belongs to another run'),
  msg('Audio too large'),
  msg('Binary file'),
  msg('Cannot delete a conversation with a response in progress'),
  msg('Chat session is busy'),
  msg('Chat session not found'),
  msg('Clone location must be an existing directory'),
  msg('Could not create destination folder'),
  msg('Dependencies would create a cycle'),
  msg('Destination folder already exists'),
  msg('Dictation engine or model missing'),
  msg('File exceeds 10 MB limit'),
  msg('File too large'),
  msg('Invalid Git URL'),
  msg('Lesson not found'),
  msg('No active task launch'),
  msg('No speech detected'),
  msg('PLAN.md not found for this project'),
  msg('Preserved worktree is unavailable'),
  msg('Preview is not open'),
  msg('Process not found'),
  msg('Project already has git commits'),
  msg('Project not found'),
  msg('Run did not succeed; nothing to undo'),
  msg('Run not found'),
  msg('Run was already undone'),
  msg('Skill already exists'),
  msg('Skill not found'),
  msg('Skill was rejected by registry review'),
  msg('Task has no failed work to apply'),
  msg('Task not found'),
  msg('tasks.yaml not found'),
  msg('Transcription failed'),
  msg('Transcription in progress'),
  msg('Unable to load chat models'),
  msg('Old versions'),
  msg('Cache'),
  msg('Sessions'),
  msg('Test projects'),
  msg('Missing folders'),
  msg('Images'),
  msg('Other'),
  msg('Nightly runs'),
  msg('OrchestOS leftovers'),
  msg('Auto-clean after {days} days'),
  msg('Bun not found'),
  msg('Install Bun.'),
  msg('Dependencies missing'),
  msg('Run {command}.'),
  msg('tasks.yaml missing'),
  msg('Run: orchestos task init'),
  msg('SQLite not initialized'),
  msg('Created automatically on first run.'),
  msg("OrchestOS can't tell how {cli} was installed ({path}). Update it the way you installed it."),
  msg('{cli} is retrying the request.'),
  msg('{cli} usage limit reached.'),
  msg('{cli} request rate limit reached.'),
  msg('{cli} authentication failed — sign in again.'),
  msg('{cli} could not reach the model — network connection failed.'),
  msg('{cli} model provider is overloaded.'),
  msg(
    "Model '{model}' is not available for {cli}; update the CLI or pick another model in Model routing.",
  ),
  msg(
    'The selected model is not available for {cli}; update the CLI or pick another model in Model routing.',
  ),
  msg('No response from {model} yet.'),
  msg('{cli} process exited before completing the response.'),
  msg('{cli} timed out waiting for {model}.'),
  msg('Codex usage limit reached — resets at {time}'),
  msg('Also editing this project: {title}'),
  msg('Escape recorded: {title} · Scenario added: {scenario}'),
  msg('Escape recorded: {title}'),
]

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const templates = SERVER_MESSAGES.filter((message) => message.includes('{')).map((message) => ({
  message,
  holes: [...message.matchAll(/\{(\w+)\}/g)].map(([, name]) => name),
  pattern: new RegExp(
    `^${message
      .split(/\{\w+\}/)
      .map(escaped)
      .join('(.+)')}$`,
  ),
}))

/** Traduce un aviso del servidor, también si ya trae los datos puestos; lo que no conoce sale igual. */
export function serverText(text: string): string {
  for (const { message, holes, pattern } of SERVER_MESSAGES.includes(text) ? [] : templates) {
    const match = pattern.exec(text)
    if (match) return t(message, Object.fromEntries(holes.map((name, i) => [name, match[i + 1]])))
  }
  return t(text)
}

export function serverError(error: unknown, status: number): string {
  return typeof error === 'string' && error
    ? serverText(error)
    : t('Request failed ({status})', { status: String(status) })
}
