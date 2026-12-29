// Banco de rechazos reales (CUPO.1.9). `[mal]` = hoy falla (`test.failing`); `[ok]` = hoy pasa.
import { afterAll, afterEach, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { DEFAULT_CONFIG, type RoleAssignment } from '../config/schema.ts'
import { writeUserProfile } from '../config/user-profile.ts'
import { requestTaskRun } from '../dashboard/handlers/chat.ts'
import { getRun } from '../db/runs.ts'
import { db } from '../db/sqlite.ts'
import { insertTaskLaunch } from '../db/task-launches.ts'
import { _resetCatalog } from '../router/model-catalog.ts'
import rejections from '../run/__fixtures__/real-rejections.json'
import { runGraph } from '../run/graph-runner.ts'
import { git } from '../run/sandbox.ts'
import { loadTasks, saveTasks } from '../tasks/loader.ts'
import type { Task } from '../tasks/schema.ts'

setDefaultTimeout(15_000)

const previous = { home: process.env.ORCHESTOS_HOME, key: process.env.OPENROUTER_API_KEY }
const original = { spawn: Bun.spawn, which: Bun.which, sleep: Bun.sleep, fetch: globalThis.fetch }
const roots: string[] = []
const home = mkdtempSync(join(tmpdir(), 'rejections-home-'))
mkdirSync(join(home, '.orchestos', 'cache'), { recursive: true })
writeFileSync(
  join(home, '.orchestos', 'cache', 'models.json'),
  JSON.stringify({
    schemaVersion: 2,
    fetchedAt: Date.now(),
    models: {
      'openai/gpt-6-luna': { contextLength: 400000, priceIn: 2, priceOut: 10 },
      'anthropic/claude-haiku-4-5': { contextLength: 200000, priceIn: 1, priceOut: 5 },
    },
  }),
)
beforeAll(() => {
  process.env.ORCHESTOS_HOME = home
  process.env.OPENROUTER_API_KEY = 'test-key'
  _resetCatalog()
})
afterEach(() => {
  Bun.spawn = original.spawn
  Bun.which = original.which
  Bun.sleep = original.sleep
  globalThis.fetch = original.fetch
})
afterAll(() => {
  db.run("DELETE FROM runs WHERE task_id LIKE 'rejection-%'")
  db.run("DELETE FROM task_launches WHERE task_id LIKE 'rejection-%'")
  if (previous.home === undefined) delete process.env.ORCHESTOS_HOME
  else process.env.ORCHESTOS_HOME = previous.home
  if (previous.key === undefined) delete process.env.OPENROUTER_API_KEY
  else process.env.OPENROUTER_API_KEY = previous.key
  _resetCatalog()
  for (const root of [...roots, home]) rmSync(root, { recursive: true, force: true })
})

// -- registro por causa -------------------------------------------------------

const covered = new Set<string>()
function scenario(cause: string, today: 'ok' | 'mal', name: string, fn: () => Promise<void>) {
  covered.add(cause)
  const rows = rejections.filter((row) => row.cause === cause).length
  const register = today === 'ok' ? test : test.failing
  register(`[${today}] [${cause}] ${rows} filas — ${name}`, fn)
}

// -- montaje ------------------------------------------------------------------

interface AgentTurn {
  cwd: string
  attempt: number
  /** Lo que se le escribió al CLI; se conoce al terminar de escribirlo. */
  prompt: Promise<string>
  args: string[]
  /** `retry_reason` que el motor guardó antes de este intento. */
  feedback: string
}
interface Setup {
  task?: Partial<Task>
  /** Archivos confirmados en el repo antes de correr. */
  files?: Record<string, string>
  agent: (turn: AgentTurn) => string | undefined | { fail: string }
  /** Sin juez, la revisión es por API y aprueba citando `out.txt`. */
  judge?: (turn: { prompt: string; call: number }) => string
  reviewerCli?: boolean
  reviewerMissing?: boolean
  /** Capturas que "toma" la sonda web simulada. */
  shots?: string[]
  /** La tarea la lanzó un chat: hay cerebro que la atienda. */
  chat?: boolean
}

// El motor resuelve la ruta real del binario: el CLI simulado tiene que existir en disco.
const bin = join(home, 'bin')
for (const name of ['codex', 'claude']) write(bin, name, '')

function write(root: string, path: string, content: string) {
  mkdirSync(dirname(join(root, path)), { recursive: true })
  writeFileSync(join(root, path), content)
}

function commit(root: string, message: string) {
  expect(git(['add', '-A'], root).exitCode).toBe(0)
  expect(
    git(['-c', 'user.name=Test', '-c', 'user.email=test@invalid', 'commit', '-m', message], root)
      .exitCode,
  ).toBe(0)
}

const verdict = (
  pass: boolean,
  criteria: Array<{
    text: string
    pass: boolean
    reason?: string
    unverified?: boolean
    serious?: boolean
    file?: string
    excerpt?: string
  }>,
) =>
  JSON.stringify({
    verdict: pass ? 'pass' : 'fail',
    reason: pass ? 'ok' : 'revisa los criterios',
    criteria: criteria.map(({ file = 'out.txt', excerpt = 'ready', ...rest }) => ({
      ...rest,
      evidence: { file, excerpt },
    })),
  })
const approve = () => verdict(true, [{ text: 'The output is useful', pass: true }])
const writesReady = ({ cwd }: AgentTurn) => {
  write(cwd, 'out.txt', 'ready')
  return undefined
}

let sequence = 0
async function run(setup: Setup) {
  const id = `rejection-${++sequence}`
  db.run('DELETE FROM runs WHERE task_id = ?', [id])
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'rejections-repo-')))
  roots.push(root)
  const task: Task = {
    id,
    description: 'Fix the implementation',
    executor: 'openrouter',
    engine: 'codex',
    executor_model: 'openai/gpt-6-luna',
    input: [],
    output: ['out.txt'],
    acceptance_criteria: ['The output is useful'],
    depends_on: [],
    status: 'pending',
    retry_count: 0,
    ...setup.task,
  }
  for (const args of [
    ['init', '-b', 'main'],
    ['config', 'user.name', 'Test'],
    ['config', 'user.email', 'test@invalid'],
  ])
    expect(git(args, root).exitCode).toBe(0)
  write(root, '.gitignore', '.orchestos/\n')
  for (const [path, content] of Object.entries(setup.files ?? {})) write(root, path, content)
  saveTasks(root, { version: 1, project: 'test', tasks: [task] })
  commit(root, 'fixture')
  if (setup.chat)
    insertTaskLaunch({
      id: `launch-${id}-${Date.now()}`,
      root,
      task_id: id,
      project_id: null,
      session_id: 'chat-session',
      pid: 0,
      started_at: new Date().toISOString(),
    })

  const agentCalls: AgentTurn[] = []
  const judgePrompts: string[] = []
  const judge = setup.judge ?? approve
  const answer = (prompt: string) => {
    // El mismo CLI redacta antes los escenarios web; esa llamada no es un juicio.
    if (prompt.includes('You write acceptance')) return '[]'
    judgePrompts.push(prompt)
    return judge({ prompt, call: judgePrompts.length })
  }
  const reply = (events: object[], stderr = '', code = 0, input?: (text: string) => void) => {
    let typed = ''
    return {
      pid: undefined,
      stdin: {
        write(text: string) {
          typed += text
        },
        end() {
          input?.(typed)
        },
      },
      stdout: new Blob([events.map((event) => `${JSON.stringify(event)}\n`).join('')]).stream(),
      stderr: new Blob([stderr]).stream(),
      exited: Promise.resolve(code),
      exitCode: code,
      kill() {},
    }
  }

  Bun.which = ((name: string) => {
    if (name === 'claude' && setup.reviewerMissing) return null
    return name === 'codex' || name === 'claude' ? join(bin, name) : original.which(name)
  }) as typeof Bun.which
  // Sin binario, el motor espera un minuto a que reaparezca.
  if (setup.reviewerMissing) Bun.sleep = (() => Promise.resolve()) as typeof Bun.sleep
  Bun.spawn = ((args: string[], opts: any) => {
    // La sonda web es un proceso aparte: se simula solo lo que deja en disco.
    if (args.some((arg) => arg.endsWith('verify-web.ts'))) {
      const out = String(args[args.indexOf('--out') + 1])
      for (const shot of setup.shots ?? []) write(out, shot, 'png')
      return reply([])
    }
    const cli = /(^|[\\/])(codex|claude)(\.(exe|cmd))?$/i.exec(String(args[0]))?.[2]?.toLowerCase()
    if (!cli) return original.spawn(args, opts)
    // El prompt llega por stdin: entero como Blob, o escrito después del spawn.
    let release: (text: string) => void = () => {}
    const typed: Promise<string> =
      opts.stdin instanceof Blob
        ? opts.stdin.text()
        : new Promise<string>((resolve) => {
            release = resolve
            if (opts.stdin !== 'pipe') resolve('')
          })
    const prompt = typed.then((text) => `${args.join('\n')}\n${text}`)
    if (cli === 'claude') {
      const stdout = new ReadableStream({
        async start(controller) {
          const result = answer(await prompt)
          const event = {
            type: 'result',
            session_id: 'judge-session',
            num_turns: 1,
            result,
            total_cost_usd: 0.001,
            usage: { input_tokens: 2, output_tokens: 2 },
          }
          const said = {
            type: 'assistant',
            message: { id: 'judge', content: [{ type: 'text', text: result }] },
          }
          const lines = [said, event].map((entry) => `${JSON.stringify(entry)}\n`).join('')
          controller.enqueue(new TextEncoder().encode(lines))
          controller.close()
        },
      })
      return { ...reply([], '', 0, (text: string) => release(text)), stdout }
    }
    const turn: AgentTurn = {
      cwd: opts.cwd,
      attempt: agentCalls.length + 1,
      args,
      prompt,
      feedback: loadTasks(root).tasks[0]?.retry_reason ?? '',
    }
    agentCalls.push(turn)
    const said = setup.agent(turn)
    const stdin = (text: string) => release(text)
    if (typeof said === 'object') return reply([], said.fail, 1, stdin)
    return reply(
      [
        { type: 'thread.started', thread_id: 'session-61' },
        ...(said ? [{ type: 'item.completed', item: { type: 'agent_message', text: said } }] : []),
        { type: 'turn.completed', usage: { input_tokens: 10, output_tokens: 5 } },
      ],
      '',
      0,
      stdin,
    )
  }) as unknown as typeof Bun.spawn
  globalThis.fetch = (async (_url: unknown, init?: { body?: unknown }) => {
    const body = JSON.parse(String(init?.body)) as { messages: Array<{ content: unknown }> }
    const prompt = body.messages.map(({ content }) => String(content)).join('\n')
    return Response.json({
      choices: [{ message: { content: answer(prompt) } }],
      usage: { prompt_tokens: 2, completion_tokens: 2 },
    })
  }) as unknown as typeof fetch

  const reviewer: RoleAssignment = setup.reviewerCli
    ? { agent: 'claude', model: 'anthropic/claude-haiku-4-5' }
    : { agent: 'api', provider: 'openrouter', model: 'mock/reviewer' }
  const launch = () =>
    runGraph({
      projectRoot: root,
      contextText: '',
      sandboxMode: 'worktree',
      orcheConfig: {
        ...DEFAULT_CONFIG,
        roles: { executor: { agent: 'codex', model: task.executor_model! }, reviewer },
      },
    })
  const state = () => {
    const stored = loadTasks(root).tasks[0]!
    return { stored, lastRun: stored.run_id ? getRun(stored.run_id) : null }
  }
  await launch()
  return {
    root,
    ...state(),
    agentCalls,
    judgePrompts,
    /** Relanza la tarea guardada con los cambios que haría `launchTask`; los simulados siguen puestos. */
    async again(patch: Partial<Task>) {
      const file = loadTasks(root)
      Object.assign(file.tasks[0]!, { status: 'pending', ...patch })
      saveTasks(root, file)
      await launch()
      return state()
    },
  }
}

