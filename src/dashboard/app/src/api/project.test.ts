import { describe, expect, test } from 'bun:test'
import { createInstructions } from './project'

describe('createInstructions', () => {
  test('a file that appeared meanwhile is a conflict, not an error', async () => {
    const originalFetch = globalThis.fetch
    globalThis.fetch = (async () => new Response('{}', { status: 409 })) as unknown as typeof fetch
    try {
      await expect(createInstructions('project-1', 'AGENTS.md', 'x')).resolves.toEqual({
        conflict: true,
      })
    } finally {
      globalThis.fetch = originalFetch
    }
  })
})
