import type { TurnPolicy } from '../agent-policy/turn-policy.ts'
import type { ToolchainProbe } from '../detect/roadmap-profile.ts'
import type { StackProfile } from '../generators/agents-md.ts'
import { RUN_READONLY_STEP_LABEL } from '../mcp/adapters.ts'
import { RUN_READONLY_TOOL, readonlyPrograms } from '../mcp/readonly.ts'
import { GET_TASK_STATUS_TOOL, LIST_TASKS_TOOL } from '../mcp/task-status.ts'
import checkResultText from '../prompts/chat/check-result.md' with { type: 'text' }
import cutText from '../prompts/chat/cut.md' with { type: 'text' }
import cutOutputText from '../prompts/chat/cut-output.md' with { type: 'text' }
import cutResponseText from '../prompts/chat/cut-response.md' with { type: 'text' }
import devText from '../prompts/chat/dev.md' with { type: 'text' }
import devDirectText from '../prompts/chat/dev-direct.md' with { type: 'text' }
import devOrchestratorText from '../prompts/chat/dev-orchestrator.md' with { type: 'text' }
import devOrchestratorResponseText from '../prompts/chat/dev-orchestrator-response.md' with {
  type: 'text',
}
import devResponseText from '../prompts/chat/dev-response.md' with { type: 'text' }
import documentsText from '../prompts/chat/documents.md' with { type: 'text' }
import documentsOfflineText from '../prompts/chat/documents-offline.md' with { type: 'text' }
import documentsOutputText from '../prompts/chat/documents-output.md' with { type: 'text' }
import documentsWebText from '../prompts/chat/documents-web.md' with { type: 'text' }
import interviewText from '../prompts/chat/interview.md' with { type: 'text' }
import interviewDirectEditText from '../prompts/chat/interview-direct-edit.md' with { type: 'text' }
import modelText from '../prompts/chat/model.md' with { type: 'text' }
import noDirectChangesText from '../prompts/chat/no-direct-changes.md' with { type: 'text' }
import noProjectText from '../prompts/chat/no-project.md' with { type: 'text' }
import noShellText from '../prompts/chat/no-shell.md' with { type: 'text' }
import previewTemplateText from '../prompts/chat/preview.md' with { type: 'text' }
import readToolsText from '../prompts/chat/read-tools.md' with { type: 'text' }
import readonlyShellText from '../prompts/chat/readonly-shell.md' with { type: 'text' }
import responseText from '../prompts/chat/response.md' with { type: 'text' }
import roleGeneralText from '../prompts/chat/role-general.md' with { type: 'text' }
import roleProjectText from '../prompts/chat/role-project.md' with { type: 'text' }
import sectionText from '../prompts/chat/section.md' with { type: 'text' }
import securityText from '../prompts/chat/security.md' with { type: 'text' }
import shellNetworkText from '../prompts/chat/shell-network.md' with { type: 'text' }
import shellOfflineText from '../prompts/chat/shell-offline.md' with { type: 'text' }
import shellTerminalText from '../prompts/chat/shell-terminal.md' with { type: 'text' }
import systemText from '../prompts/chat/system.md' with { type: 'text' }
import taskOnlyText from '../prompts/chat/task-only.md' with { type: 'text' }
import taskOutputText from '../prompts/chat/task-output.md' with { type: 'text' }
import taskResponseText from '../prompts/chat/task-response.md' with { type: 'text' }
import taskStatusText from '../prompts/chat/task-status.md' with { type: 'text' }
import taskStatusUnavailableText from '../prompts/chat/task-status-unavailable.md' with {
  type: 'text',
}
import terminalText from '../prompts/chat/terminal.md' with { type: 'text' }
import terminalNoShellText from '../prompts/chat/terminal-no-shell.md' with { type: 'text' }
import terminalReadonlyShellText from '../prompts/chat/terminal-readonly-shell.md' with {
  type: 'text',
}
import userProfileText from '../prompts/chat/user-profile.md' with { type: 'text' }
import verifyTemplateText from '../prompts/chat/verify.md' with { type: 'text' }
import verifyReadFilesText from '../prompts/chat/verify-read-files.md' with { type: 'text' }
import verifyReadonlyText from '../prompts/chat/verify-readonly.md' with { type: 'text' }
import webToolsText from '../prompts/chat/web-tools.md' with { type: 'text' }
import { render } from '../prompts/render.ts'
import previewIntermediate from '../prompts/shared/preview-intermediate.md' with { type: 'text' }
import taskFileChanges from '../prompts/shared/task-file-changes.md' with { type: 'text' }
import verifyFactsText from '../prompts/shared/verify-facts.md' with { type: 'text' }
import { type ChatSkill, chatSkillLine } from '../skills/announce.ts'
import { loadInstalledSkill } from '../skills/catalog.ts'