// -- juez sin prueba ----------------------------------------------------------

scenario(
  'juez-sin-prueba',
  'ok',
  'el juez recibe la salida de los checks y el informe',
  async () => {
    const { judgePrompts } = await run({
      task: { checks: [{ cmd: 'grep SALIDA log.txt' }] },
      files: { 'log.txt': 'SALIDA-DEL-CHECK\n' },
      agent: (turn) => {
        writesReady(turn)
        return 'INFORME-DEL-AGENTE: npm run test terminó con código 0'
      },
    })
    expect(judgePrompts).toHaveLength(1)
    expect(judgePrompts[0]).toContain('SALIDA-DEL-CHECK')
    expect(judgePrompts[0]).toContain('INFORME-DEL-AGENTE')
  },
)

// -- el juez aprueba y el código rechaza --------------------------------------

scenario(
  'juez-aprueba-codigo-rechaza',
  'ok',
  'pass con cita de un archivo no escrito termina done',
  async () => {
    const { stored, judgePrompts } = await run({
      files: { 'index.html': '<title>Base</title>' },
      agent: writesReady,
      judge: () =>
        verdict(true, [
          { text: 'The output is useful', pass: true, file: 'index.html', excerpt: '<title>' },
        ]),
    })
    expect(judgePrompts.length).toBeGreaterThan(0)
    expect(stored.status).toBe('done')
  },
)

