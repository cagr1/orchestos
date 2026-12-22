#!/usr/bin/env bun
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { quotaBlockers, readClaudeQuota } from './run.mjs'

export const requests = [
  'el numero grande de cada paso casi no se ve porque solo tiene borde, ponlo relleno con el mismo dorado de la linea y un poco mas grande',
  'crea una pagina nueva historia.html que cuente la historia del local en tres parrafos cortos con el mismo estilo de esta captura, y que se llegue desde el pie de pagina. que el titulo diga exactamente DE LA VENTANA AL PLATO',
  'en el celular el menu no hace nada cuando lo toco, arreglalo',
  'la foto del local se ve muy oscura, hazme una version mas clara y usala en la pagina',
  'que pasa si alguien entra con el internet muy lento, se ve algo o queda en blanco?',
]

const DAY = /^\d{4}-\d{2}-\d{2}$/
export const numberOrNull = (value) => (Number.isFinite(value) ? value : null)
export const json = (value) => `${JSON.stringify(value, null, 2)}\n`

export function parseArgs(args, today = new Date().toISOString().slice(0, 10)) {
  const options = { only: [1, 2, 3, 4, 5], sides: ['A', 'B'], runs: 2, date: today }
  for (let i = 0; i < args.length; i += 2) {
    const [flag, value] = args.slice(i, i + 2)
    if (flag === '--only' && /^[1-5](,[1-5])*$/.test(value))
      options.only = [...new Set(value.split(',').map(Number))]
    else if (flag === '--side' && ['A', 'B'].includes(value)) options.sides = [value]
    else if (flag === '--runs' && /^[1-9]\d*$/.test(value) && Number.isSafeInteger(Number(value)))
      options.runs = Number(value)
    else if (flag === '--date' && DAY.test(value)) options.date = value
    else throw new Error(`Argumento inválido: ${flag} ${value ?? ''}`)
  }
  return options
}

export function gapsBetween(start, end, activity, steps) {
  const points = [start, end, ...activity]
  for (const step of steps) {
    const at = Date.parse(step.started_at)
    points.push(at, at + (step.duration_ms ?? 0))
  }
  const ordered = points.filter((at) => at >= start && at <= end).sort((a, b) => a - b)
  return ordered.slice(1).flatMap((at, index) => {
    const from = ordered[index]
    return at - from > 20_000
      ? [{ started_at: new Date(from).toISOString(), duration_ms: at - from }]
      : []
  })
}

async function readResult(dir) {
  try {
    return JSON.parse(await readFile(path.join(dir, 'result.json'), 'utf8'))
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
    return null
  }
}

async function archivePartial(dir, output) {
  const archive = await mkdtemp(path.join(output, '.interrumpida-'))
  try {
    await rename(dir, path.join(archive, path.basename(dir)))
  } catch (error) {
    await rm(archive, { recursive: true })
    if (error.code !== 'ENOENT') throw error
  }
}

export async function compare({
  output,
  options,
  readQuota,
  execute,
  signal = new AbortController().signal,
  tempRoot = tmpdir(),
}) {
  await mkdir(output, { recursive: true })
  const checkQuota = () => quotaBlockers({ reading: readQuota(), now: new Date() }, 30)
  for (const request of options.only) {
    for (const side of options.sides) {
      const durations = []
      let total = options.runs
      for (let attempt = 1; attempt <= total; attempt++) {
        signal.throwIfAborted()
        const dir = path.join(output, `${request}-${side}-${attempt}`)
        let result = await readResult(dir)
        if (!result?.complete) {
          let blockers = checkQuota()
          if (blockers.length) return { paused: blockers }
          await archivePartial(dir, output)
          await mkdir(dir)
          const temp = await mkdtemp(path.join(tempRoot, 'orchestos-compare-'))
          const controller = new AbortController()
          const runSignal = AbortSignal.any([signal, controller.signal])
          const quotaTimer = setInterval(() => {
            try {
              blockers = checkQuota()
            } catch (error) {
              blockers = [error.message]
            }
            if (blockers.length) controller.abort(new Error(blockers.join('\n')))
          }, 60_000)
          try {
            result = await execute({ request, side, attempt, dir, temp, signal: runSignal })
          } finally {
            clearInterval(quotaTimer)
            await rm(temp, { recursive: true, force: true })
          }
          await writeFile(path.join(dir, 'result.tmp'), json(result))
          await rename(path.join(dir, 'result.tmp'), path.join(dir, 'result.json'))
          if (blockers.length) return { paused: blockers }
          signal.throwIfAborted()
          if (!result.complete) throw new Error(`${dir}: ${result.error ?? 'corrida incompleta'}`)
        }
        durations.push(result.elapsed_ms)
        if (
          attempt === 2 &&
          options.runs === 2 &&
          durations.every(Number.isFinite) &&
          Math.max(...durations) > 1.5 * Math.min(...durations)
        )
          total = 3
      }
    }
  }
  return { paused: [] }
}

async function main() {
  const options = parseArgs(process.argv.slice(2))
  const repo = fileURLToPath(new URL('../../', import.meta.url))
  process.chdir(repo)
  const root = path.join(homedir(), '.orchestos/e2e/compare')
  await mkdir(root, { recursive: true })
  const lock = path.join(root, '.running')
  await mkdir(lock)
  const controller = new AbortController()
  const interrupt = () => controller.abort(new Error('Corrida interrumpida'))
  process.once('SIGINT', interrupt)
  process.once('SIGTERM', interrupt)
  try {
    await writeFile(path.join(lock, 'pid'), `${process.pid}\n`)
    const { execute } = await import('./compare-live.mjs')
    const output = path.join(root, options.date)
    const { paused } = await compare({
      output,
      options,
      readQuota: readClaudeQuota,
      execute,
      signal: controller.signal,
    })
    if (paused.length) {
      process.stderr.write(`Pausado: ${paused.join('; ')}\nReanudar con --date ${options.date}\n`)
      process.exitCode = 1
    } else process.stdout.write(`${output}\n`)
  } finally {
    process.off('SIGINT', interrupt)
    process.off('SIGTERM', interrupt)
    await rm(lock, { recursive: true, force: true })
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  main()
    .catch((error) => {
      process.stderr.write(`${error.message}\n`)
      process.exitCode = 1
    })
    // Un navegador atascado deja el proceso vivo con todo ya guardado.
    .finally(() => process.exit())