interface ChatPromptInput {
  cut?: boolean
  policy: TurnPolicy
  /** false = sesión sin proyecto; undefined se trata como true */
  hasProject?: boolean
  documentDirectory?: string
  userCodes?: boolean | null
  projectRoot?: string
  tasks?: Array<{
    id: string
    status: string
    description: string
    output?: string[]
    qa_verdict?: string | null
    retry_count?: number
  }>
  taskCounts?: Record<string, number>
  runs?: Array<{
    id: string
    task_id?: string | null
    status: string
    qa_verdict?: string | null
    model: string
    provider?: string
    usd_cost: number | null
    cost_breakdown_json?: string | null
    created_at?: string | null
  }>
  qaReasons?: Record<string, string | null>
  /** USO.96 — ISO del último run de cada tarea; una `failed*` sin actividad en 3 días pasa al contador. */
  taskLastActivity?: Record<string, string>
  memory?: Array<{ scope: string; topic_key: string; content: string }>
  sessions?: Array<{ id: string; title: string; agent: string; updatedAt: string }>
  lessons?: Array<{ id: string; trigger: string; action: string }>
  skills?: ChatSkill[]
  specs?: Array<{ id: string; status: string }>
  projectFiles?: string[]
  /** Lote en curso de `NEXT.md` (ya extraído y acotado); se trabaja en ese orden. */
  nextBatch?: string | null
  projectProfile?: StackProfile
  agent?: string
  modelLabel?: string
  autoTaskInstruction: string
  now?: Date
  timeZone?: string
  readTools?: string
  /** Herramientas MCP/API que este turno ofrece de verdad (`create_task`, `run_readonly`); el texto se deriva de ellas. */
  offeredTools?: string[]
  readonlyProbe?: ToolchainProbe
  rejectedTasks?: Array<{ id: string; description: string }>
}

/**
 * Tareas propuestas en la sesión que el usuario rechazó (se borran): mensaje con `task_id`, ese id ya no
 * está en tasks.yaml y no hay un reporte posterior de la misma tarea (misma regla que App.tsx `taskDeleted`).
 */
export function rejectedSessionTasks(
  messages: Array<{ id: number; task_id: string | null; content: string; taskReport?: unknown }>,
  existingTaskIds: Iterable<string>,
): Array<{ id: string; description: string }> {
  const existing = new Set(existingTaskIds)
  const out = new Map<string, string>()
  for (const row of messages) {
    if (!row.task_id || row.taskReport || existing.has(row.task_id)) continue
    const taskId = row.task_id
    const hasLaterReport = messages.some(
      (other) => other.task_id === taskId && other.taskReport && other.id > row.id,
    )
    if (hasLaterReport) continue
    out.delete(taskId)
    out.set(taskId, row.content)
  }
  return [...out].map(([id, description]) => ({ id, description }))
}

export function chatProjectContext(profile: StackProfile): string {
  const stack = [
    profile.manifest.runtime !== 'unknown' && profile.manifest.runtime !== 'none'
      ? profile.manifest.runtime
      : '',
    profile.manifest.framework !== 'unknown' && profile.manifest.framework !== 'none'
      ? profile.manifest.framework
      : '',
    profile.languages
      .slice(0, 3)
      .filter((language) => language.lang !== 'unknown' && language.lang !== 'none')
      .map((language) => `${language.lang} ${language.pct}%`)
      .join(', '),
  ].filter(Boolean)
  const lines: string[] = []
  if (stack.length) lines.push(`Stack: ${stack.join(' · ')}`)
  if (profile.commands.length) lines.push(`Commands: ${profile.commands.join(', ')}`)

  const conventions: string[] = []
  if (profile.conventions.prettier)
    conventions.push('Prettier configured — match existing formatting')
  if (profile.conventions.eslint) conventions.push('ESLint configured — no new lint errors')
  if (profile.conventions.editorconfig)
    conventions.push('EditorConfig present — respect indent and charset')
  if (profile.conventions.tsconfig?.strict) conventions.push('TypeScript strict mode enabled')
  if (profile.conventions.tsconfig?.target)
    conventions.push(`TS target: ${profile.conventions.tsconfig.target}`)
  if (conventions.length) lines.push(`Conventions: ${conventions.join('; ')}`)
  return lines.join('\n')
}