const visual = (text: string) => ({ kind: 'visual' as const, text })
const page = {
  files: { 'index.html': '<title>Base</title>' },
  reviewerCli: true,
}
/** La ruta absoluta que el motor le dio al juez. */
const shotIn = (prompt: string, name: string) =>
  new RegExp(`/[^\\s"\\\\]*${name.replace('.', '\\.')}`).exec(prompt)?.[0] ?? 'sin-captura'

scenario(
  'juez-aprueba-codigo-rechaza',
  'ok',
  'pass con captura por nombre relativo termina done',
  async () => {
    const { stored, judgePrompts } = await run({
      ...page,
      task: { output: ['faq.html'], acceptance_criteria: [visual('Se ve bien')] },
      shots: ['faq.png'],
      agent: ({ cwd }) => {
        write(cwd, 'faq.html', '<title>FAQ</title>')
        return undefined
      },
      judge: () =>
        verdict(true, [{ text: 'Se ve bien', pass: true, file: 'faq.png', excerpt: 'correcta' }]),
    })
    expect(judgePrompts[0]).toContain('faq.png')
    expect(stored.status).toBe('done')
  },
)

// -- trabajo malo: el motivo vuelve entero ------------------------------------

scenario(
  'trabajo-malo-juicio',
  'ok',
  'el motivo de cada criterio fallido llega al siguiente intento',
  async () => {
    const reasons = [
      'MOTIVO-A: no describe el flujo de ficha, cantidad y carrito',
      'MOTIVO-B: faltan las cinco capturas requeridas',
    ]
    const { agentCalls, stored } = await run({
      task: { acceptance_criteria: ['A', 'B'] },
      agent: writesReady,
      judge: ({ call }) =>
        call === 1
          ? verdict(false, [
              { text: 'A', pass: false, reason: reasons[0] },
              { text: 'B', pass: false, reason: reasons[1] },
            ])
          : verdict(true, [
              { text: 'A', pass: true },
              { text: 'B', pass: true },
            ]),
    })
    expect(agentCalls).toHaveLength(2)
    expect(stored.status).toBe('done')
    for (const reason of reasons) expect(await agentCalls[1]?.prompt).toContain(reason)
  },
)

scenario('trabajo-malo-visual', 'ok', 'el visual queda como nota y no gasta intento', async () => {
  const reason = 'MOTIVO-VISUAL: el recorte deja una mancha alrededor del barista'
  const result = await run({
    ...page,
    chat: true,
    task: { output: ['faq.html'], acceptance_criteria: [visual('Recorte limpio')] },
    shots: ['faq.png'],
    agent: ({ cwd }) => {
      write(cwd, 'faq.html', '<title>FAQ</title>')
      return undefined
    },
    judge: ({ prompt }) =>
      verdict(false, [
        {
          text: 'Recorte limpio',
          pass: false,
          reason,
          file: shotIn(prompt, 'faq.png'),
          excerpt: 'visto',
        },
      ]),
  })
  notTheAgents(result)
  expect(result.stored.status).toBe('done')
  expect(result.lastRun?.qa_criteria_json).toContain(reason)
})

// -- vuelve al agente, con lo que necesita ------------------------------------

scenario(
  'check-real',
  'ok',
  'vuelve en un hilo limpio con el final completo de la salida',
  async () => {
    const lines = Array.from({ length: 30 }, (_, i) => `error-${i + 1}: tipo incorrecto`)
    const { agentCalls, stored } = await run({
      task: { checks: [{ cmd: 'sh check.sh' }] },
      files: {
        'check.sh': `grep -qx ready out.txt && exit 0\nprintf '%s\\n' ${lines.map((line) => `'${line}'`).join(' ')}\nexit 1\n`,
      },
      agent: ({ cwd, attempt }) => {
        write(cwd, 'out.txt', attempt === 1 ? 'unfinished' : 'ready')
        return undefined
      },
    })
    expect(agentCalls).toHaveLength(2)
    expect(stored.status).toBe('done')
    expect(agentCalls[1]?.args).not.toContain('resume')
    expect(agentCalls[1]?.args).not.toContain('session-61')
    expect(await agentCalls[1]?.prompt).toContain(lines.join('\n'))
  },
)

