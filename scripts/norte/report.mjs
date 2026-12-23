#!/usr/bin/env bun
import { readdirSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'

export const LIMIT = 1.5

const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b)
  const middle = sorted.length >> 1
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}

/** Un pedido sin corridas completas de los dos lados no aprueba: sale como `null`. */
export function report(aRuns, bRuns) {
  const times = (runs, request, side) =>
    runs
      .filter((run) => run.request === request && run.side === side && run.complete)
      .map((run) => run.elapsed_ms)
      .filter(Number.isFinite)
  const delegated = [...aRuns, ...bRuns].some((run) => run.request === 6)
  return [1, 2, 3, 4, 5, ...(delegated ? [6] : [])].map((request) => {
    const a = times(aRuns, request, 'A')
    const b = times(bRuns, request, 'B')
    const ratio = a.length && b.length ? median(a) / median(b) : null
    return {
      request,
      a_s: a.length ? Math.round(median(a) / 1000) : null,
      b_s: b.length ? Math.round(median(b) / 1000) : null,
      ratio,
      ok: ratio !== null && ratio <= LIMIT,
    }
  })
}

export function readRuns(dir) {
  return readdirSync(dir)
    .filter((name) => /^[1-6]-[AB]-\d+$/.test(name))
    .flatMap((name) => {
      try {
        return [JSON.parse(readFileSync(path.join(dir, name, 'result.json'), 'utf8'))]
      } catch (error) {
        if (error.code === 'ENOENT') return []
        throw error
      }
    })
}

if (import.meta.main) {
  const [date, baseline = date] = process.argv.slice(2)
  if (![date, baseline].every((value) => /^\d{4}-\d{2}-\d{2}$/.test(value ?? ''))) {
    console.error('Uso: bun scripts/norte/report.mjs <fecha OrchestOS> [fecha Claude Code solo]')
    process.exit(2)
  }
  const root = path.join(homedir(), '.orchestos/e2e/compare')
  const rows = report(readRuns(path.join(root, date)), readRuns(path.join(root, baseline)))
  for (const { request, a_s, b_s, ratio, ok } of rows)
    console.log(
      `${ok ? '✓' : '✗'} pedido ${request}: OrchestOS ${a_s ?? '—'} s · solo ${b_s ?? '—'} s · ${ratio?.toFixed(1) ?? '—'}×`,
    )
}
