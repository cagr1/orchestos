import { posix } from 'node:path'
import { harnessText } from '../prompts/run-text.ts'

export type IntegritySignal = {
  kind: 'reexport-shell' | 'minified-line' | 'test-tamper' | 'check-tamper'
  path: string
  detail: string
  warning?: true
}

const reexportExtension = /\.(ts|tsx|js|jsx|mjs)$/
const codeExtension = /\.(ts|tsx|js|jsx|mjs|css|scss|html|vue|svelte)$/
const shellLine =
  /^\s*(import\s.+\sfrom\s|export\s+(\*|\{[^}]*\}|default\s+[A-Za-z_$][\w$]*)\s*(from\s.+)?;?\s*$)/
const assertPattern = /\b(expect|assert)\s*[.(]/g
const skipPattern = /\.(skip|only)\s*\(|\bx(it|describe|test)\s*\(/g
const checkConfig =
  /^(biome\.jsonc?|\.eslintrc(\..+)?|eslint\.config\..+|vitest\.config\..+|jest\.config\..+)$/
const strictEnabled = /"strict"\s*:\s*true\b/

function isReexportShell(path: string, after: string): boolean {
  if (!reexportExtension.test(path)) return false

  const lines = after
    .replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\/\/[^\r\n]*|\/\*[\s\S]*?\*\//g, (token) =>
      token.startsWith('/') ? token.replace(/[^\r\n]/g, '') : token,
    )
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
  const exports = lines.filter((line) => /^export\s/.test(line))
  const isBarrel =
    posix.basename(path).startsWith('index.') &&
    exports.filter((line) => /\sfrom\s/.test(line)).length >= 2

  return (
    !isBarrel &&
    lines.length <= 3 &&
    exports.length > 0 &&
    lines.every((line) => shellLine.test(line))
  )
}

function longestLine(source: string): { number: number; length: number } {
  const longest = { number: 1, length: 0 }
  for (const [index, line] of source.split(/\r?\n/).entries()) {
    if (line.length > longest.length) {
      longest.number = index + 1
      longest.length = line.length
    }
  }
  return longest
}

function testTamperSignals(path: string, before: string, after: string | null): IntegritySignal[] {
  if (after === null) return [{ kind: 'test-tamper', path, detail: 'test borrado' }]
  const signals: IntegritySignal[] = []
  const assertsBefore = before.match(assertPattern)?.length ?? 0
  const assertsAfter = after.match(assertPattern)?.length ?? 0
  if (assertsAfter < assertsBefore) {
    signals.push({
      kind: 'test-tamper',
      path,
      detail: `asserts ${assertsBefore}→${assertsAfter}`,
      warning: true,
    })
  }
  const skipsBefore = before.match(skipPattern)?.length ?? 0
  const skipsAfter = after.match(skipPattern)?.length ?? 0
  if (skipsAfter > skipsBefore) {
    signals.push({ kind: 'test-tamper', path, detail: `skip/only ${skipsBefore}→${skipsAfter}` })
  }
  return signals
}

export function detectIntegrity(input: {
  files: Array<{ path: string; before: string | null; after: string | null }>
  declaredOutputs: string[]
  projectHasLongLines?: (ext: string) => boolean
}): IntegritySignal[] {
  const signals: IntegritySignal[] = []
  for (const { path, before, after } of input.files) {
    const basename = posix.basename(path)
    if (before === null && after !== null && isReexportShell(path, after)) {
      signals.push({
        kind: 'reexport-shell',
        path,
        detail: 'solo imports y reexports',
        warning: true,
      })
    }

    if (
      after !== null &&
      codeExtension.test(path) &&
      !basename.includes('.min.') &&
      !/(^|\/)(dist|build)\//.test(path) &&
      !/^(?:bun\.lockb?|package-lock\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml|yarn\.lock)$/.test(
        basename,
      )
    ) {
      const line = longestLine(after)
      if (
        line.length > 400 &&
        (before === null
          ? !input.projectHasLongLines?.(posix.extname(path).slice(1).toLowerCase())
          : longestLine(before).length <= 400)
      ) {
        signals.push({
          kind: 'minified-line',
          path,
          detail: `línea ${line.number}: ${line.length} car.`,
          warning: true,
        })
      }
    }

    if (before === null || before === after) continue
    if (/(\.test\.|\.spec\.|(^|\/)__tests__\/)/.test(path)) {
      signals.push(...testTamperSignals(path, before, after))
    }

    const lowersStrict =
      /^tsconfig.*\.json$/.test(basename) &&
      strictEnabled.test(before) &&
      !strictEnabled.test(after ?? '')
    if (
      (lowersStrict || checkConfig.test(basename) || path.startsWith('.orchestos/checks')) &&
      !input.declaredOutputs.some((output) => output === path || new Bun.Glob(output).match(path))
    ) {
      signals.push({
        kind: 'check-tamper',
        path,
        detail: lowersStrict
          ? 'strict eliminado'
          : after === null
            ? 'config borrada'
            : 'config modificada',
      })
    }
  }
  return signals
}

const integrityText: Record<IntegritySignal['kind'], string> = {
  'reexport-shell': 'integrity-reexport',
  'minified-line': 'integrity-minified',
  'test-tamper': 'integrity-test-tamper',
  'check-tamper': 'integrity-check-tamper',
}

export function formatIntegrityReason(signals: IntegritySignal[]): string {
  return signals
    .map(({ kind, path, detail }) => harnessText(integrityText[kind], { path, detail }))
    .join('\n')
}