scenario('falta-archivo', 'ok', 'vuelve a la misma sesión con los que faltan', async () => {
  const { agentCalls } = await run({
    task: { output: ['src/pages/Home.tsx'] },
    agent: ({ cwd, attempt }) => {
      if (attempt > 1) write(cwd, 'src/pages/Home.tsx', 'ready')
      return undefined
    },
    judge: () =>
      verdict(true, [{ text: 'The output is useful', pass: true, file: 'src/pages/Home.tsx' }]),
  })
  expect(agentCalls.length).toBeGreaterThan(1)
  expect(agentCalls[1]?.args).toContain('session-61')
  expect(agentCalls[1]?.feedback).toContain('src/pages/Home.tsx')
})

// -- choque de ramas ----------------------------------------------------------

scenario('choque-de-ramas', 'ok', 'no gasta intento', async () => {
  let root = ''
  const result = await run({
    agent: ({ cwd, attempt }) => {
      if (attempt === 1) {
        root = dirname(
          git(['rev-parse', '--path-format=absolute', '--git-common-dir'], cwd).stdout.trim(),
        )
        write(root, 'out.txt', 'otro trabajo')
        commit(root, 'main avanza')
      }
      write(cwd, 'out.txt', 'ready')
      // El agente da el choque por resuelto.
      if (attempt > 1) git(['add', 'out.txt'], cwd)
      return undefined
    },
  })
  expect(result.agentCalls.length).toBeGreaterThan(1)
  expect(result.stored.status).toBe('done')
  expect(result.stored.retry_count).toBe(0)
})

/** The base moves under the first `clashes` attempts. */
async function clashing(clashes: number) {
  let root = ''
  return run({
    agent: ({ cwd, attempt }) => {
      root ||= dirname(
        git(['rev-parse', '--path-format=absolute', '--git-common-dir'], cwd).stdout.trim(),
      )
      if (attempt <= clashes) {
        write(root, 'out.txt', `otro trabajo ${attempt}`)
        commit(root, 'main avanza')
      }
      write(cwd, 'out.txt', 'ready')
      return undefined
    },
  })
}

test('dos choques seguidos y éxito: sin intentos gastados ni juicio repetido', async () => {
  const result = await clashing(2)
  expect(result.agentCalls).toHaveLength(3)
  expect(result.stored.status).toBe('done')
  expect(result.stored.retry_count).toBe(0)
  expect(result.judgePrompts).toHaveLength(1)
})

test('el tercer choque seguido pausa con los archivos y el trabajo conservado', async () => {
  const result = await clashing(3)
  expect(result.agentCalls).toHaveLength(3)
  expect(result.stored.status).toBe('paused')
  expect(result.stored.retry_count).toBe(0)
  expect(result.stored.retry_reason).toContain('3 branch clashes in a row')
  expect(result.stored.retry_reason).toContain('out.txt')
  expect(existsSync(result.stored.resume!.worktree)).toBe(true)
})

// -- el fallo no es del agente ------------------------------------------------

const notTheAgents = (result: Awaited<ReturnType<typeof run>>) => {
  expect(result.agentCalls).toHaveLength(1)
  expect(result.stored.retry_count).toBe(0)
}

scenario('entorno-no-arranca', 'ok', 'el CLI no reconoce el modelo', async () => {
  notTheAgents(
    await run({
      agent: () => ({ fail: 'Error: Model not found: openai/gpt-6-luna' }),
    }),
  )
})

scenario('entorno-no-arranca', 'ok', 'el CLI del revisor no está instalado', async () => {
  const result = await run({ agent: writesReady, reviewerCli: true, reviewerMissing: true })
  expect(result.stored.status).toBe('paused')
  notTheAgents(result)
})

scenario('entorno-no-arranca', 'ok', '.orchestos ignorado por el proyecto', async () => {
  const result = await run({ files: { '.gitignore': '.orchestos/\n' }, agent: writesReady })
  expect(result.stored.status).toBe('done')
  notTheAgents(result)
})

// Fila 12-18 02:23: `posix_spawn 'git'` ENOENT tras 33 min; no se sabe reproducir, así que no cuenta como resuelta.
covered.add('git-desaparece')
test.todo('[mal] [git-desaparece] 1 fila — sin reproducir', () => {})

scenario('criterio-imposible', 'ok', 'cmp contra un archivo de fuera del proyecto', async () => {
  const outside = join(home, 'ref.txt')
  writeFileSync(outside, 'ready')
  notTheAgents(
    await run({
      task: {
        acceptance_criteria: [
          { kind: 'command', text: 'igual a la referencia', cmd: `cmp out.txt ${outside}` },
        ],
      },
      agent: writesReady,
    }),
  )
})

scenario('juez-ilegible', 'ok', 'una frase antes del veredicto se lee', async () => {
  const result = await run({
    agent: writesReady,
    judge: () => `Revisaré los ingredientes.\n${approve()}`,
  })
  expect(result.stored.status).toBe('done')
  notTheAgents(result)
})

scenario('juez-ilegible', 'ok', 'sin veredicto no vuelve al agente', async () => {
  notTheAgents(await run({ agent: writesReady, judge: () => 'I will open the images now.' }))
})

scenario(
  'captura-equivocada',
  'ok',
  'una captura que no deja comprobarlo no rechaza el trabajo',
  async () => {
    const result = await run({
      ...page,
      task: { output: ['faq.html'], acceptance_criteria: [visual('La FAQ se ve bien')] },
      shots: ['faq-1280-01.png'],
      agent: ({ cwd, attempt }) => {
        write(cwd, 'faq.html', `<title>${attempt}</title>`)
        return undefined
      },
      judge: ({ prompt }) =>
        verdict(false, [
          {
            text: 'La FAQ se ve bien',
            pass: false,
            unverified: true,
            reason: 'every screenshot shows only the black loader, not the FAQ page',
            file: shotIn(prompt, 'faq-1280-01.png'),
            excerpt: 'loader negro',
          },
        ]),
    })
    expect(result.judgePrompts[0]).toContain('faq-1280-01.png')
    notTheAgents(result)
  },
)

// -- formato y salida de build: avisan, no rechazan ---------------------------

