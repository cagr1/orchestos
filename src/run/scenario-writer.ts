import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { parseJson, z } from '../boundary/index.ts'
import { orchestosDir } from '../config/orchestos-home.ts'
import type { RoleAssignment } from '../config/schema.ts'
import { scenariosSystemText, scenariosUserText } from '../prompts/run-text.ts'
import type { ProviderClient } from '../providers/index.ts'
import { redactSensitive } from '../security/secrets.ts'
import type { Task } from '../tasks/schema.ts'
import { parseScenarios, type Scenario, scenarioListSchema } from '../verify/scenarios.ts'
import { verifyTaskDir } from '../verify/shots.ts'
import { detectWeb } from '../verify/web.ts'
import { retryIfCliMissing } from './executors/cli-discovery.ts'

const ROLE_TIMEOUT_MS = 5 * 60_000
/** Lo que se espera al rol cuando el ejecutor ya terminó. */
const WAIT_MS = 60_000

const usageSchema = z.object({
  model: z.string(),
  inputTokens: z.number(),
  outputTokens: z.number(),
  usd: z.number().optional(),
})
type Usage = z.infer<typeof usageSchema>

const storedSchema = z.object({
  request: z.string(),
  scenarios: scenarioListSchema,
  /** Gasto que ninguna corrida ha registrado todavía. */
  usage: usageSchema.optional(),
})
type Stored = z.infer<typeof storedSchema>

type ScenarioTask = Pick<Task, 'id' | 'description' | 'user_request' | 'output'>

interface Taken {
  scenarios: Scenario[]
  usage?: Usage
  error?: string
}

export interface TaskScenarios {
  take(): Promise<Taken>
}

/** Solo un Revisor asignado y distinto del ejecutor: quien hace el trabajo no escribe con qué se le juzga. */
export function writesScenarios(
  task: Pick<Task, 'output'>,
  root: string,
  reviewer: RoleAssignment | undefined,
  executor: { agent: string; model: string },
): boolean {
  if (!reviewer) return false
  if (reviewer.agent === executor.agent && reviewer.model === executor.model) return false
  return task.output.some((path) => /\.html$/i.test(path)) || detectWeb(root).kind !== 'none'
}

export function taskScenariosPath(projectId: string, taskId: string): string {
  return join(
    orchestosDir(),
    'scenarios',
    verifyTaskDir(projectId),
    `${verifyTaskDir(taskId)}.json`,
  )
}

const flat = (value: string) => value.normalize('NFC').replace(/\s+/g, ' ').toLowerCase()

/** Una frase: con un bloque entero del pedido como cita, cualquier texto quedaría dentro. */
const MAX_QUOTE = 160

/** La cita tiene que unir el botón con su efecto: si falta uno de los dos, el rol adivina a dónde lleva. */
export function quoteLinksEffect({ quote, steps }: Scenario): boolean {
  const cited = flat(quote).trim()
  if (cited.length > MAX_QUOTE) return false
  const says = (value: string | undefined) =>
    value === undefined || cited.includes(flat(value).trim())
  return steps.every((step, index) => {
    if (step.action === 'click')
      return steps[index + 1]?.action !== 'expect' || says('text' in step ? step.text : step.name)
    if (step.action !== 'expect') return true
    return says('text' in step ? step.text : 'name' in step ? step.name : undefined)
  })
}

function readStored(path: string, request: string): Stored | null {
  try {
    const parsed = parseJson(storedSchema, readFileSync(path, 'utf8'))
    return parsed.ok && parsed.data.request === request ? parsed.data : null
  } catch {
    return null
  }
}

function store(path: string, entry: Stored): void {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, JSON.stringify(entry), { mode: 0o600 })
}

/** Pide los escenarios sin esperar; `take` los recoge. Un reintento reutiliza los del mismo pedido. */
export function requestScenarios({
  projectId,
  task,
  client,
  storedOnly = false,
  waitMs = WAIT_MS,
}: {
  projectId: string
  task: ScenarioTask
  client(cwd: string, timeoutMs: number): { model: string; provider: ProviderClient }
  storedOnly?: boolean
  waitMs?: number
}): TaskScenarios {
  const path = taskScenariosPath(projectId, task.id)
  const request = [task.user_request, task.description].filter(Boolean).join('\n\n')
  const files = task.output.map((file) => `/${file}`).join('\n')
  const key = createHash('sha256').update(`${request}\0${files}`).digest('hex')

  const write = async (): Promise<string | undefined> => {
    // Carpeta vacía: el rol escribe solo con el pedido, sin ver el proyecto.
    let cwd: string | undefined
    try {
      cwd = mkdtempSync(join(tmpdir(), 'orchestos-scenarios-'))
      const role = client(cwd, ROLE_TIMEOUT_MS)
      const reply = await retryIfCliMissing(() =>
        role.provider.chat({
          model: role.model,
          system: scenariosSystemText(),
          messages: [{ role: 'user', content: scenariosUserText(request, files) }],
        }),
      )
      const raw = parseJson(z.array(z.unknown()), reply.text)
      const { scenarios } = parseScenarios(raw.ok ? raw.data : [], request, files)
      const clean = parseJson(
        scenarioListSchema,
        redactSensitive(JSON.stringify(scenarios.filter(quoteLinksEffect))),
      )
      store(path, {
        request: key,
        scenarios: clean.ok ? clean.data : [],
        usage: {
          model: reply.model || role.model,
          inputTokens: reply.inputTokens,
          outputTokens: reply.outputTokens,
          ...(typeof reply.usd === 'number' ? { usd: reply.usd } : {}),
        },
      })
      return raw.ok ? undefined : 'reply is not a JSON list'
    } catch (error) {
      return error instanceof Error ? error.message : String(error)
    } finally {
      try {
        if (cwd) rmSync(cwd, { recursive: true, force: true })
      } catch {}
    }
  }
  const pending = storedOnly || readStored(path, key) ? Promise.resolve(undefined) : write()

  return {
    async take() {
      let timer: ReturnType<typeof setTimeout> | undefined
      const late = new Promise<string>((resolve) => {
        timer = setTimeout(() => resolve('not ready in time'), waitMs)
      })
      const error = await Promise.race([pending, late])
      clearTimeout(timer)
      const stored = readStored(path, key)
      if (!stored) return { scenarios: [], ...(error ? { error } : {}) }
      const { usage, ...rest } = stored
      let charged = usage
      try {
        if (usage) store(path, rest)
      } catch {
        // Sin poder borrarlo, el siguiente intento lo cobraría otra vez.
        charged = undefined
      }
      return {
        scenarios: rest.scenarios,
        ...(charged ? { usage: charged } : {}),
        ...(error ? { error } : {}),
      }
    },
  }
}
