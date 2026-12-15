/**
 * src/memory/judge.ts
 *
 * S26.2 — LLM judge for memory conflict detection.
 * Given two memory entries (the newly upserted one and a BM25 candidate),
 * asks the Auxiliary role to classify their relationship.
 *
 * NOT called inside upsertMemory — the caller determines when to judge.
 */

import { judgePromptText, judgeSystemText } from '../prompts/run-text.ts'
import type { ProviderClient } from '../providers/index.ts'

export type ConflictRelation =
  | 'conflict_with'
  | 'supersedes'
  | 'compatible'
  | 'scoped'
  | 'related'
  | 'not_conflict'

export interface ConflictJudgment {
  relation: ConflictRelation
  confidence: 'high' | 'medium' | 'low'
  explanation: string
}

const VALID_RELATIONS: ConflictRelation[] = [
  'conflict_with',
  'supersedes',
  'compatible',
  'scoped',
  'related',
  'not_conflict',
]

const VALID_CONFIDENCE = ['high', 'medium', 'low'] as const

function parseJudgment(text: string): ConflictJudgment {
  const jsonMatch = text.match(/\{[\s\S]*\}/)
  if (!jsonMatch) {
    return {
      relation: 'not_conflict',
      confidence: 'low',
      explanation: `LLM returned unparseable response: ${text.slice(0, 200)}`,
    }
  }

  try {
    const obj = JSON.parse(jsonMatch[0])
    const relation = VALID_RELATIONS.includes(obj.relation)
      ? (obj.relation as ConflictRelation)
      : 'not_conflict'
    const confidence = VALID_CONFIDENCE.includes(obj.confidence)
      ? (obj.confidence as 'high' | 'medium' | 'low')
      : 'low'
    return {
      relation,
      confidence,
      explanation:
        typeof obj.explanation === 'string' ? obj.explanation : 'No explanation provided.',
    }
  } catch {
    return {
      relation: 'not_conflict',
      confidence: 'low',
      explanation: `JSON parse error on: ${jsonMatch[0].slice(0, 200)}`,
    }
  }
}

/**
 * Given two memory entries, asks the Auxiliary role to classify their
 * relationship. Returns the judgment even if the LLM response is malformed
 * (falls back to `not_conflict` / `low` confidence).
 *
 * @param entryA  The newly upserted memory entry
 * @param entryB  An existing memory entry (BM25 candidate)
 * @param client  Required role client for the auxiliary judge.
 */
export async function judgeConflict(
  entryA: { topicKey: string; content: string },
  entryB: { topicKey: string; content: string },
  client: { provider: ProviderClient; model: string },
): Promise<ConflictJudgment> {
  const resp = await client.provider.chat({
    model: client.model,
    system: judgeSystemText(),
    messages: [{ role: 'user', content: judgePromptText(entryA, entryB) }],
  })

  return parseJudgment(resp.text)
}