scenario('formato', 'ok', 'una línea enorme termina done con aviso', async () => {
  const long = `body{${'color:red;'.repeat(500)}}`
  const result = await run({
    task: { output: ['css/styles.css'] },
    agent: ({ cwd }) => {
      write(cwd, 'css/styles.css', long)
      return undefined
    },
    judge: () =>
      verdict(true, [
        { text: 'The output is useful', pass: true, file: 'css/styles.css', excerpt: 'color:red' },
      ]),
  })
  expect(result.stored.status).toBe('done')
  expect(result.lastRun?.integrity_json).toContain('minified-line')
})

scenario('salida-de-build', 'ok', 'escribir en dist/ no rechaza el trabajo', async () => {
  const result = await run({
    agent: (turn) => {
      writesReady(turn)
      write(turn.cwd, 'dist/index.html', '<title>build</title>')
      return undefined
    },
  })
  expect(result.stored.status).toBe('done')
  notTheAgents(result)
})

// -- el juez devuelve el trabajo una sola vez (fuera del recuento de filas) ----

const alwaysRejects = () =>
  verdict(false, [
    { text: 'The output is useful', pass: false, reason: 'MOTIVO: falta el resumen' },
  ])

/** Same objection on something that exposes or loses data: it cannot end as a note. */
const seriousRejects = () =>
  verdict(false, [
    {
      text: 'The output is useful',
      pass: false,
      reason: 'MOTIVO: falta el resumen',
      serious: true,
    },
  ])

test('un juez que rechaza siempre: dos intentos, done con la nota', async () => {
  const result = await run({ agent: writesReady, judge: alwaysRejects })
  expect(result.agentCalls).toHaveLength(2)
  expect(result.stored.status).toBe('done')
  expect(result.stored.review_round).toBeUndefined()
  expect(result.lastRun?.qa_verdict).toBe('fail')
  expect(result.lastRun?.qa_reason).toBe('revisa los criterios')
  expect(result.lastRun?.qa_criteria_json).toContain('MOTIVO: falta el resumen')
})

test('un check en rojo rechaza aunque la vuelta del juez esté gastada', async () => {
  const result = await run({
    task: { checks: [{ cmd: 'grep -qv roto out.txt' }] },
    agent: ({ cwd, attempt }) => {
      write(cwd, 'out.txt', attempt === 2 ? 'roto' : 'ready')
      return undefined
    },
    judge: alwaysRejects,
  })
  expect(result.agentCalls).toHaveLength(3)
  expect(result.stored.status).toBe('done')
  expect(result.stored.retry_count).toBe(2)
})

test('tras la vuelta el agente no cambia nada: done con la nota', async () => {
  const result = await run({
    agent: (turn) => {
      if (turn.attempt === 1) writesReady(turn)
      return undefined
    },
    judge: alwaysRejects,
  })
  expect(result.agentCalls).toHaveLength(2)
  expect(result.stored.status).toBe('done')
  expect(result.lastRun?.qa_verdict).toBe('fail')
})

// -- ejecutor, cerebro, nota; el diseño es del usuario ------------------------

test('volcán: el juez cita una imagen y rechaza siempre: una llamada, done, nota de diseño', async () => {
  const result = await run({
    reviewerCli: true,
    chat: true,
    task: { output: ['hero-fg.png'] },
    agent: ({ cwd }) => {
      write(cwd, 'hero-fg.png', 'png\0volcan')
      return undefined
    },
    judge: () =>
      verdict(false, [
        { text: 'The output is useful', pass: false, reason: 'volcán plano', file: 'hero-fg.png' },
      ]),
  })
  notTheAgents(result)
  expect(result.stored.status).toBe('done')
  expect(result.lastRun?.qa_verdict).toBe('fail')
  expect(result.lastRun?.qa_criteria_json).toContain('"design":true')
})

test('objeción grave siempre: ejecutor, cerebro y, si sigue, pausa hasta que decida el usuario', async () => {
  const result = await run({ chat: true, agent: writesReady, judge: seriousRejects })
  expect(result.agentCalls).toHaveLength(2)
  expect(result.stored.status).toBe('paused')
  expect(result.stored.review_round).toBe(2)
  expect(result.stored.repetition?.stopped?.judge).toBe(true)
  expect(result.stored.repetition?.stopped?.point).toContain('The output is useful')
  expect(existsSync(join(result.stored.resume!.worktree, 'out.txt'))).toBe(true)

  const after = await result.again({
    // Como `launchTask` con diagnóstico: sesión nueva del agente.
    resume: { ...result.stored.resume!, session_id: undefined },
    repetition: {
      after_run: result.lastRun!.id,
      diagnosis: {
        cause: 'CAUSA',
        new_method: 'METODO-NUEVO',
        points: [result.stored.repetition!.stopped!.point!],
        automatic: true,
      },
    },
  })
  expect(result.agentCalls).toHaveLength(3)
  expect(await result.agentCalls[2]?.prompt).toContain('METODO-NUEVO')
  expect(await result.agentCalls[2]?.prompt).toContain('MOTIVO: falta el resumen')
  expect(after.stored.status).toBe('paused')
  expect(after.stored.repetition?.stopped).toMatchObject({ judge: true, user_only: true })
})

test('objeción normal con chat: una vuelta y done con nota, sin pasar por el cerebro', async () => {
  const result = await run({ chat: true, agent: writesReady, judge: alwaysRejects })
  expect(result.agentCalls).toHaveLength(2)
  expect(result.stored.status).toBe('done')
  expect(result.lastRun?.qa_criteria_json).toContain('MOTIVO: falta el resumen')
})

test('objeción grave sin chat: pausa con el trabajo, nunca done', async () => {
  const result = await run({ agent: writesReady, judge: seriousRejects })
  expect(result.agentCalls).toHaveLength(2)
  expect(result.stored.status).toBe('paused')
  expect(result.stored.repetition?.stopped?.judge).toBe(true)
  expect(existsSync(join(result.stored.resume!.worktree, 'out.txt'))).toBe(true)
})

