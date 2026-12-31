import { check, z } from '../../boundary/index.ts'
import { apiInstructionsBlock } from '../../context/instructions.ts'
/**
 * src/run/executors/agentic.ts — G.3
 *
 * Ejecutor agéntico: reusa runToolLoop()/callWithTools() (Mes 13,
 * src/providers/tool-call.ts) tal cual, sin reimplementar el loop de
 * tool-calling. Diseño completo: docs/done/design/executor-engine-design.md (G.1).
 *
 * 4 tools (read_file, write_file, list_dir, run_check). El gate del
 * contrato vive DENTRO de write_file — devuelve un string de error al
 * modelo (no una excepción) para que se autocorrija en la siguiente
 * iteración, en vez de descubrir la violación recién al final como hace
 * single-shot. write_file escribe a un buffer en memoria, NUNCA a disco —
 * enforceContract() en el harness sigue siendo el único punto que toca el
 * filesystem (defensa en profundidad, F4).
 *
 * Terminación del loop: maxIterations es una garantía de terminación
 * (anti-loop-infinito), NO un tope de gasto — OrchestOS no pone techos de
 * dinero (decisión User 2026-07-02, ver docs/done/design/executor-engine-design.md §3).
 */

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { agentText, renderAgentText } from '../../prompts/agent-text.ts'
import {
  createToolRouter,
  runToolLoop,
  type ToolDef,
  type ToolExecutor,
} from '../../providers/tool-call.ts'
import { calcCost } from '../../router/pricing.ts'
import { runChecks } from '../checks.ts'
import { isProtectedPath } from '../effective-outputs.ts'
import { isSafeRelPath, normalizeRelPath, resolveProjectPath } from '../path-policy.ts'
import { capCheckOutput, capToolOutput } from '../tool-output-cap.ts'
import { taskExpectedOutputs, taskProtectedPaths } from './task-prompt.ts'
import type { ExecutorEngine } from './types.ts'

// -- tool definitions -----------------------------------------------------------

const READ_FILE_TOOL: ToolDef = {
  name: 'read_file',
  description: agentText.toolReadFile,
  input_schema: {
    type: 'object',
    required: ['path'],
    properties: {
      path: { type: 'string', description: agentText.toolReadFilePath },
    },
  },
}

const WRITE_FILE_TOOL: ToolDef = {
  name: 'write_file',
  description: agentText.toolWriteFile,
  input_schema: {
    type: 'object',
    required: ['path', 'content'],
    properties: {
      path: { type: 'string', description: agentText.toolWriteFilePath },
      content: { type: 'string', description: agentText.toolWriteFileContent },
    },
  },
}

const LIST_DIR_TOOL: ToolDef = {
  name: 'list_dir',
  description: agentText.toolListDir,
  input_schema: {
    type: 'object',
    properties: {
      path: {
        type: 'string',
        description: agentText.toolListDirPath,
      },
    },
  },
}

const RUN_CHECK_TOOL: ToolDef = {
  name: 'run_check',
  description: agentText.toolRunCheck,
  input_schema: {
    type: 'object',
    required: ['cmd'],
    properties: {
      cmd: { type: 'string', description: agentText.toolRunCheckCmd },
    },
  },
}

export function buildAgenticSystem(
  ctx: Parameters<ExecutorEngine['run']>[0],
  declaredChecks: readonly { cmd: string }[],
): string {
  const toolInstructions = renderAgentText('tools', {
    expectedOutputs: taskExpectedOutputs(ctx.task.output),
    protectedPaths: taskProtectedPaths(false),
    checks:
      declaredChecks.length > 0
        ? renderAgentText('checksDeclared', { checks: declaredChecks.map((c) => c.cmd).join(', ') })
        : agentText.checksNone,
    stop: agentText.stop,
  })

  const system = [
    apiInstructionsBlock(ctx.opts.projectRoot, (m) => ctx.opts.logger.info(m)),
    ctx.effectiveContext,
    ctx.skillInstructions,
    ctx.instinctBlock,
    ctx.progressBlock,
    toolInstructions,
  ]
    .filter(Boolean)
    .join('\n\n')
  return system
}

