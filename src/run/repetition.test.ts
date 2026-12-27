import { expect, test } from 'bun:test'
import {
  acceptedSoFar,
  findRepetition,
  type RepetitionRun,
  repetitionStop,
  stoppedState,
} from './repetition.ts'

type Attempt =
  | { criterion: string; pass?: boolean }
  | { check: string; output: string }
  | { type: 'merge_conflict'; reason: string }
  | 'no-verdict'
  | 'done'

function run(attempt: Attempt, index: number): RepetitionRun {
  const base: RepetitionRun = {
    id: `run-${index}`,
    status: 'failed',
    failure_kind: 'qa',
    qa_criteria_json: null,
    checks_json: null,
    qa_reason: null,
    result: null,
  }
  if (attempt === 'no-verdict') return { ...base, failure_kind: 'unexpected' }
  if (attempt === 'done') return { ...base, status: 'done', failure_kind: null }
  if ('criterion' in attempt)
    return {
      ...base,
      qa_criteria_json: JSON.stringify([
        { text: attempt.criterion, pass: !!attempt.pass, reason: `reason ${index}` },
      ]),
    }
  if ('check' in attempt)
    return {
      ...base,
      failure_kind: 'check',
      checks_json: JSON.stringify([
        { cmd: attempt.check, exitCode: 1, stdout: attempt.output, stderr: '' },
      ]),
    }
  return { ...base, failure_kind: attempt.type, result: attempt.reason }
}

/** Intento (desde 1) en el que se habría parado, reproduciendo la secuencia en orden. */
function stopsAt(attempts: Attempt[]): number | null {
  const runs: RepetitionRun[] = []
  for (const [index, attempt] of attempts.entries()) {
    runs.unshift(run(attempt, index))
    if (repetitionStop(runs, `run-${index}`)) return index + 1
  }
  return null
}

const times = (count: number, attempt: Attempt): Attempt[] => Array(count).fill(attempt)
const visual = { criterion: 'The hero matches the reference' }

test('Mateo: para en el segundo rechazo visual', () => {
  const attempts = [
    { check: 'bun run build', output: 'error: missing import' },
    { check: 'bun run build', output: 'error: unknown property' },
    ...times(5, visual),
  ]
  expect(stopsAt(attempts)).toBe(4)
})

test('Volcán: fotos, recorte con intentos sin veredicto y cmp con ruta', () => {
  const crop = { criterion: 'The barista is cropped from the photo' }
  expect(stopsAt(times(5, { criterion: 'Uses the real photos' }))).toBe(2)
  expect(stopsAt([crop, 'no-verdict', 'no-verdict', ...times(8, crop)])).toBe(4)
  expect(
    stopsAt([
      { check: 'cmp a.jpg b.jpg', output: '/tmp/one/a.jpg b.jpg differ: char 5, line 1' },
      { check: 'cmp a.jpg b.jpg', output: '/tmp/two/a.jpg b.jpg differ: char 91, line 3' },
    ]),
  ).toBe(2)
})

test('La Cosecha: build y tests no acreditados y choque de ramas', () => {
  expect(stopsAt(times(4, { criterion: 'Build and tests pass' }))).toBe(2)
  const conflicts = [1, 2, 3, 4, 5, 6].map((n) => ({
    type: 'merge_conflict' as const,
    reason: `merge conflict in out.txt from orchestos/task/${n}`,
  }))
  // A branch clash is not a rejection of the work.
  expect(stopsAt(conflicts)).toBeNull()
})

test('secuencias sanas no paran', () => {
  expect(stopsAt([{ criterion: 'a' }, { criterion: 'b' }, { criterion: 'a' }])).toBeNull()
  expect(
    stopsAt([
      { check: 'bun test', output: 'expected left' },
      { check: 'bun test', output: 'expected right' },
    ]),
  ).toBeNull()
  expect(stopsAt([visual, 'done', visual])).toBeNull()
  expect(findRepetition([run('done', 1), run(visual, 0)])).toBeNull()
})

test('el motivo guardado nombra el punto y los dos motivos', () => {
  const runs = [run(visual, 1), run(visual, 0)]
  expect(repetitionStop(runs, 'run-1')?.reason).toBe(
    'Stopped: rejected twice for the same reason · The hero matches the reference — 1) reason 1 2) reason 0',
  )
  // Un intento sin veredicto no vuelve a parar por la racha anterior.
  expect(repetitionStop([run('no-verdict', 2), ...runs], 'run-2')).toBeNull()
})

test('tras un método nuevo automático, repetir otro punto también lo cierra', () => {
  const state = {
    after_run: 'run-1',
    diagnosis: { cause: 'c', new_method: 'm', points: ['criterion:a'], automatic: true },
  }
  const b = { criterion: 'b' }
  const runs = [run(b, 3), run(b, 2), run({ criterion: 'a' }, 1)]
  expect(repetitionStop(runs, 'run-3', state)?.state.stopped?.user_only).toBe(true)
})