test('CANNOT_FIX en algo normal: done con la nota y la respuesta del agente', async () => {
  const result = await run({
    chat: true,
    agent: ({ cwd, attempt }) => {
      write(cwd, 'out.txt', 'ready')
      return attempt > 1 ? 'CANNOT_FIX: el resumen ya está en otra página' : undefined
    },
    judge: alwaysRejects,
  })
  expect(result.judgePrompts).toHaveLength(1)
  expect(result.stored.status).toBe('done')
  expect(result.lastRun?.qa_criteria_json).toContain('MOTIVO: falta el resumen')
  expect(result.lastRun?.qa_criteria_json).toContain('el resumen ya está en otra página')
})

test('algo grave visto en una imagen no se queda en nota de diseño', async () => {
  const result = await run({
    reviewerCli: true,
    task: { output: ['hero-fg.png'] },
    agent: ({ cwd }) => {
      write(cwd, 'hero-fg.png', 'png\0clave')
      return undefined
    },
    judge: () =>
      verdict(false, [
        {
          text: 'The output is useful',
          pass: false,
          reason: 'se lee una clave',
          file: 'hero-fg.png',
          serious: true,
        },
      ]),
  })
  expect(result.stored.status).toBe('paused')
})

test('lo grave no deja de serlo porque la segunda revisión olvide decirlo', async () => {
  let reviews = 0
  const result = await run({
    agent: writesReady,
    judge: () => (++reviews === 1 ? seriousRejects() : alwaysRejects()),
  })
  expect(result.agentCalls).toHaveLength(2)
  expect(result.stored.status).toBe('paused')
})

const summaryAndLeak = (summary: boolean, leak: boolean) =>
  verdict(false, [
    { text: 'RESUMEN', pass: summary, reason: 'falta el resumen' },
    { text: 'PRIVADO', pass: leak, reason: 'expone datos', serious: !leak },
  ])

test('la pausa señala lo grave, no la objeción normal que va antes', async () => {
  const result = await run({
    task: { acceptance_criteria: ['RESUMEN', 'PRIVADO'] },
    agent: writesReady,
    judge: () => summaryAndLeak(false, false),
  })
  expect(result.stored.status).toBe('paused')
  expect(result.stored.repetition?.stopped?.point).toContain('PRIVADO')
  expect(result.stored.retry_reason).toContain('expone datos')
})

test('algo grave que aparece en la segunda revisión también tiene su vuelta', async () => {
  let reviews = 0
  const result = await run({
    task: { acceptance_criteria: ['RESUMEN', 'PRIVADO'] },
    // A changed file reopens what the first review approved.
    agent: ({ cwd, attempt }) => {
      write(cwd, 'out.txt', `ready ${attempt}`)
      return undefined
    },
    judge: () => (++reviews === 1 ? summaryAndLeak(false, true) : summaryAndLeak(true, false)),
  })
  expect(result.agentCalls).toHaveLength(3)
  expect(await result.agentCalls[2]?.prompt).toContain('expone datos')
  expect(result.stored.status).toBe('paused')
})

test('el orquestador no acepta solo algo grave: hace falta el usuario', async () => {
  const result = await run({ chat: true, agent: writesReady, judge: seriousRejects })
  const ask = (automatic: boolean) =>
    requestTaskRun(
      { ok: true, task_id: result.stored.id, accept_work: true },
      result.root,
      null,
      'chat-session',
      automatic,
    )
  expect(await ask(true)).toEqual({ error: expect.stringContaining('waits for the user') })
  expect(await ask(false)).toEqual({ error: expect.stringContaining('needs cause') })
})

const twoCriteria = (touchApproved: boolean) =>
  run({
    task: { output: ['a.txt', 'b.txt'], acceptance_criteria: ['CRITERIO-UNO', 'CRITERIO-DOS'] },
    agent: ({ cwd, attempt }) => {
      if (attempt === 1 || touchApproved) write(cwd, 'a.txt', `ready ${attempt}`)
      write(cwd, 'b.txt', `ready ${attempt}`)
      return undefined
    },
    judge: ({ prompt }) =>
      verdict(false, [
        ...(prompt.includes('CRITERIO-UNO')
          ? [{ text: 'CRITERIO-UNO', pass: true, file: 'a.txt' }]
          : []),
        { text: 'CRITERIO-DOS', pass: false, reason: 'MOTIVO-DOS', file: 'b.txt' },
      ]),
  })

test('solo lo roto: el aprobado sin cambios no vuelve al juez', async () => {
  const result = await twoCriteria(false)
  expect(result.judgePrompts).toHaveLength(2)
  expect(result.judgePrompts[1]).not.toContain('CRITERIO-UNO')
  expect(result.lastRun?.qa_criteria_json).toContain('"carried":true')
  expect(await result.agentCalls[1]?.prompt).not.toContain('CRITERIO-UNO:')
})

test('solo lo roto: si cambia el archivo aprobado, vuelve al juez', async () => {
  const result = await twoCriteria(true)
  expect(result.judgePrompts[1]).toContain('CRITERIO-UNO')
})

test('CANNOT_FIX en algo grave pasa al cerebro sin segunda llamada al juez', async () => {
  const result = await run({
    chat: true,
    agent: ({ cwd, attempt }) => {
      write(cwd, 'out.txt', 'ready')
      return attempt > 1 ? 'CANNOT_FIX: no hay de dónde sacar el resumen' : undefined
    },
    judge: seriousRejects,
  })
  expect(result.agentCalls).toHaveLength(2)
  expect(result.judgePrompts).toHaveLength(1)
  expect(result.stored.status).toBe('paused')
  expect(result.stored.retry_reason).toContain('no hay de dónde sacar el resumen')
  expect(result.stored.repetition?.stopped?.judge).toBe(true)
})

