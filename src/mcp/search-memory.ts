import { check, z } from '../boundary/index.ts'
import type { MemoryEntry } from '../db/memory.ts'
import { toolCallText } from '../prompts/run-text.ts'
import { capToolOutput } from '../run/tool-output-cap.ts'
import { untrustedContent } from '../security/untrusted-content.ts'

export const SEARCH_MEMORY_TOOL = {
  name: 'search_memory',
  description: toolCallText('search_memory'),
  input_schema: {
    type: 'object' as const,
    required: ['query'],
    properties: {
      query: { type: 'string' as const, description: toolCallText('search_memory-query') },
    },
  },
}

const schema = z.object({ query: z.string().trim().min(1) }).strict()

export function searchMemory(input: unknown, projectId?: string | null) {
  const parsed = check(schema, input)
  if (!parsed.ok) return { text: parsed.error, isError: true }
  if (!projectId) return { text: '[Error: no project for memory search]', isError: true }

  const { query } = parsed.data
  try {
    const { db } = require('../db/sqlite.ts') as typeof import('../db/sqlite.ts')
    const exact = db
      .query<Pick<MemoryEntry, 'topic_key' | 'scope' | 'content'>, [string, string]>(
        'SELECT topic_key, scope, content FROM memory_entries WHERE project_id = ? AND topic_key = ?',
      )
      .get(projectId, query)
    const ftsQuery = `"${query.slice(0, 256).replace(/"/g, '""')}"*`
    const matches = db
      .query<Pick<MemoryEntry, 'topic_key' | 'scope' | 'content'>, [string, string]>(
        `SELECT e.topic_key, e.scope, e.content
         FROM memory_entries e
         JOIN memory_fts ON memory_fts.rowid = e.rowid
         WHERE e.project_id = ? AND memory_fts MATCH ?
         ORDER BY bm25(memory_fts)
         LIMIT 20`,
      )
      .all(projectId, ftsQuery)
    const rows = exact
      ? [exact, ...matches.filter((row) => row.topic_key !== exact.topic_key)].slice(0, 20)
      : matches
    const label = query.slice(0, 256)
    const result = rows.length
      ? `[Memory search results for "${label}"]\n\n${rows.map((r) => `[${r.scope}] ${r.topic_key}: ${r.content}`).join('\n')}`
      : `[No memory entries found for "${label}"]`
    return { text: untrustedContent('memory-search', capToolOutput(result)), isError: false }
  } catch (error) {
    return { text: `[Error searching memory: ${String(error)}]`, isError: true }
  }
}