// -- engine -----------------------------------------------------------------------

export const agenticEngine: ExecutorEngine = {
  async run(ctx, opts) {
    const effectiveRoot = ctx.effectiveRoot
    const declaredOutputs = new Set(ctx.task.output.map(normalizeRelPath))
    const declaredChecks = ctx.task.checks ?? []

    // In-memory write buffer — enforceContract() in the harness does the real
    // disk write afterwards. This is a *virtual* write for the model's own
    // read-back, not the point of truth.
    const buffer = new Map<string, string>()
    const log: string[] = []

    function readFile(relPath: string): string {
      if (!isSafeRelPath(relPath)) return renderAgentText('errorEscapes', { path: relPath })
      const normalized = normalizeRelPath(relPath)
      if (buffer.has(normalized)) return buffer.get(normalized)!
      let full: string
      try {
        full =
          normalized === '.' ? effectiveRoot : resolveProjectPath(effectiveRoot, normalized, 'read')
      } catch {
        return renderAgentText('errorOutside', { path: relPath })
      }
      if (!existsSync(full)) return renderAgentText('errorNotFound', { path: normalized })
      let raw: string
      try {
        raw = readFileSync(full, 'utf-8')
      } catch (e: any) {
        return renderAgentText('errorRead', { path: normalized, message: e.message })
      }
      // docs/done/ideas-2026-07.md #32 / PLAN.md Mes 22 A.3: cap duro antes de meter el contenido
      // a messages[]. Sin esto, un archivo grande infla el prompt hasta que
      // contextWindow−prompt no da para maxTokens → `pending` automático.
      return capToolOutput(raw)
    }

    function writeFile(relPath: string, content: string): string {
      if (!isSafeRelPath(relPath)) return renderAgentText('errorEscapes', { path: relPath })
      const normalized = normalizeRelPath(relPath)
      if (isProtectedPath(normalized))
        return renderAgentText('errorProtected', { path: normalized })
      try {
        resolveProjectPath(effectiveRoot, normalized, 'write')
      } catch {
        return renderAgentText('errorSymlink', { path: relPath })
      }
      buffer.set(normalized, content)
      log.push(`write_file: ${normalized} (${content.length} chars)`)
      // El OK es corto, pero cap por defensa en profundidad y consistencia.
      return capToolOutput(
        renderAgentText('okBuffered', { path: normalized, chars: String(content.length) }),
      )
    }

    function listDir(relPath: string): string {
      const p = relPath?.trim() || '.'
      if (p !== '.' && !isSafeRelPath(p)) return renderAgentText('errorEscapes', { path: p })
      const normalized = p === '.' ? '.' : normalizeRelPath(p)
      let full: string
      try {
        full =
          normalized === '.' ? effectiveRoot : resolveProjectPath(effectiveRoot, normalized, 'read')
      } catch {
        return renderAgentText('errorOutside', { path: relPath })
      }
      if (!existsSync(full) || !statSync(full).isDirectory()) {
        return renderAgentText('errorNotDir', { path: normalized })
      }
      let raw: string
      try {
        const entries = readdirSync(full, { withFileTypes: true })
        raw =
          entries.map((e) => (e.isDirectory() ? `${e.name}/` : e.name)).join('\n') ||
          '(empty directory)'
      } catch (e: any) {
        return renderAgentText('errorList', { path: normalized, message: e.message })
      }
      return capToolOutput(raw)
    }

    async function runCheck(cmd: string): Promise<string> {
      const check = declaredChecks.find((c) => c.cmd === cmd)
      if (!check) {
        return renderAgentText('errorCheckUndeclared', {
          cmd,
          allowed: declaredChecks.map((c) => c.cmd).join(', ') || '(none declared)',
        })
      }
      const results = await runChecks([check], effectiveRoot, ctx.opts.logger)
      const r = results[0]
      if (!r) return agentText.errorCheckNone
      log.push(`run_check: ${cmd} → exit ${r.exitCode}${r.timedOut ? ' (timed out)' : ''}`)
      // A.3: capCheckOutput (cabeza+cola) en vez de head-only — los errores
      // viven al final del stderr y un truncado de cabeza los perdería.
      return capCheckOutput(
        renderAgentText('checkResult', {
          exit: String(r.exitCode),
          timeout: r.timedOut ? ' (TIMED OUT)' : '',
          stdout: r.stdout,
          stderr: r.stderr,
        }),
      )
    }

    function validatedTool<S extends z.ZodType>(
      name: string,
      schema: S,
      run: (input: z.infer<S>) => string | Promise<string>,
    ): ToolExecutor {
      return async (_name, input) => {
        const parsed = check(schema, input)
        return parsed.ok
          ? run(parsed.data)
          : renderAgentText('errorInvalidInput', { name, error: parsed.error })
      }
    }
    const pathSchema = z.string().refine((value) => value.trim().length > 0, 'must not be empty')
    const executeTool: ToolExecutor = createToolRouter({
      read_file: validatedTool('read_file', z.object({ path: pathSchema }), (i) =>
        readFile(i.path),
      ),
      write_file: validatedTool(
        'write_file',
        z.object({ path: pathSchema, content: z.string() }),
        (i) => writeFile(i.path, i.content),
      ),
      list_dir: validatedTool('list_dir', z.object({ path: z.string().optional() }), (i) =>
        listDir(i.path ?? '.'),
      ),
      run_check: validatedTool(
        'run_check',
        z.object({
          cmd: z.string().refine((value) => value.trim().length > 0, 'must not be empty'),
        }),
        (i) => runCheck(i.cmd),
      ),
    })

    const system = buildAgenticSystem(ctx, declaredChecks)

    const loopResult = await runToolLoop(ctx.providerName, ctx.model, {
      system,
      messages: [{ role: 'user', content: ctx.prompt.userContent }],
      tools: [READ_FILE_TOOL, WRITE_FILE_TOOL, LIST_DIR_TOOL, RUN_CHECK_TOOL],
      executeTool,
      maxTurns: opts.maxIterations,
      // Fix del bug real encontrado en G.5: antes cada ronda tenía max_tokens=4096
      // hardcodeado en tool-call.ts, así que write_file truncaba el argumento
      // `content` en archivos grandes. opts.maxTokens ya es el presupuesto real
      // que el harness deriva de contextWindow−prompt (mismo cálculo que usa
      // single-shot desde F0.6) — se pasa tal cual, nunca un número inventado.
      maxTokens: opts.maxTokens,
    })

    if (loopResult.rounds >= opts.maxIterations && buffer.size < declaredOutputs.size) {
      log.push(
        `maxIterations reached (${opts.maxIterations}) with ${declaredOutputs.size - buffer.size} declared output(s) still unwritten`,
      )
    }

    const usd = calcCost(ctx.model, loopResult.inputTokens, loopResult.outputTokens)
    const files = [...buffer.entries()].map(([path, content]) => ({ path, content }))

    return {
      files,
      ...(loopResult.rounds > opts.maxIterations
        ? { pauseReason: `Round limit reached (${opts.maxIterations})` }
        : {}),
      inputTokens: loopResult.inputTokens,
      outputTokens: loopResult.outputTokens,
      usd,
      iterations: loopResult.rounds,
      // runToolLoop agrega tokens en un total único, no expone desglose por
      // ronda individual — reusarlo "tal cual" (decisión de G.1) implica esta
      // limitación honesta: una sola entrada agregada, no N entradas falsas.
      costByIteration: [
        {
          label: `agentic (${loopResult.rounds} round${loopResult.rounds === 1 ? '' : 's'})`,
          model: ctx.model,
          inputTokens: loopResult.inputTokens,
          outputTokens: loopResult.outputTokens,
          costUsd: usd,
        },
      ],
      log,
    }
  },
}