test('accept_work integra con los checks en verde y sin juez', async () => {
  const result = await run({
    chat: true,
    task: { checks: [{ cmd: 'grep ready out.txt' }] },
    agent: writesReady,
    judge: seriousRejects,
  })
  expect(result.stored.status).toBe('paused')
  const judged = result.judgePrompts.length
  const after = await result.again({ verify_first: true, accept_work: 'CAUSA: se equivoca' })
  expect(result.agentCalls).toHaveLength(2)
  expect(result.judgePrompts).toHaveLength(judged)
  expect(after.stored.status).toBe('done')
  expect(after.stored.accept_work).toBeUndefined()
  expect(after.lastRun?.qa_reason).toContain('dismissed by the orchestrator: CAUSA')
  expect(after.lastRun?.qa_criteria_json).toContain('MOTIVO: falta el resumen')
  expect(readFileSync(join(result.root, 'out.txt'), 'utf8')).toBe('ready')
})

test('un choque al aceptar pausa con el trabajo, sin agente ni intento', async () => {
  const result = await run({ chat: true, agent: writesReady, judge: seriousRejects })
  const spent = result.stored.retry_count
  write(result.root, 'out.txt', 'otro trabajo')
  commit(result.root, 'main avanza')
  const after = await result.again({ verify_first: true, accept_work: 'CAUSA: se equivoca' })
  expect(result.agentCalls).toHaveLength(2)
  expect(after.stored.status).toBe('paused')
  expect(after.stored.retry_count).toBe(spent)
  expect(after.stored.retry_reason).toContain('out.txt')
  expect(existsSync(after.stored.resume!.worktree)).toBe(true)
})

test('un choque tras el método nuevo le llega al agente con sus archivos', async () => {
  let reviews = 0
  const result = await run({
    chat: true,
    agent: ({ cwd, attempt }) => {
      if (attempt === 3) {
        const common = ['rev-parse', '--path-format=absolute', '--git-common-dir']
        const root = dirname(git(common, cwd).stdout.trim())
        write(root, 'out.txt', 'otro trabajo')
        commit(root, 'main avanza')
      }
      write(cwd, 'out.txt', `ready ${attempt}`)
      return undefined
    },
    // A serious objection never merges, so the new method has to satisfy the reviewer to reach the clash.
    judge: () => (++reviews < 3 ? seriousRejects() : approve()),
  })
  await result.again({
    resume: { ...result.stored.resume!, session_id: undefined },
    repetition: {
      after_run: result.lastRun!.id,
      diagnosis: { cause: 'CAUSA', new_method: 'METODO-NUEVO', points: [], automatic: true },
    },
  })
  expect(result.agentCalls).toHaveLength(4)
  expect(await result.agentCalls[3]?.prompt).toContain('choca con tu trabajo en: out.txt')
})

test('accept_work se rechaza si la parada fue de un check', async () => {
  const result = await run({
    chat: true,
    task: { checks: [{ cmd: 'false' }] },
    agent: writesReady,
  })
  expect(result.stored.status).toBe('paused')
  expect(
    await requestTaskRun(
      { ok: true, task_id: result.stored.id, accept_work: true, cause: 'x' },
      result.root,
      null,
      'chat-session',
    ),
  ).toEqual({ error: expect.stringContaining('stopped by the reviewer') })
})

// -- arreglos tras la revisión ------------------------------------------------

test('una imagen inventada no es diseño: la objeción vuelve al agente', async () => {
  const result = await run({
    reviewerCli: true,
    agent: writesReady,
    judge: () =>
      verdict(false, [
        { text: 'The output is useful', pass: false, reason: 'MOTIVO', file: 'inventada.png' },
      ]),
  })
  expect(result.agentCalls).toHaveLength(2)
  expect(result.lastRun?.qa_criteria_json).not.toContain('"design":true')
})

const otherFail = (pass: boolean, unverified?: boolean) => () =>
  JSON.stringify({
    ...JSON.parse(
      verdict(pass, [
        {
          text: 'The output is useful',
          pass,
          unverified,
          reason: 'volcán plano',
          file: 'hero-fg.png',
        },
      ]),
    ),
    other_fail: 'OBJECION-GLOBAL: falta el pie que pidió el usuario',
  })

for (const [name, judge] of [
  ['junto a una nota de diseño', otherFail(false)],
  ['con los criterios aprobados', otherFail(true)],
  ['con el resto sin verificar', otherFail(true, true)],
] as const)
  test(`other_fail vuelve al agente ${name}`, async () => {
    const result = await run({
      reviewerCli: true,
      task: { output: ['hero-fg.png'], user_request: { text: 'Un volcán con pie' } },
      agent: ({ cwd, attempt }) => {
        write(cwd, 'hero-fg.png', `png\0${attempt}`)
        return undefined
      },
      judge,
    })
    expect(result.judgePrompts[0]).toContain('other_fail')
    expect(result.agentCalls).toHaveLength(2)
    expect(await result.agentCalls[1]?.prompt).toContain('OBJECION-GLOBAL')
    expect(result.lastRun?.qa_verdict).toBe('fail')
    expect(result.lastRun?.qa_criteria_json).toContain('OBJECION-GLOBAL')
  })

test('accept_work con un check en rojo pausa sin llamar al agente', async () => {
  const result = await run({
    chat: true,
    task: { checks: [{ cmd: 'grep ready out.txt' }] },
    agent: writesReady,
    judge: seriousRejects,
  })
  write(result.stored.resume!.worktree, 'out.txt', 'roto')
  const after = await result.again({ verify_first: true, accept_work: 'CAUSA' })
  expect(result.agentCalls).toHaveLength(2)
  expect(after.stored.status).toBe('paused')
  expect(after.stored.retry_reason).toContain('grep ready out.txt')
  expect(after.stored.repetition?.stopped).toBeDefined()
  expect(after.stored.repetition?.stopped?.judge).toBeUndefined()
  expect(existsSync(join(after.stored.resume!.worktree, 'out.txt'))).toBe(true)
})

test('accept_work sin trabajo preservado no llama al agente', async () => {
  const result = await run({ chat: true, agent: writesReady, judge: seriousRejects })
  const after = await result.again({ resume: undefined, accept_work: 'CAUSA' })
  expect(result.agentCalls).toHaveLength(2)
  expect(after.stored.status).toBe('paused')
})

