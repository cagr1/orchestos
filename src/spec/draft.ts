/**
 * src/spec/draft.ts
 *
 * Calls the LLM to generate the body of a spec for a given task,
 * including a capabilities contract (added / modified / removed).
 * Investigates existing specs before suggesting modified/removed.
 */

import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { loadOrcheConfig } from '../config/load.ts'
import {
  renderSpecContextFile,
  renderSpecExisting,
  renderSpecProjectContext,
  renderSpecSystem,
  renderSpecUser,
} from '../prompts/gen-text.ts'
import { roleClient } from '../router/role-runner.ts'
import { type CapabilitiesContract, listSpecs } from './store.ts'

export function buildSystemPrompt(design: boolean): string {
  return renderSpecSystem(design)
}

interface DraftResult {
  body: string
  capabilities?: CapabilitiesContract
}

/**
 * Investigate existing specs and build a summary string for the prompt.
 */
export function buildExistingSpecsSummary(root: string): string {
  const specs = listSpecs(root)
  if (specs.length === 0) return ''
  const lines = specs.map((s) => {
    const caps = s.frontmatter.capabilities
    const capStr = caps
      ? `added=${caps.added.length} modified=${caps.modified.length} removed=${caps.removed.length}`
      : 'no-capabilities'
    return `  - ${s.frontmatter.id} (${s.frontmatter.status}, ${capStr})`
  })
  return renderSpecExisting(lines.join('\n'))
}

/**
 * Parse capabilities from the ---capabilities YAML block appended to the body.
 * Returns the clean body and any capabilities found.
 */
function extractCapabilities(text: string): { body: string; capabilities?: CapabilitiesContract } {
  const capMatch = text.match(/\n---capabilities\n([\s\S]*)$/)
  if (!capMatch) return { body: text.trim() }

  const yamlText = capMatch[1]!.trim()
  const body = text.slice(0, capMatch.index).trim()

  try {
    const lines = yamlText.split('\n')
    const caps: CapabilitiesContract = { added: [], modified: [], removed: [] }
    let currentKey: keyof CapabilitiesContract | null = null

    for (const line of lines) {
      const keyMatch = line.match(/^(\w+):/)
      if (keyMatch) {
        currentKey = keyMatch[1] as keyof CapabilitiesContract
        const rest = line.slice(keyMatch[0].length).trim()
        if (rest === '[]' || rest === '') continue
        if (rest.startsWith('- ')) {
          caps[currentKey]!.push(rest.slice(2).trim())
        }
        continue
      }
      if (currentKey && line.trim().startsWith('- ')) {
        caps[currentKey]!.push(line.trim().slice(2).trim())
      }
    }

    const hasCaps = caps.added.length > 0 || caps.modified.length > 0 || caps.removed.length > 0
    return { body, capabilities: hasCaps ? caps : undefined }
  } catch {
    return { body }
  }
}

export function buildSpecUserContent({
  contextParts,
  taskId,
  taskDescription,
  design,
}: {
  contextParts: string[]
  taskId: string
  taskDescription: string
  design: boolean
}): string {
  return renderSpecUser({
    context: contextParts.length > 0 ? renderSpecProjectContext(contextParts.join('\n\n')) : '',
    taskId,
    description: taskDescription,
    design,
  })
}

export function specContextParts(root: string): string[] {
  const contextParts: string[] = []

  const contextMdPath = join(root, 'CONTEXT.md')
  const agentsMdPath = join(root, 'AGENTS.md')
  if (existsSync(contextMdPath)) {
    contextParts.push(renderSpecContextFile('CONTEXT.md', readFileSync(contextMdPath, 'utf-8')))
  } else if (existsSync(agentsMdPath)) {
    contextParts.push(renderSpecContextFile('AGENTS.md', readFileSync(agentsMdPath, 'utf-8')))
  }

  const existingSummary = buildExistingSpecsSummary(root)
  if (existingSummary) contextParts.push(existingSummary)
  return contextParts
}

/**
 * Draft a spec body for the given task using the LLM.
 * Returns the body string and optional capabilities contract.
 */
export async function draftSpec(
  root: string,
  taskId: string,
  taskDescription: string,
  opts: { design?: boolean } = {},
): Promise<DraftResult> {
  const design = opts.design ?? false
  const contextParts = specContextParts(root)

  const userContent = buildSpecUserContent({ contextParts, taskId, taskDescription, design })

  const orcheConfig = loadOrcheConfig(root)
  const client = roleClient(orcheConfig, 'orchestrator', { cwd: root })
  const provider = client.provider
  const model = client.model

  const response = await provider.chat({
    model,
    system: buildSystemPrompt(design),
    messages: [{ role: 'user', content: userContent }],
  })

  return extractCapabilities(response.text.trim())
}
