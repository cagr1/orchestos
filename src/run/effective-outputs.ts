import { normalizeRelPath } from './path-policy.ts'

const BUILD_SEGMENTS = new Set([
  'dist',
  '.next',
  '.nuxt',
  '.svelte-kit',
  '.vite',
  '.turbo',
  'coverage',
  '.cache',
])

export function isProtectedPath(path: string): boolean {
  const root = normalizeRelPath(path).split('/')[0]?.toLowerCase()
  return root === '.git' || root === '.orchestos' || root === 'orchestos.config.yaml'
}

export function isBuildArtifact(path: string, declared: readonly string[]): boolean {
  const normalized = normalizeRelPath(path)
  if (declared.some((entry) => normalizeRelPath(entry) === normalized)) return false
  return (
    normalized.endsWith('.tsbuildinfo') ||
    normalized
      .split('/')
      .some(
        (part, index) =>
          BUILD_SEGMENTS.has(part) || (index === 0 && (part === 'build' || part === 'out')),
      )
  )
}

export function resolveEffectiveOutputs(
  declared: readonly string[],
  changedPaths: readonly string[],
) {
  const outputs = new Set(declared.map(normalizeRelPath))
  const changed = new Set(changedPaths.map(normalizeRelPath))
  const protectedHits: string[] = []
  for (const path of changed) {
    if (isProtectedPath(path)) protectedHits.push(path)
    else if (!isBuildArtifact(path, declared)) outputs.add(path)
  }
  return {
    outputs: [...outputs],
    protectedHits,
    untouchedDeclared: [...new Set(declared.map(normalizeRelPath))].filter(
      (path) => !changed.has(path),
    ),
  }
}
