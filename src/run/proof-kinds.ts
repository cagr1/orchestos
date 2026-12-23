import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Criterion, CriterionKind } from '../tasks/schema.ts'
import { criterionText } from '../tasks/schema.ts'
import { detectWeb, WEB_DEPENDENCIES } from '../verify/web.ts'
import { criterionTarget } from './criteria.ts'

const ALWAYS: readonly CriterionKind[] = ['file', 'command', 'visual', 'judgment']
const UI_LIBRARIES = ['react', 'react-dom', 'vue', 'svelte', 'preact', 'solid-js', '@angular/core']

function readJson(path: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(readFileSync(path, 'utf8'))
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

function isMobile(root: string): boolean {
  if (existsSync(join(root, 'pubspec.yaml'))) return true
  if (existsSync(join(root, 'android')) && existsSync(join(root, 'ios'))) return true
  try {
    if (readdirSync(root).some((name) => /\.(xcodeproj|xcworkspace)$/.test(name))) return true
  } catch {}
  const expo = readJson(join(root, 'app.json')).expo
  const platforms =
    expo && typeof expo === 'object' ? (expo as { platforms?: unknown }).platforms : null
  return Array.isArray(platforms) && !platforms.includes('web')
}

function isCommandLine(root: string): boolean {
  const pkg = readJson(join(root, 'package.json'))
  if (!pkg.bin) return false
  const deps = Object.keys({
    ...(pkg.dependencies as object | undefined),
    ...(pkg.devDependencies as object | undefined),
  })
  if (deps.some((name) => WEB_DEPENDENCIES.includes(name) || UI_LIBRARIES.includes(name)))
    return false
  const entry = ['js', 'jsx', 'ts', 'tsx'].some((ext) =>
    existsSync(join(root, 'src', `main.${ext}`)),
  )
  return !entry
}

/**
 * Cada adaptador declara de qué tipo es el proyecto solo con señales positivas: un proyecto vacío o
 * desconocido puede ser la web que la propia tarea va a crear, así que no se le recorta nada.
 */
const NOT_WEB: Array<(root: string) => boolean> = [isMobile, isCommandLine]

export function proofKinds(root: string): Set<CriterionKind> {
  const kinds = new Set<CriterionKind>([...ALWAYS, 'http', 'dom'])
  if (detectWeb(root).kind === 'none' && NOT_WEB.some((adapter) => adapter(root))) {
    kinds.delete('http')
    kinds.delete('dom')
  }
  return kinds
}

/** Los checks se lanzan sin shell (`splitCommand`): una sustitución, tubería o redirección llegaría como texto. */
function needsShell(cmd: string): boolean {
  if (/^\s*!/.test(cmd)) return true
  for (const [part, double, single] of cmd.matchAll(/"([^"]*)"|'([^']*)'|[^\s]+/g)) {
    if (single !== undefined) continue
    if (/\$[({]|\$[A-Z_]{2,}|`/.test(part)) return true
    if (double === undefined && /[|<>;]|&&/.test(part)) return true
  }
  return false
}

/** Error para el agente con el primer criterio que el proyecto no puede probar; `null` si todos pueden. */
export function unprovableCriterion(root: string, criteria: Criterion[]): string | null {
  const kinds = proofKinds(root)
  for (const criterion of criteria) {
    if (typeof criterion === 'string') continue
    if (criterion.kind === 'command' && needsShell(criterion.cmd))
      return `Commands run without a shell, so this one can never pass: ${criterion.cmd}. Use one plain command (with \`expect_exit: 1\` instead of a leading \`!\`), \`sh -c '…'\`, or \`file\` with \`contains\``
    if (kinds.has(criterion.kind)) continue
    const label = `${criterion.kind} "${criterionTarget(criterion) || criterionText(criterion)}"`
    return `This project is not a web app: use \`command\`, \`file\` or \`judgment\` for ${label}`
  }
  return null
}