export function displayRunModel(model: string, provider: string): string {
  const agent = provider.replace(/^role:/, '')
  let value = model.replace(/ via .*? CLI/, '').replace(/ \(effort: .*?\)/, '')
  if (value.endsWith(' (cli default model)') || value === 'unknown') value = `${agent} default`
  if (value.startsWith(`${agent} · `)) return value
  return `${agent} · ${value}`
}

function localDate(date: Date, timeZone: string, includeSeconds = false): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    ...(includeSeconds ? { second: '2-digit' } : {}),
    hourCycle: 'h23',
  }).formatToParts(date)
  const v = Object.fromEntries(parts.map((p) => [p.type, p.value]))
  return `${v.year}-${v.month}-${v.day} ${v.hour}:${v.minute}${includeSeconds ? `:${v.second}` : ''}`
}

function zoneOffset(date: Date, timeZone: string): string {
  const local = localDate(date, timeZone, true)
  const asUtc = Date.UTC(
    Number(local.slice(0, 4)),
    Number(local.slice(5, 7)) - 1,
    Number(local.slice(8, 10)),
    Number(local.slice(11, 13)),
    Number(local.slice(14, 16)),
    Number(local.slice(17, 19)),
  )
  const minutes = Math.round((asUtc - date.getTime()) / 60000)
  return `UTC${minutes < 0 ? '-' : '+'}${String(Math.floor(Math.abs(minutes) / 60)).padStart(2, '0')}:${String(Math.abs(minutes) % 60).padStart(2, '0')}`
}

const STALE_FAILED_MS = 3 * 24 * 60 * 60 * 1000

function prompt(template: string, vars: Record<string, string> = {}): string {
  return render(template.replace(/\r?\n$/, ''), vars)
}