test('tras un método nuevo, el primer rechazo igual solo lo reabre el usuario', () => {
  const key = findRepetition([run(visual, 1), run(visual, 0)])!.point
  const state = {
    after_run: 'run-1',
    diagnosis: { cause: 'c', new_method: 'm', points: [key] },
  }
  const runs = [run(visual, 2), run(visual, 1), run(visual, 0)]
  expect(repetitionStop(runs, 'run-2', state)?.state.stopped).toEqual({
    point: key,
    user_only: true,
  })
  expect(
    repetitionStop([run({ criterion: 'other' }, 3), ...runs.slice(1)], 'run-3', state),
  ).toBeNull()
  expect(acceptedSoFar([run({ criterion: 'kept', pass: true }, 4)])).toEqual(['kept'])
})

test('no poder comprobar (navegador, verificador) no cuenta ni corta la racha', () => {
  for (const failure_kind of ['browser', 'verifier'] as const) {
    const blocked = (i: number): RepetitionRun => ({
      ...run('no-verdict', i),
      failure_kind,
      checks_json: JSON.stringify([{ cmd: 'bun scripts/verify-web.ts', exitCode: 69 }]),
    })
    expect(repetitionStop([blocked(1), blocked(0)], 'run-1')).toBeNull()
    expect(findRepetition([run(visual, 2), blocked(1), run(visual, 0)])?.count).toBe(2)
  }
})

test('la salida esperada de un check decide si falló y si está aceptado', () => {
  const checked = (exitCode: number, index: number): RepetitionRun => ({
    ...run('no-verdict', index),
    failure_kind: 'check',
    checks_json: JSON.stringify([{ cmd: 'grep x', exitCode, expectExit: 1 }]),
  })
  expect(findRepetition([checked(1, 1), checked(1, 0)])).toBeNull()
  expect(findRepetition([checked(0, 1), checked(0, 0)])?.count).toBe(2)
  expect(acceptedSoFar([checked(1, 0)])).toEqual(['grep x'])
  expect(acceptedSoFar([checked(0, 0)])).toEqual([])
})

test('con un método nuevo del orquestador, cualquier parada queda solo para el usuario', () => {
  const state = {
    after_run: 'run-1',
    diagnosis: { cause: 'c', new_method: 'm', points: [], automatic: true },
  }
  const runs = [run({ criterion: 'b' }, 3), run({ criterion: 'b' }, 2), run(visual, 1)]
  expect(repetitionStop(runs, 'run-3', state)?.state.stopped?.user_only).toBe(true)
})

const failedWith = (index: number, fields: { checks?: object[]; criteria?: object[] }) => ({
  ...run('no-verdict', index),
  failure_kind: 'check' as const,
  checks_json: JSON.stringify(fields.checks ?? []),
  qa_criteria_json: JSON.stringify(fields.criteria ?? []),
})

test('una herramienta ausente junto a otro fallo no es un rechazo repetido', () => {
  const attempt = (index: number, error: string) =>
    failedWith(index, {
      checks: [
        { cmd: 'bun run build', exitCode: 1, stderr: error },
        {
          cmd: 'sh check.sh',
          exitCode: 127,
          stderr: 'check.sh: line 2: magick: command not found',
        },
      ],
    })
  expect(findRepetition([attempt(1, 'missing import'), attempt(0, 'bad type')])).toBeNull()
})

test('un criterio de archivo cuenta por sí mismo aunque fallen otros', () => {
  const attempt = (index: number, files: string[]) =>
    failedWith(index, {
      checks: [{ cmd: 'criteria:file', exitCode: 1, stderr: files.join() }],
      criteria: files.map((text) => ({
        text,
        kind: 'file',
        pass: false,
        evidence: { source: 'check', detail: 'file not found' },
      })),
    })
  expect(findRepetition([attempt(1, ['logo', 'brand']), attempt(0, ['logo'])])?.label).toBe('logo')
})

test('on/off no es una ruta, y las carpetas del intento no cambian el check', () => {
  const failed = (index: number, cmd: string, stderr: string) =>
    failedWith(index, { checks: [{ cmd, exitCode: 1, stderr }] })
  expect(
    findRepetition([
      failed(1, 'bun test', 'Error: expected on/off'),
      failed(0, 'bun test', 'Error: expected yes/no'),
    ]),
  ).toBeNull()
  const lint = (pkg: string) => `bun run lint --root packages/${pkg}`
  expect(findRepetition([failed(1, lint('a'), 'bad'), failed(0, lint('b'), 'bad')])).toBeNull()
  const web = (n: number) => `bun run verify-web.ts --root /tmp/w${n} --out '/tmp/a ${n}/x'`
  expect(findRepetition([failed(1, web(1), 'blank'), failed(0, web(0), 'blank')])?.count).toBe(2)
})

test('agotar los intentos tras un método nuevo automático deja la tarea al usuario', () => {
  const diagnosis = { cause: 'c', new_method: 'm', points: [], automatic: true }
  const task = { status: 'failed_permanent', retry_count: 3, repetition: { diagnosis } }
  expect(stoppedState(task)).toEqual({ user_only: true })
  expect(stoppedState({ ...task, status: 'failed', retry_count: 2 })).toBeUndefined()
})

test('sin salida, otro código de salida es otro fallo', () => {
  const silent = (index: number, exitCode: number) =>
    failedWith(index, { checks: [{ cmd: 'node verify.js', exitCode }] })
  expect(findRepetition([silent(1, 2), silent(0, 1)])).toBeNull()
  expect(findRepetition([silent(1, 1), silent(0, 1)])?.count).toBe(2)
})
