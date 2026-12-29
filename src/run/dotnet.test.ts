import { afterAll, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { defaultChecksFor } from './checks.ts'
import {
  detectDotnet,
  dotnetUnverified,
  findDotnetSdk,
  fitDotnetOutput,
  parseListeningPorts,
} from './dotnet.ts'
import { runVerification, verificationSandboxProfile } from './verification.ts'

const roots: string[] = []
afterAll(() => roots.forEach((root) => rmSync(root, { recursive: true, force: true })))

function project(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'orchestos-dotnet-test-'))
  roots.push(root)
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, name)), { recursive: true })
    writeFileSync(join(root, name), content)
  }
  return root
}

const TESTS = '<PackageReference Include="Microsoft.NET.Test.Sdk" />'
const erp = { 'Erp.sln': '', 'src/A/A.csproj': '<Project/>', 'tests/T/T.csproj': TESTS }
const verify = (root: string, dotnetSdk: string | null = null) =>
  runVerification(root, 'test', { sandboxAvailable: () => true, dotnetSdk })

test('elige la solución más cercana a la raíz e ignora lo compilado', () => {
  const root = project({ ...erp, 'src/Otra.sln': '', 'src/A/bin/B.csproj': TESTS })
  expect(detectDotnet(root)).toEqual({
    targets: ['Erp.sln'],
    hasTests: true,
    testingPlatform: false,
  })
  expect(detectDotnet(project({ 'a.ts': '' }))).toBeNull()
})

test('una solución que deja fuera proyectos de otra es ambigua; la que los abarca, no', () => {
  const app = { 'src/A/A.csproj': TESTS, 'web/W.csproj': TESTS }
  const web = '<Project Path="W.csproj" />'
  expect(
    detectDotnet(
      project({ ...app, 'A.slnx': '<Project Path="src/A/A.csproj" />', 'web/W.slnx': web }),
    )?.targets,
  ).toEqual(['A.slnx', 'web/W.slnx'])
  const both = 'Project = "A", "src\\A\\A.csproj"\nProject = "W", "web\\W.csproj"'
  expect(detectDotnet(project({ ...app, 'All.sln': both, 'web/W.slnx': web }))?.targets).toEqual([
    'All.sln',
  ])
})

test('lo que no se puede comprobar se deniega con su motivo', async () => {
  await expect(verify(project(erp))).rejects.toThrow('the .NET SDK is not installed')
  await expect(verify(project({ ...erp, 'B.sln': '' }))).rejects.toThrow('several .NET solutions')
  await expect(verify(project({ 'A.csproj': '<Project/>' }))).rejects.toThrow('no test project')
  const runner = '{"test":{"runner":"Microsoft.Testing.Platform"}}'
  await expect(verify(project({ ...erp, 'global.json': runner }))).rejects.toThrow('not supported')
})

test('ni cero pruebas ni un entorno incompleto cuentan como resultado del código', () => {
  expect(dotnetUnverified('test', 0, 'Total tests: 2\n     Passed: 2')).toBeNull()
  expect(dotnetUnverified('test', 1, 'Total tests: 2\n     Failed: 1')).toBeNull()
  expect(dotnetUnverified('test', 1, 'A.cs(1,1): error CS1002: ; expected')).toBeNull()
  expect(dotnetUnverified('test', 0, 'Passed!  - Failed: 0, Total:     2, D')).toBeNull()
  expect(dotnetUnverified('test', 145, 'Requested SDK version: 8.0.1')).toContain('8.0.1')
  expect(dotnetUnverified('test', 0, 'Restored A.csproj')).toBe('no tests ran')
  expect(dotnetUnverified('test', 1, 'No test is available in T.dll')).toBe('no tests ran')
  expect(dotnetUnverified('build', 0, 'Build succeeded.')).toBeNull()
  expect(dotnetUnverified('build', 1, 'error NU1301: Unable to load')).toContain('dotnet restore')
  expect(dotnetUnverified('test', 1, 'error NETSDK1045: The current')).toContain('SDK')
})

test('al recortar se conservan los fallos', () => {
  const output = `  Failed Regla [5 ms]\n${'  Passed Otra [1 ms]\n'.repeat(50)}Total tests: 51`
  expect(fitDotnetOutput(output, 5000)).toBe(output)
  expect(fitDotnetOutput(output, 200)).toBe('  Failed Regla [5 ms]\nTotal tests: 51')
  const long = `  Failed Precio [5 ms]\n${'x'.repeat(8500)}\nTotal tests: 1`
  const cut = fitDotnetOutput(long, 8000)
  expect(cut).toContain('Failed Precio')
  expect(cut).toEndWith('Total tests: 1')
  expect(cut.length).toBeLessThanOrEqual(8000)
})

test('los puertos ya ocupados quedan cerrados', () => {
  const netstat = `tcp4  0  0  127.0.0.1.4242  *.*  LISTEN
tcp46 0  0  *.5432  *.*  LISTEN
tcp4  0  0  127.0.0.1.50000  127.0.0.1.4242  ESTABLISHED`
  expect(parseListeningPorts(netstat)).toEqual([4242, 5432])
  const profile = verificationSandboxProfile('/tmp/x', [], [], undefined, [5432])
  expect(profile).toContain('(deny network-outbound (remote tcp4 "localhost:5432"))')
  expect(verificationSandboxProfile('/tmp/x')).not.toContain('network')
})

test('la vía delegada recibe la misma comprobación', () => {
  const root = project(erp)
  expect(defaultChecksFor(['src/A/A.cs'], root).map((check) => check.cmd)).toEqual([
    'dotnet test Erp.sln -- RunConfiguration.TreatNoTestsAsError=true',
  ])
  expect(defaultChecksFor(['README.md'], root)).toEqual([])
  const plain = project({ 'A.csproj': '<Project/>' })
  expect(defaultChecksFor(['A.cs'], plain).map((check) => check.cmd)).toEqual([
    'dotnet build A.csproj',
  ])
})

test('el SDK se reconoce por su contenido, también con la forma de Homebrew', () => {
  const root = project({ 'bin/dotnet': '', 'libexec/dotnet': '', 'libexec/sdk/x': '' })
  expect(findDotnetSdk('/nada', () => join(root, 'bin/dotnet'))).toEndWith(join(root, 'libexec'))
})
