import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { dirname, join, posix } from 'node:path'
import { glob } from 'glob'

const IGNORE = ['**/node_modules/**', '**/bin/**', '**/obj/**', '**/.*/**']
const TEST_PROJECT = /Microsoft\.NET\.Test\.Sdk|MSTest\.Sdk|<IsTestProject>\s*true/i
/** Sin esto VSTest sale con 0 aunque no ejecute ninguna prueba. */
const NO_TESTS_IS_ERROR = ['--', 'RunConfiguration.TreatNoTestsAsError=true']

export interface DotnetProject {
  /** Solución que abarca a las demás, o proyecto más cercano a la raíz; más de uno es ambiguo. */
  targets: string[]
  hasTests: boolean
  testingPlatform: boolean
}

export function detectDotnet(root: string): DotnetProject | null {
  const find = (pattern: string, maxDepth: number) =>
    glob.sync(pattern, { cwd: root, maxDepth, ignore: IGNORE, posix: true, nodir: true }).sort()
  const projects = find('**/*.{csproj,fsproj,vbproj}', 6)
  if (!projects.length) return null
  const solutions = find('**/*.{sln,slnx}', 3)
  const depth = (path: string) => path.split('/').length
  const read = (path: string) => {
    try {
      return readFileSync(join(root, path), 'utf-8')
    } catch {
      return ''
    }
  }
  const nearest = (paths: string[]) => {
    const least = Math.min(...paths.map(depth))
    return paths.filter((path) => depth(path) === least)
  }
  const members = new Map(
    solutions.map((path) => [
      path,
      [...read(path).matchAll(/"([^"]+\.(?:cs|fs|vb)proj)"/gi)].map((match) =>
        posix.join(posix.dirname(path), (match[1] ?? '').replaceAll('\\', '/')),
      ),
    ]),
  )
  const all = [...members.values()].flat()
  const complete = solutions.filter((path) =>
    all.every((item) => members.get(path)?.includes(item)),
  )
  return {
    // Una solución que deja fuera proyectos de otra daría un verde ajeno al cambio.
    targets: solutions.length
      ? complete.length
        ? nearest(complete)
        : solutions
      : nearest(projects),
    hasTests: [...projects, ...find('**/Directory.*.props', 6)].some((path) =>
      TEST_PROJECT.test(read(path)),
    ),
    testingPlatform: /"runner"\s*:\s*"Microsoft\.Testing\.Platform"/i.test(read('global.json')),
  }
}

export function dotnetArgs(check: 'build' | 'test', target: string): string[] {
  return check === 'build' ? ['build', target] : ['test', target, ...NO_TESTS_IS_ERROR]
}

/** Un solo nodo: los demás se hablan por tuberías en `/tmp`, fuera del aislamiento. */
export function isolatedDotnetArgs(check: 'build' | 'test', target: string): string[] {
  const single = ['-m:1', '-nodeReuse:false']
  return check === 'build'
    ? ['build', target, ...single]
    : ['test', target, ...single, '--logger', 'console;verbosity=normal', ...NO_TESTS_IS_ERROR]
}

export function findDotnetSdk(
  home: string,
  locate: (binary: string) => string | null = (binary) => Bun.which(binary),
): string | null {
  const found = [
    locate('dotnet'),
    '/usr/local/share/dotnet/dotnet',
    join(home, '.dotnet/dotnet'),
  ].filter((path): path is string => !!path && existsSync(path))
  for (const path of found) {
    const folder = dirname(realpathSync(path))
    // Homebrew deja un lanzador en `bin` y el SDK en `libexec`.
    for (const root of [folder, join(folder, '../libexec')])
      if (existsSync(join(root, 'sdk')) && existsSync(join(root, 'dotnet')))
        return realpathSync(root)
  }
  return null
}

const ENVIRONMENT_FAILURES: [RegExp, string][] = [
  [
    /error NU1301\b/,
    'NuGet packages are missing from the local cache; run `dotnet restore` in the project first',
  ],
  [
    /error NETSDK1045\b/,
    'the installed .NET SDK does not support the target framework of the project',
  ],
  [/error NETSDK1100\b/, 'the project targets Windows and cannot be built on this system'],
  [/error NETSDK1147\b/, 'a .NET workload required by the project is not installed'],
  [
    /You must install or update \.NET to run this application/,
    'the .NET runtime required by the project is not installed',
  ],
]

export function dotnetEnvironmentFailure(exitCode: number, output: string): string | null {
  if (exitCode === 0) return null
  const sdk = /Requested SDK version: (\S+)/.exec(output)?.[1]
  if (sdk) return `the project requires .NET SDK ${sdk}, which is not installed`
  return ENVIRONMENT_FAILURES.find(([pattern]) => pattern.test(output))?.[1] ?? null
}

/** Motivo por el que la salida no dice nada del código: falta algo del entorno o no se ejecutó ninguna prueba. */
export function dotnetUnverified(
  check: 'build' | 'test',
  exitCode: number,
  output: string,
): string | null {
  const environment = dotnetEnvironmentFailure(exitCode, output)
  if (environment) return environment
  if (check !== 'test' || /^\s*Total tests: [1-9]|\bTotal:\s+[1-9]/im.test(output)) return null
  const none = /No test (is available|matches the given)/.test(output)
  return exitCode === 0 || none ? 'no tests ran' : null
}

/** Los nombres de las pruebas que pasan son evidencia, pero no pueden desplazar a los fallos. */
export function fitDotnetOutput(output: string, limit: number): string {
  if (output.length <= limit) return output
  const rest = output.replace(/^\s+Passed .*\n/gm, '')
  if (rest.length <= limit) return rest
  const failed = (rest.match(/^\s+Failed .*$/gm) ?? []).join('\n').slice(0, Math.floor(limit / 4))
  return `${failed}\n…\n${rest.slice(-(limit - failed.length - 3))}`
}

/** Puertos locales ya ocupados (dashboard, bases de datos): la prueba no debe alcanzarlos. */
export function parseListeningPorts(netstat: string): number[] {
  const ports = netstat
    .split('\n')
    .filter((line) => /\bLISTEN\b/.test(line))
    .map((line) => Number(line.trim().split(/\s+/)[3]?.split('.').pop()))
    .filter((port) => Number.isInteger(port) && port > 0)
  return [...new Set(ports)]
}
