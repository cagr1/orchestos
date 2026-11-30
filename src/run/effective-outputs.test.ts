import { describe, expect, it } from 'bun:test'
import { isBuildArtifact, isProtectedPath, resolveEffectiveOutputs } from './effective-outputs.ts'

describe('USO.61 effective outputs', () => {
  it('protects root paths regardless of case and normalized spelling', () => {
    for (const path of [
      '.git/config',
      './.GIT/HEAD',
      '.Orchestos/db.sqlite',
      'ORCHESTOS.CONFIG.YAML',
      '.git',
      '.orchestos',
    ]) {
      expect(isProtectedPath(path)).toBe(true)
    }
    for (const path of [
      'src/.git/config',
      'src/orchestos.config.yaml',
      '.github/workflows/ci.yml',
      '.gitignore',
    ]) {
      expect(isProtectedPath(path)).toBe(false)
    }
  })

  it('filters build artifact segments at their configured depth unless explicitly declared', () => {
    for (const segment of [
      'dist',
      '.next',
      '.nuxt',
      '.svelte-kit',
      '.vite',
      '.turbo',
      'coverage',
      '.cache',
    ]) {
      const path = `packages/app/${segment}/index.html`
      expect(isBuildArtifact(path, [])).toBe(true)
      expect(isBuildArtifact(path, [`./${path}`])).toBe(false)
    }
    expect(isBuildArtifact('build/x.js', [])).toBe(true)
    expect(isBuildArtifact('out/x.js', [])).toBe(true)
    expect(isBuildArtifact('apps/web/build/x.js', [])).toBe(false)
    expect(isBuildArtifact('apps/web/out/x.js', [])).toBe(false)
    expect(isBuildArtifact('apps/web/dist/a.js', [])).toBe(true)
    expect(isBuildArtifact('apps/web/.generated/a.js', [])).toBe(false)
    expect(isBuildArtifact('src/build/x.ts', [])).toBe(false)
    expect(isBuildArtifact('app.tsbuildinfo', [])).toBe(true)
    expect(isBuildArtifact('app.tsbuildinfo', ['app.tsbuildinfo'])).toBe(false)
    expect(isBuildArtifact('src/builder.ts', [])).toBe(false)
    expect(isBuildArtifact('package-lock.json', [])).toBe(false)
  })

  it('includes legitimate hidden files as effective outputs', () => {
    expect(resolveEffectiveOutputs([], ['.gitignore', '.github/workflows/ci.yml']).outputs).toEqual(
      ['.gitignore', '.github/workflows/ci.yml'],
    )
  })

  it('normalizes and deduplicates while preserving declared order and reporting untouched paths', () => {
    expect(
      resolveEffectiveOutputs(
        ['./src/b.ts', 'src/a.ts', 'src/b.ts', 'dist/declared.html'],
        [
          'src/a.ts',
          './src/c.ts',
          'src\\c.ts',
          'dist/index.html',
          '.GIT/config',
          '.GIT/config',
          'package-lock.json',
        ],
      ),
    ).toEqual({
      outputs: ['src/b.ts', 'src/a.ts', 'dist/declared.html', 'src/c.ts', 'package-lock.json'],
      protectedHits: ['.GIT/config'],
      untouchedDeclared: ['src/b.ts', 'dist/declared.html'],
    })
    expect(resolveEffectiveOutputs([], [])).toEqual({
      outputs: [],
      protectedHits: [],
      untouchedDeclared: [],
    })
  })
})
