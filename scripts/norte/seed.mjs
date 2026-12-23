#!/usr/bin/env bun
// Recall con fallos sembrados: cuánto de un fallo puesto a propósito caza la escalera determinista.
import { createHash } from 'node:crypto'
import { constants, existsSync, realpathSync, rmSync, statSync } from 'node:fs'
import {
  copyFile,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  readlink,
  symlink,
  unlink,
  writeFile,
} from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { parse } from 'yaml'
import { BROWSER_UNAVAILABLE_EXIT } from '../../src/browser/launch.ts'
import {
  defaultChecksFor,
  roadmapChecksFor,
  runOneCheck,
  webVerifyChecksFor,
} from '../../src/run/checks.ts'
import {
  commandChecks,
  describeFailure,
  resolveFileCriteria,
  webCriteria,
} from '../../src/run/criteria.ts'
import { killAllTrees } from '../../src/run/process-tree.ts'
import { validateTasksFile } from '../../src/tasks/schema.ts'
import { detectWeb, servedTaskWebPages } from '../../src/verify/web.ts'

export const KINDS = ['image', 'route', 'handler', 'text']

const IMAGE = 'png|jpe?g|webp|gif|svg|avif'
const SOURCE = /\.(html?|[cm]?[jt]sx?|css|vue|svelte)$/i
const MARKUP = /\.(html?|[jt]sx|vue|svelte)$/i
const SEEDED_TEXT = 'XSEEDX'
/** Lo que hace una persona: perder un `resize` o un `error` no es un fallo que alguien reporte. */
const USER_EVENT =
  /^(click|dblclick|submit|change|input|key(down|up|press)|pointer(down|up)|mouse(down|up|enter|over)|touch(start|end)|toggle)$/

/** Archivos regulares (sin seguir enlaces) bajo `root`, en rutas relativas ordenadas. */
async function walk(root, skip, dir = '') {
  const files = []
  for (const entry of await readdir(path.join(root, dir), { withFileTypes: true })) {
    const rel = dir ? `${dir}/${entry.name}` : entry.name
    if (skip(entry.name, rel)) continue
    if (entry.isDirectory()) files.push(...(await walk(root, skip, rel)))
    else if (entry.isFile()) files.push(rel)
  }
  return files.sort()
}

const ignored = (name) => ['node_modules', '.git', '.orchestos'].includes(name)
const treeSkip = (name, rel) => ignored(name) || rel === 'dist'

export async function hashTree(root) {
  const hash = createHash('sha256')
  for (const rel of await walk(root, treeSkip)) {
    hash.update(`${rel}\0`)
    hash.update(
      createHash('sha256')
        .update(await readFile(path.join(root, rel)))
        .digest(),
    )
  }
  return hash.digest('hex')
}

/**
 * Copia por clon (copy-on-write donde el disco lo admite): lo que un build escriba no llega al original.
 * Un enlace absoluto hacia el original se reescribe relativo para que tampoco se escriba a través de él.
 */
export async function copyTree(from, to, root = from, target = to) {
  await mkdir(to, { recursive: true })
  for (const entry of await readdir(from, { withFileTypes: true })) {
    if (entry.name === '.git' || entry.name === '.orchestos') continue
    const source = path.join(from, entry.name)
    const dest = path.join(to, entry.name)
    if (entry.isDirectory()) await copyTree(source, dest, root, target)
    else if (entry.isFile()) await copyFile(source, dest, constants.COPYFILE_FICLONE)
    else if (entry.isSymbolicLink()) {
      // Dependencias compartidas: un build de la copia escribiría en ellas a través del enlace.
      if (entry.name === 'node_modules' && existsSync(source)) {
        await copyTree(realpathSync(source), dest)
        continue
      }
      let link = await readlink(source)
      const rel = path.relative(root, link)
      if (path.isAbsolute(link) && !rel.startsWith('..') && !path.isAbsolute(rel))
        link = path.relative(to, path.join(target, rel))
      await symlink(link, dest)
    }
  }
}