test('accept_work conserva la objeción aunque no hubiera criterios', async () => {
  // Sin criterios el juez solo corre para quien no programa.
  writeUserProfile({ codes: false })
  const result = await run({
    chat: true,
    task: { acceptance_criteria: [] },
    agent: writesReady,
    judge: () =>
      JSON.stringify({ verdict: 'fail', reason: 'OBJECION-SIN-CRITERIOS', serious: true }),
  }).finally(() => rmSync(join(home, '.orchestos', 'profile.json'), { force: true }))
  expect(result.stored.status).toBe('paused')
  const after = await result.again({ verify_first: true, accept_work: 'CAUSA' })
  expect(after.stored.status).toBe('done')
  expect(after.lastRun?.qa_reason).toContain('reviewer: OBJECION-SIN-CRITERIOS')
})

test('accept_work con una copia guardada dice que no puede integrarla sin agente', async () => {
  const result = await run({ chat: true, agent: writesReady, judge: seriousRejects })
  const file = loadTasks(result.root)
  Object.assign(file.tasks[0]!, { resume: undefined, saved_attempt: '.orchestos/attempts/x' })
  saveTasks(result.root, file)
  const response = await requestTaskRun(
    { ok: true, task_id: result.stored.id, accept_work: true, cause: 'x' },
    result.root,
    null,
    'chat-session',
  )
  expect(response).toEqual({ error: expect.stringContaining('.orchestos/attempts/x') })
  expect(response).toEqual({ error: expect.stringContaining('new_method') })
})

test('CANNOT_FIX conserva lo aprobado y el método nuevo recibe done_when', async () => {
  const result = await run({
    chat: true,
    task: { output: ['a.txt'], acceptance_criteria: ['CRITERIO-UNO', 'CRITERIO-DOS'] },
    agent: ({ cwd, attempt }) => {
      write(cwd, 'a.txt', 'ready')
      return attempt === 2 ? 'CANNOT_FIX: imposible' : undefined
    },
    judge: () =>
      JSON.stringify({
        verdict: 'fail',
        reason: 'no',
        criteria: [
          { text: 'CRITERIO-UNO', pass: true, evidence: { file: 'a.txt', excerpt: 'ready' } },
          {
            text: 'CRITERIO-DOS',
            pass: false,
            reason: 'MOTIVO-DOS',
            done_when: 'SE-VE-DOS',
            serious: true,
          },
        ],
      }),
  })
  expect(result.lastRun?.qa_criteria_json).toContain('CRITERIO-UNO')
  await result.again({
    resume: { ...result.stored.resume!, session_id: undefined },
    repetition: {
      after_run: result.lastRun!.id,
      diagnosis: { cause: 'CAUSA', new_method: 'METODO', points: [] },
    },
  })
  const prompt = await result.agentCalls[2]!.prompt
  expect(prompt).toMatch(/Already accepted:\n- CRITERIO-UNO/)
  expect(prompt).toContain('SE-VE-DOS')
})

test('cada fila real tiene escenario', () => {
  expect(rejections).toHaveLength(60)
  expect([...new Set(rejections.map((row) => row.cause))].filter((c) => !covered.has(c))).toEqual(
    [],
  )
})

// -- respuesta ilegible del juez ----------------------------------------------

test('juez ilegible una vez: se repite solo el juez y suma las dos llamadas', async () => {
  const { agentCalls, judgePrompts, stored, lastRun } = await run({
    agent: writesReady,
    judge: ({ call }) => (call === 1 ? 'no es json' : approve()),
  })
  expect(agentCalls).toHaveLength(1)
  expect(judgePrompts).toHaveLength(2)
  expect(judgePrompts[1]).toContain('QA response not parseable')
  expect(stored.status).toBe('done')
  expect(stored.retry_count).toBe(0)
  // 10 del agente y 2 por cada llamada del juez.
  expect(lastRun?.input_tokens).toBe(14)
})

test('juez ilegible dos veces con un check en verde termina done con nota', async () => {
  const { agentCalls, judgePrompts, stored, lastRun } = await run({
    task: { checks: [{ cmd: 'grep -qx ready out.txt' }] },
    agent: writesReady,
    judge: () => 'no es json',
  })
  expect(agentCalls).toHaveLength(1)
  expect(judgePrompts).toHaveLength(2)
  expect(stored.status).toBe('done')
  expect(lastRun?.qa_reason).toBe('la revisión no se pudo leer')
})

test('juez ilegible y luego caído pausa aunque haya un check en verde', async () => {
  const { stored } = await run({
    task: { checks: [{ cmd: 'grep -qx ready out.txt' }] },
    agent: writesReady,
    judge: ({ call }) => {
      if (call > 1) throw new Error('provider down')
      return 'no es json'
    },
  })
  expect(stored.status).toBe('paused')
})

test('un patrón con coincidencias no se anuncia como archivo que falta', async () => {
  const { agentCalls } = await run({
    task: { output: ['src/**/*.tsx'] },
    files: { 'src/pages/Home.tsx': 'ready' },
    agent: () => undefined,
  })
  expect(agentCalls[1]?.feedback).not.toContain('faltan')
})

test('juez ilegible dos veces sin checks pausa', async () => {
  const { agentCalls, judgePrompts, stored } = await run({
    agent: writesReady,
    judge: () => 'no es json',
  })
  expect(agentCalls).toHaveLength(1)
  expect(judgePrompts).toHaveLength(2)
  expect(stored.status).toBe('paused')
  expect(stored.retry_count).toBe(0)
})

test('sin cambios con todos los outputs presentes: el mensaje no inventa que falta', async () => {
  const { agentCalls } = await run({
    files: { 'out.txt': 'ready' },
    agent: () => undefined,
  })
  expect(agentCalls[1]?.args).toContain('session-61')
  expect(agentCalls[1]?.feedback).toContain('todos los outputs declarados existen')
  expect(agentCalls[1]?.feedback).not.toContain('faltan')
})