export function buildChatSystemPrompt(input: ChatPromptInput): string {
  const now = input.now ?? new Date()
  const tz = input.timeZone ?? 'UTC'
  const noProject = input.hasProject === false
  const canEdit = input.policy.editFiles && !input.cut && !noProject && !input.documentDirectory
  const taskTool = !input.cut && !!input.offeredTools?.includes('create_task')
  const compactStatus =
    !input.cut &&
    input.offeredTools?.includes(LIST_TASKS_TOOL) &&
    input.offeredTools.includes(GET_TASK_STATUS_TOOL)
  const cliAgent = input.agent === 'claude' || input.agent === 'codex'
  const toolPrefix = cliAgent ? 'mcp__orchestos__' : ''
  const lines: string[] = []
  const toolLines: string[] = []
  if (input.tasks) {
    const staleBefore = now.getTime() - STALE_FAILED_MS
    const isOld = (t: { id: string; status: string }) => {
      if (t.status !== 'failed' && t.status !== 'failed_permanent') return false
      const at = Date.parse(input.taskLastActivity?.[t.id] ?? '')
      return !Number.isFinite(at) || at < staleBefore
    }
    const older = input.tasks.filter(isOld).length
    const tasks = input.tasks
      .filter((t) => t.status !== 'done' && !isOld(t))
      .concat(input.tasks.filter((t) => t.status === 'done').slice(compactStatus ? -1 : -5))
    const counts = input.taskCounts ?? {}
    const shown =
      tasks.length < input.tasks.length ? `; showing ${tasks.length} of ${input.tasks.length}` : ''
    lines.push(
      `Tasks (${input.tasks.length} total — ${counts.pending ?? 0} pending, ${counts.running ?? 0} running, ${counts.done ?? 0} done, ${counts.failed ?? 0} failed${shown}):`,
    )
    for (const t of tasks) {
      const desc = t.description.split(/\r?\n/, 1)[0] ?? ''
      const clipped = desc.length > 80 ? `${desc.slice(0, 79).trimEnd()}…` : desc
      const taskIndex = input.tasks.indexOf(t)
      const normalizedDescription = desc.trim().toLowerCase().replace(/\s+/g, ' ')
      const duplicate = input.tasks.slice(0, taskIndex).find((previous) => {
        const previousDescription = (previous.description.split(/\r?\n/, 1)[0] ?? '')
          .trim()
          .toLowerCase()
          .replace(/\s+/g, ' ')
        return previousDescription === normalizedDescription
      })
      const duplicateLabel = duplicate ? ` [duplicate of ${duplicate.id}]` : ''
      const outputs = t.output?.length
        ? ` → ${t.output.slice(0, 3).join(', ')}${t.output.length > 3 ? `, +${t.output.length - 3} more` : ''}`
        : ''
      // A done task keeps the judge's `fail` as notes, not as a failure.
      const noted = t.status === 'done' && t.qa_verdict === 'fail'
      const qa = t.qa_verdict ? ` [qa:${noted ? 'notes' : t.qa_verdict}]` : ''
      const retries = t.retry_count ? ` [retries:${t.retry_count}]` : ''
      const reason =
        t.qa_verdict === 'fail' && input.qaReasons?.[t.id]
          ? ` — qa: ${input.qaReasons[t.id]!.slice(0, 120)}`
          : ''
      lines.push(
        `  - ${t.id} [${t.status}]${qa}${retries}: ${clipped}${outputs}${duplicateLabel}${reason}`,
      )
    }
    if (older) lines.push(`  +${older} older (failed/stuck) — use list_tasks`)
    if (!compactStatus && input.tasks.length > 0)
      lines.push('Read tasks.yaml for full task descriptions.')
  }
  if (input.rejectedTasks?.length) {
    lines.push('\nRejected by the user (deleted, nothing was run):')
    for (const t of input.rejectedTasks.slice(-5)) {
      const desc = (t.description.split(/\r?\n/, 1)[0] ?? '').trim()
      lines.push(`  - ${t.id}: ${desc.length > 80 ? `${desc.slice(0, 79).trimEnd()}…` : desc}`)
    }
    if (taskTool && !canEdit)
      lines.push(
        'A new user message that requests the same change again IS a new request: call create_task again right away. Do not ask the user to resend it.',
      )
  }
  const latestRun = input.runs?.[0]
  if (input.runs && latestRun) {
    const unknown = input.runs.filter(
      (r) => r.usd_cost == null || /"source"\s*:\s*"unknown"/.test(r.cost_breakdown_json ?? ''),
    ).length
    const total = input.runs.reduce(
      (sum, r) =>
        sum +
        (r.usd_cost == null || /"source"\s*:\s*"unknown"/.test(r.cost_breakdown_json ?? '')
          ? 0
          : Number(r.usd_cost)),
      0,
    )
    const heading = `\nRecent runs (last ${input.runs.length}, total cost $${total.toFixed(4)}${unknown ? ` (partial: ${unknown} runs without price)` : ''}):`
    const formatRun = (r: NonNullable<ChatPromptInput['runs']>[number]) => {
      const qa = r.qa_verdict ? ` qa:${r.qa_verdict}` : ''
      const costUnknown =
        r.usd_cost == null || /"source"\s*:\s*"unknown"/.test(r.cost_breakdown_json ?? '')
      const date = r.created_at ? localDate(new Date(r.created_at), tz) : 'unknown time'
      return `${r.task_id || r.id} | ${r.status}${qa} | ${displayRunModel(r.model, r.provider ?? input.agent ?? 'api')} | ${costUnknown ? 'n/a' : `$${Number(r.usd_cost).toFixed(4)}`} | ${date} (${tz})`
    }
    if (compactStatus)
      lines.push(
        `${heading} Latest: ${formatRun(latestRun)}. For details call \`${toolPrefix}get_task_status\` with {"recent_runs":true}.`,
      )
    else lines.push(heading, ...input.runs.map((run) => `  - ${formatRun(run)}`))
  }
  if (input.projectFiles?.length)
    lines.push(
      `\nProject docs (read them with your tools when relevant): ${input.projectFiles.join(', ')}`,
    )
  if (input.nextBatch)
    lines.push(
      '\n## Batch in progress (NEXT.md)',
      'Left by the last wrap-up. Unless the user asks for something else, do the Next action without asking which item to take; pending decisions stay with the user.',
      // Indentado: para `contextDelta` y el hash el lote es una sola sección, sin encabezados ni líneas `Now:` propias.
      input.nextBatch.replace(/^/gm, '  '),
    )
  if (input.memory?.length) {
    const compactMemory =
      !input.cut && input.memory.length > 3 && input.offeredTools?.includes('search_memory')
    const hint = compactMemory
      ? ` Use \`${toolPrefix}search_memory\` with a topic key or query.`
      : ''
    lines.push(`\nMemory (${input.memory.length} entries):${hint}`)
    for (const m of input.memory)
      lines.push(
        `  - [${m.scope}] ${m.topic_key}${compactMemory ? '' : `: ${m.content.slice(0, 120)}`}`,
      )
  }
  if (input.lessons?.length) {
    lines.push('\n## Lessons', 'Lessons learned in this project. Apply them when they fit.')
    for (const lesson of input.lessons) lines.push(`- When ${lesson.trigger}: ${lesson.action}`)
  }
  if (input.skills?.length && !input.cut) {
    lines.push(
      '\n## Skills',
      'When one fits the request, read its file before acting and follow it.',
    )
    lines.push(...input.skills.map(chatSkillLine))
  }
  if (input.offeredTools?.includes('open_in_dev'))
    toolLines.push(
      'When the user asks to create or modify project files, call `open_in_dev` to offer the button to switch to Dev.',
    )
  if (input.offeredTools?.includes('message_session')) {
    toolLines.push('Sessions in this project (other than this one):')
    for (const session of (input.sessions ?? []).slice(0, 8))
      toolLines.push(
        `  - ${session.id} | ${session.title.slice(0, 60)} | ${session.agent} | ${localDate(new Date(session.updatedAt), tz)}`,
      )
  }
  if (input.offeredTools?.includes('check_result'))
    toolLines.push(
      prompt(checkResultText, {
        tool: input.agent ? 'mcp__orchestos__check_result' : 'check_result',
      }),
    )
  if (input.specs?.length) {
    lines.push(`\nSpecs (${input.specs.length}):`)
    for (const s of input.specs) lines.push(`  - ${s.id} [${s.status}]`)
  }
  const { policy } = input
  const claudeFileTools = policy.claudeTools.length > 0
  let toolText: string
  if (input.cut) {
    toolText = prompt(cutText)
  } else if (input.documentDirectory && policy.editFiles) {
    toolText = prompt(documentsText, {
      directory: input.documentDirectory,
      web: policy.webTools ? `${prompt(documentsWebText)} ` : '',
      shell:
        policy.shell === 'none'
          ? ` ${prompt(noShellText)}`
          : policy.commandNetwork
            ? ''
            : ` ${prompt(documentsOfflineText)}`,
    })
  } else if (canEdit) {
    const shell =
      policy.shell === 'own'
        ? policy.commandNetwork
          ? shellNetworkText
          : shellOfflineText
        : shellTerminalText
    // Write access is a permission, not a role: with create_task offered the orchestrator delegates (VER.7).
    toolText = prompt(devText, {
      role: prompt(taskTool ? devOrchestratorText : devDirectText),
      shell: prompt(shell),
      webTools: policy.webTools
        ? ` ${prompt(webToolsText, { tools: claudeFileTools ? 'WebFetch and WebSearch' : 'web search' })}`
        : '',
    })
  } else if (input.offeredTools?.includes('run_in_terminal')) {
    const shell =
      policy.shell === 'readonly'
        ? ` ${prompt(terminalReadonlyShellText)}`
        : claudeFileTools && policy.shell === 'none'
          ? ` ${prompt(terminalNoShellText)}`
          : ''
    toolText = prompt(terminalText, { shell })
  } else if (claudeFileTools) {
    toolText = prompt(readToolsText, {
      readTools: input.readTools ?? 'Read, Glob, Grep',
      shell: prompt(noShellText),
    })
  } else if (policy.shell === 'readonly') {
    toolText = prompt(readonlyShellText)
  } else {
    toolText = prompt(noProject ? noProjectText : taskTool ? taskOnlyText : noDirectChangesText)
  }

  const programs = input.offeredTools?.includes(RUN_READONLY_TOOL)
    ? readonlyPrograms(input.readonlyProbe)
    : []
  const readonlyExample = programs.includes('rg')
    ? '["rg","-n","-A","18","pattern","path"]'
    : '["git","grep","-n","pattern"]'
  const verifyText =
    !input.cut && input.offeredTools?.includes(RUN_READONLY_TOOL)
      ? ' ' +
        prompt(verifyTemplateText, {
          verifyFacts: prompt(verifyFactsText),
          tool: cliAgent ? RUN_READONLY_STEP_LABEL : RUN_READONLY_TOOL,
          programs: programs.filter((program) => program !== 'git').join(', '),
          shell: canEdit ? '' : `${prompt(verifyReadonlyText, { programs: programs.join(', ') })} `,
          example: readonlyExample,
          reading:
            claudeFileTools || policy.shell !== 'none' ? ` ${prompt(verifyReadFilesText)}` : '',
        })
      : ''
  const previewText = input.offeredTools?.includes('preview_screenshot')
    ? ` ${prompt(
        input.offeredTools.includes('preview_scroll') ? previewIntermediate : previewTemplateText,
        { tool: `${toolPrefix}preview_screenshot` },
      )}`
    : ''
  const responseGuidance = input.cut
    ? prompt(cutResponseText)
    : canEdit
      ? prompt(taskTool ? devOrchestratorResponseText : devResponseText)
      : prompt(responseText, {
          suffix: taskTool
            ? `; ${prompt(taskResponseText, { fileChanges: prompt(taskFileChanges) })}`
            : '.',
        })
  const taskStatusGuidance = input.offeredTools?.includes('list_tasks')
    ? prompt(taskStatusText, {
        listTasks: `${toolPrefix}list_tasks`,
        getTaskStatus: `${toolPrefix}get_task_status`,
      })
    : prompt(taskStatusUnavailableText)
  const role = noProject
    ? prompt(roleGeneralText)
    : prompt(roleProjectText, {
        memory: input.memory?.length ? ', memory' : '',
        specs: input.specs?.length ? ', specs' : '',
        taskStatus: taskStatusGuidance,
      })
  const model = input.modelLabel ? `\n\n${prompt(modelText, { model: input.modelLabel })}` : ''
  const projectContext = input.projectProfile ? chatProjectContext(input.projectProfile) : ''
  const project = projectContext
    ? `\n\n${prompt(sectionText, { title: 'Project context', body: projectContext })}`
    : ''
  let userProfile = ''
  if (input.userCodes === false) {
    const grilling = loadInstalledSkill('grilling', input.projectRoot)
    const interview = taskTool
      ? ' ' +
        prompt(interviewText, {
          edit: canEdit && !taskTool ? ` ${prompt(interviewDirectEditText)}` : '',
          skill: grilling ? `\n\n${grilling.instructions}` : '',
        })
      : ''
    userProfile =
      '\n\n' +
      prompt(sectionText, {
        title: 'User profile',
        body: prompt(userProfileText, { interview }),
      })
  }
  const outputLocation = input.cut
    ? prompt(cutOutputText)
    : input.documentDirectory && policy.editFiles
      ? prompt(documentsOutputText, { directory: input.documentDirectory })
      : taskTool
        ? prompt(taskOutputText)
        : ''
  const hasProjectState = !!(
    input.tasks ||
    input.rejectedTasks?.length ||
    input.runs?.length ||
    input.projectFiles?.length ||
    input.nextBatch ||
    input.memory?.length ||
    input.specs?.length
  )
  const projectState = hasProjectState
    ? `\n\n${prompt(sectionText, { title: 'Project state', body: lines.join('\n') })}`
    : lines.length
      ? `\n${lines.join('\n')}`
      : ''
  const toolInstructions = toolLines.length ? `\n${toolLines.join('\n')}` : ''
  return prompt(systemText, {
    role,
    model,
    now: localDate(now, tz, true),
    zone: tz,
    offset: zoneOffset(now, tz),
    security: prompt(securityText),
    tools: toolText,
    verify: verifyText,
    preview: previewText,
    response: responseGuidance,
    output: outputLocation ? `${outputLocation}\n\n` : '',
    taskInstruction: input.cut || canEdit ? '' : input.autoTaskInstruction,
    toolInstructions,
    projectState,
    project,
    userProfile,
  })
}