function pick(candidates, hash, kind) {
  const seed = createHash('sha256').update(`${hash}:${kind}`).digest('hex').slice(0, 12)
  return candidates[Number.parseInt(seed, 16) % candidates.length]
}

/** Los comentarios no se ven: se tapan sin mover las posiciones. */
const visible = (text) => text.replace(/<!--[\s\S]*?-->/g, (comment) => ' '.repeat(comment.length))

/** Con tareas, solo lo que ellas hicieron: el verificador no promete nada del resto. */
async function sources(root, tasks = []) {
  const outputs = tasks.flatMap((task) =>
    (task.output ?? []).map((file) => path.posix.normalize(file)),
  )
  const owned = (rel) =>
    !outputs.length || outputs.some((file) => rel === file || rel.startsWith(`${file}/`))
  const built = detectWeb(root).kind === 'build'
  const files = await walk(
    root,
    (name, rel) => ignored(name) || (built && ['dist', 'build', 'out'].includes(rel)),
  )
  const result = []
  for (const rel of files)
    if (owned(rel) && SOURCE.test(rel) && !/\.(test|spec|config|min)\.|\.d\.ts$/.test(rel))
      result.push({ rel, text: await readFile(path.join(root, rel), 'utf8') })
  return result
}

/** El archivo del proyecto al que apunta `ref` desde `from`, o null. */
function resolveRef(root, from, ref) {
  let clean = ref.split(/[?#]/)[0]
  if (!clean || /^([a-z][a-z0-9+.-]*:|\/\/)/i.test(clean)) return null
  try {
    clean = decodeURIComponent(clean)
  } catch {
    return null
  }
  // `/x` se sirve desde `public/`: una copia igual en la raíz no la ve nadie.
  const bases = [path.join(root, 'public'), root]
  if (!clean.startsWith('/')) bases.unshift(path.join(root, path.dirname(from)))
  for (const base of bases) {
    const candidate = path.join(base, clean)
    try {
      if (!statSync(candidate).isFile()) continue
      const real = realpathSync(candidate)
      if (!path.relative(realpathSync(root), real).startsWith('..')) return real
    } catch {}
  }
  return null
}

const splice = (text, start, end, value) => text.slice(0, start) + value + text.slice(end)

async function mutateImage(root, hash, tasks) {
  const found = new Map()
  const pattern = new RegExp(
    `["'(\`,\\s=]([^"'()\`\\s,=<>]+\\.(?:${IMAGE}))(?=["'()\`\\s,?#])`,
    'gi',
  )
  for (const { rel, text } of await sources(root, tasks)) {
    // Un <meta> no se pinta: borrar su imagen no es un fallo visible.
    for (const match of visible(text)
      .replace(/<meta\b[^>]*>/gi, '')
      .matchAll(pattern)) {
      const file = resolveRef(root, rel, match[1])
      if (file) found.set(path.relative(realpathSync(root), file), file)
    }
  }
  if (!found.size) return { skipped: 'no referenced image file' }
  const target = pick([...found.keys()].sort(), hash, 'image')
  await unlink(found.get(target))
  return { target }
}

async function mutateRoute(root, hash, tasks) {
  const links = []
  for (const { rel, text } of await sources(root, tasks)) {
    if (!MARKUP.test(rel)) continue
    for (const match of visible(text).matchAll(/(<a\b[^<>]*?\shref=(["']))([^"'<>{}]+)\2/gi)) {
      const href = match[3]
      if (!resolveRef(root, rel, href)) continue
      links.push({ rel, text, href, start: match.index + match[1].length })
    }
  }
  if (!links.length) return { skipped: 'no internal link to an existing file' }
  const { rel, text, href, start } = pick(links, hash, 'route')
  const [file] = href.split(/[?#]/)
  const ext = path.posix.extname(file)
  const broken = `${file.slice(0, file.length - ext.length)}-seed-broken${ext}`
  await writeFile(path.join(root, rel), splice(text, start, start + file.length, broken))
  return { target: `${rel}: ${href}` }
}

/** Índice del `}` que cierra el `{` en `open`; -1 si no cierra. */
function closingBrace(text, open) {
  let depth = 0
  let quote = ''
  for (let i = open; i < text.length; i++) {
    const char = text[i]
    if (quote) {
      if (char === '\\') i++
      else if (char === quote) quote = ''
    } else if (char === '"' || char === "'" || char === '`') quote = char
    else if (char === '{') depth++
    else if (char === '}' && --depth === 0) return i
  }
  return -1
}

/**
 * El manejador queda sin efecto pero referenciado y con su tipo: borrarlo lo cazaría `tsc` por variable sin
 * usar, no por el comportamiento que falta.
 */
async function mutateHandler(root, hash, tasks) {
  const handlers = []
  for (const { rel, text } of await sources(root, tasks)) {
    const typed = /\.[cm]?tsx?$/i.test(rel)
    for (const match of text.matchAll(/(addEventListener\(\s*)(["'])([\w:-]+)\2/g)) {
      const [, head, quote, event] = match
      if (!USER_EVENT.test(event)) continue
      const value = `${quote}__seeded__${quote}${typed ? ` as string as '${event}'` : ''}`
      const start = match.index + head.length
      const next = splice(text, start, match.index + match[0].length, value)
      handlers.push({ rel, label: `addEventListener('${event}')`, next, start })
    }
    for (const match of text.matchAll(/\bonClick=\{/g)) {
      const open = match.index + match[0].length - 1
      const close = closingBrace(text, open)
      if (close < 0) continue
      const value = `Math.random() > 2 ? (${text.slice(open + 1, close)}) : undefined`
      const next = splice(text, open + 1, close, value)
      handlers.push({ rel, label: 'onClick', next, start: open })
    }
    if (/\.html?$/i.test(rel))
      for (const match of text.matchAll(/\sonclick=("[^"]*"|'[^']*')/gi)) {
        const next = splice(text, match.index, match.index + match[0].length, '')
        handlers.push({ rel, label: 'onclick attribute', next, start: match.index })
      }
    for (const match of text.matchAll(/\.onclick\s*=(?!=)\s*([^;\n]+?)(?=;|\n|$)/g)) {
      if (match[1].trimEnd().endsWith('{')) continue
      const start = match.index + match[0].length - match[1].length
      const value = `Math.random() > 2 ? (${match[1]}) : null`
      const next = splice(text, start, start + match[1].length, value)
      handlers.push({ rel, label: '.onclick', next, start })
    }
  }
  if (!handlers.length) return { skipped: 'no handler for a user action' }
  const { rel, label, next, start } = pick(handlers, hash, 'handler')
  const line = next.slice(0, start).split('\n').length
  await writeFile(path.join(root, rel), next)
  return { target: `${rel}:${line} ${label}` }
}

async function mutateText(root, hash, tasks) {
  const files = await sources(root, tasks)
  const wanted = []
  for (const task of tasks)
    for (const criterion of task.acceptance_criteria ?? []) {
      if (typeof criterion === 'string' || !criterion.contains) continue
      if (criterion.kind !== 'dom' && criterion.kind !== 'file') continue
      let matches = files.filter((file) => file.text.includes(criterion.contains))
      if (criterion.kind === 'file') {
        const file = resolveRef(root, '.', criterion.path)
        const text = file ? await readFile(file, 'utf8') : ''
        matches = text.includes(criterion.contains)
          ? [{ rel: path.relative(realpathSync(root), file), text }]
          : []
      }
      if (matches.length) wanted.push({ contains: criterion.contains, matches })
    }
  if (wanted.length) {
    const { contains, matches } = pick(wanted, hash, 'text')
    for (const { rel, text } of matches)
      await writeFile(path.join(root, rel), text.replaceAll(contains, SEEDED_TEXT))
    return { target: `"${contains}" in ${matches.map((file) => file.rel).join(', ')}` }
  }
  const headings = []
  for (const { rel, text } of files) {
    if (!MARKUP.test(rel)) continue
    for (const match of visible(text).matchAll(
      /(<h1\b[^>]*>(?:\s|<[^<>]+>)*)([^<>{}]*[^<>{}\s])/gi,
    ))
      headings.push({ rel, text, old: match[2], start: match.index + match[1].length })
  }
  if (!headings.length) return { skipped: 'no criterion text and no <h1> with literal text' }
  const { rel, text, old, start } = pick(headings, hash, 'text')
  await writeFile(path.join(root, rel), splice(text, start, start + old.length, SEEDED_TEXT))
  return { target: `${rel}: <h1> "${old}"` }
}

/** Siembra un fallo en `root` (siempre una copia). Devuelve `{ target }` o `{ skipped }`. */
export function mutate(root, kind, hash, tasks = []) {
  const mutations = { image: mutateImage, route: mutateRoute, handler: mutateHandler }
  return kind === 'text' ? mutateText(root, hash, tasks) : mutations[kind](root, hash, tasks)
}

const NETWORK = /\b(ENOTFOUND|EAI_AGAIN|ENETUNREACH)\b/

/** Un fallo del entorno no dice nada del verificador: ni caza ni escape. */
export function environmentFailure(result) {
  const output = `${result.stdout}\n${result.stderr}`
  if (result.verifierFailure) return result.verifierFailure
  if (result.timedOut) return `timed out after ${result.elapsedMs} ms`
  // Sin criterios, verify-web sale 0 con el navegador caído: hay que leerlo del texto.
  const browser = /browser unavailable: .*/.exec(output)
  if (
    result.cmd.includes('verify-web.ts') &&
    (result.exitCode === BROWSER_UNAVAILABLE_EXIT || browser)
  )
    return browser?.[0] ?? 'browser unavailable'
  if (result.exitCode !== 0 && NETWORK.test(output)) return `network: ${NETWORK.exec(output)[1]}`
  return null
}

/** La escalera del harness sobre `root`, sin LLM. Devuelve los fallos; vacío = aprobado. */
export async function runLadder(root, tasks, outDir) {
  const all = tasks.length ? null : await walk(root, treeSkip)
  const units = tasks.length ? tasks : [{ id: null, output: all }]
  const checks = new Map()
  const webChecks = new Map()
  const failures = []
  for (const task of units) {
    const base = task.checks?.length ? task.checks : defaultChecksFor(task.output, root)
    const declared = new Set(base.map((check) => check.cmd))
    const roadmap = roadmapChecksFor(task.output, root).filter((check) => !declared.has(check.cmd))
    for (const check of [...base, ...roadmap, ...commandChecks(task.acceptance_criteria)])
      checks.set(JSON.stringify([check.cmd, check.cwd, check.expect_exit]), check)
    const web = detectWeb(root)
    const pages = web.kind === 'static' ? servedTaskWebPages(task.output, web.dir, root) : undefined
    const criteria = webCriteria(task.acceptance_criteria, pages)
    // Sin HTML propio ni criterios todas miran la portada: con el mismo comando se comprueba una vez.
    const landing = !criteria.length && !task.output.some((file) => /\.html?$/i.test(file))
    for (const check of webVerifyChecksFor(
      root,
      outDir,
      base.some((entry) => /\brun build$/.test(entry.cmd)),
      criteria,
      pages,
      web.kind === 'build' && !landing ? task.output : undefined,
    ))
      webChecks.set(check.cmd, { ...check, task: task.id })
    for (const criterion of resolveFileCriteria(task.acceptance_criteria, root)) {
      if (criterion.pass) continue
      failures.push({
        by: `${task.id} criterion ${criterion.index} file "${criterion.target}"`,
        reason: describeFailure(criterion),
        environment: criterion.verifierFailure ?? null,
      })
    }
  }
  for (const check of [...checks.values(), ...webChecks.values()]) {
    const result = await runOneCheck(check, root)
    const environment = environmentFailure(result)
    if (!environment && result.exitCode === (check.expect_exit ?? 0)) continue
    const output = `${result.stdout}\n${result.stderr}`.replaceAll(root, '.').trim()
    let by = `${check.cwd ? `${check.cwd}: ` : ''}${check.cmd.replaceAll(root, '.')}`
    let findings
    if (check.cmd.includes('verify-web.ts')) {
      const criteria = [...output.matchAll(/^CRITERION (\d+) FAIL (\w+ "[^"\n]*")/gm)].map(
        (match) => `${check.task} criterion ${match[1]} ${match[2]}`,
      )
      const errors = [...output.matchAll(/^ERROR .*/gm)].map((match) => match[0])
      const error = errors[0]
      findings = [...criteria, ...errors]
      by = criteria.length ? criteria.join('; ') : `verify-web${error ? `: ${error}` : ''}`
    }
    failures.push({ by, reason: environment ?? output, environment, findings })
  }
  return failures
}

/** Las medidas cambian entre dos corridas del mismo fallo (`radius (-2.24)`, `×3`); el nombre de un archivo, no. */
const signature = (text) =>
  text.replace(/ \(×\d+\)$/, '').replace(/(?<=[\s(])-?\d+\.\d+(?=[\s),;.]|$)/g, '#')
const signatures = (failure) =>
  (failure.findings?.length ? failure.findings : [failure.by]).map(signature)

/**
 * Solo cuenta el fallo que se repite: una web con una carrera propia falla según la carga de la
 * máquina, y eso haría roto un proyecto sano o cazado un fallo que nadie vio. `run` parte de una
 * copia limpia: lo que el primer intento deje escrito cambiaría el segundo.
 */
export async function confirmedFailures(run) {
  const first = await run()
  if (!first.length) return { failures: [], intermittent: [] }
  const second = await run()
  // Un reintento que muere por el entorno no confirma nada: queda como error, no como cazado.
  const environment = second.filter((failure) => failure.environment)
  const seen = new Set(second.filter((failure) => !failure.environment).flatMap(signatures))
  const repeats = (failure) => signatures(failure).some((entry) => seen.has(entry))
  if (environment.length && !first.some(repeats)) return { failures: environment, intermittent: [] }
  return {
    failures: first.filter(repeats).map((failure) => {
      const same = failure.findings?.filter((entry) => seen.has(signature(entry)))
      return same?.length && !failure.environment ? { ...failure, by: same.join('; ') } : failure
    }),
    intermittent: first.filter((failure) => !repeats(failure)),
  }
}

export async function loadDoneTasks(projectDir, tasksFile) {
  const file =
    tasksFile ??
    ['.orchestos/tasks.yaml', 'tasks.yaml']
      .map((name) => path.join(projectDir, name))
      .find((name) => existsSync(name))
  if (!file) return []
  const { tasks } = validateTasksFile(parse(await readFile(file, 'utf8')))
  return tasks.filter((task) => task.status === 'done')
}

/** Corre `use` sobre una copia temporal que se borra siempre, también con Ctrl-C. */
async function inCopy(projectDir, use) {
  let temp
  const onSignal = () => {
    killAllTrees()
    if (temp) rmSync(temp, { recursive: true, force: true })
    process.exit(130)
  }
  process.once('SIGINT', onSignal)
  process.once('SIGTERM', onSignal)
  try {
    temp = realpathSync(await mkdtemp(path.join(tmpdir(), 'orchestos-seed-')))
    const root = path.join(temp, 'project')
    await copyTree(projectDir, root)
    return await use(root, path.join(temp, 'verify'))
  } finally {
    if (temp) rmSync(temp, { recursive: true, force: true })
    process.off('SIGINT', onSignal)
    process.off('SIGTERM', onSignal)
  }
}

/** No hay dónde sembrar ese fallo. */
class Skipped extends Error {}

/**
 * @param {string} projectDir
 * @param {{ tasksFile?: string, out?: string, ladder?: typeof runLadder }} [options]
 */
export async function seed(projectDir, { tasksFile, out, ladder = runLadder } = {}) {
  const project = realpathSync(projectDir)
  const tasks = await loadDoneTasks(project, tasksFile)
  /** @type {Record<string, any>} */
  const report = {
    project,
    baseline: 'pass',
    seeded: 0,
    caught: 0,
    skipped: 0,
    errors: 0,
    recall: null,
    intermittent: [],
    mutations: [],
  }
  /** @param {(root: string) => Promise<unknown>} [prepare] */
  const measure = async (prepare) => {
    const { failures, intermittent } = await confirmedFailures(() =>
      inCopy(project, async (root, outDir) => {
        await prepare?.(root)
        return ladder(root, tasks, outDir)
      }),
    )
    report.intermittent.push(...intermittent.map(({ by, reason }) => ({ by, reason })))
    return failures
  }
  let broken
  try {
    const failures = await measure()
    if (failures.length)
      broken = failures.map((failure) => `${failure.by}: ${failure.reason}`).join('\n')
  } catch (error) {
    broken = error.message
  }
  if (broken) Object.assign(report, { baseline: 'fail', reason: broken })
  else {
    const hash = await hashTree(project)
    for (const kind of KINDS) {
      const entry = { kind, target: null, status: 'error', by: null, reason: null }
      try {
        let applied
        const failures = await measure(async (root) => {
          applied = await mutate(root, kind, hash, tasks)
          if (applied.skipped) throw new Skipped(applied.skipped)
        })
        entry.target = applied.target
        const caught = failures.find((failure) => !failure.environment)
        const failure = caught ?? failures[0]
        entry.status = caught ? 'caught' : failure ? 'error' : 'missed'
        if (failure) Object.assign(entry, { by: failure.by, reason: failure.reason })
      } catch (error) {
        const status = error instanceof Skipped ? 'skipped' : 'error'
        Object.assign(entry, { status, reason: error.message })
      }
      report.mutations.push(entry)
    }
    const count = (status) => report.mutations.filter((entry) => entry.status === status).length
    report.caught = count('caught')
    report.skipped = count('skipped')
    report.errors = count('error')
    report.seeded = report.caught + count('missed') + report.errors
    const measured = report.caught + count('missed')
    report.recall = measured ? report.caught / measured : null
  }
  const directory =
    out ??
    path.join(
      homedir(),
      '.orchestos/e2e/recall',
      new Date().toISOString().slice(0, 19).replaceAll(':', '-'),
    )
  await mkdir(directory, { recursive: true })
  const file = path.join(directory, 'recall.json')
  await writeFile(file, `${JSON.stringify(report, null, 2)}\n`)
  return { report, file }
}

async function main() {
  const { values, positionals } = parseArgs({
    args: process.argv.slice(2).filter((arg) => arg !== '--'),
    allowPositionals: true,
    options: { tasks: { type: 'string' }, out: { type: 'string' } },
  })
  if (positionals.length !== 1)
    throw new Error('Usage: bun scripts/norte/seed.mjs <project> [--tasks <yaml>] [--out <dir>]')
  const { report, file } = await seed(positionals[0], {
    tasksFile: values.tasks,
    out: values.out && path.resolve(values.out),
  })
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n${file}\n`)
  if (report.baseline !== 'pass') process.exitCode = 1
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((error) => {
    process.stderr.write(`${error.message}\n`)
    process.exitCode = 1
  })
}
