# NORTE.1.4 — NORTE waits as long as the product allows and leaves nothing running

Run 4 (`~/.orchestos/e2e/norte1/2026-12-05T22-34/`): the executor worked the whole 90 min (128 tool calls, active to
the end) and NORTE's wait (`timeoutMin = 90`, `scripts/norte/run.mjs:209`) cut it, while the product allows 2 h
(`MAX_RUN_MS`, `src/run/executors/run-timers.ts:1`). Then `cleanup` (`run.mjs:249`) stopped browser, preview and
dashboard, but the detached `bun src/cli.ts task run <temp>/…` (by design it survives a dashboard restart) and its
`claude -p` kept running 1 h 31 min after the end, spending quota, until the brain killed them by hand.

## Changes — only `scripts/norte/run.mjs` and `scripts/norte/run.test.ts`

1. `timeoutMin` default 90 → 130 (product ceiling 2 h + 10 min for the chat turn and QA). Comment: why 130, citing
   `MAX_RUN_MS`. Do not import from `src/`.
2. New export `killLeftovers(temp, exec = execFileSync)`: if `temp` is falsy return 0. Count matches with
   `exec('pgrep', ['-f', temp], { encoding: 'utf8' })` (exit 1 = none → 0); if any, `exec('pkill', ['-TERM', '-f', temp])`,
   wait 2 s, then `exec('pkill', ['-KILL', '-f', temp])` ignoring exit 1. Returns the count found. Never throws.
   `temp` is the unique `mkdtemp` dir, so only this run's processes match (task runner, agent, MCP, servers).
3. `cleanup` (`run.mjs:249`): after the existing `Promise.allSettled`, `result.leftovers = await killLeftovers(temp)`.
   It runs before the temp dir is deleted or kept.

## Tests (`run.test.ts`)

- `killLeftovers('')` → 0 and `exec` never called.
- With a fake `exec` whose `pgrep` returns two pids: returns 2 and calls `pkill -TERM` then `pkill -KILL` with
  `['-f', temp]`. Inject the wait (third param `sleep = (ms) => delay(ms)`) so the test doesn't wait 2 s.
- `pgrep` throwing (exit 1) → 0, no `pkill`.

## Don't touch

`src/`, the verdict, the web checks of NORTE.1.3.

## Verification

`bun test scripts/norte/run.test.ts` 0 fail; `bunx biome check scripts/norte/`; `bunx tsc --noEmit`. The brain:
`test:coverage`, `qa`, NORTE run 5 in background and `pgrep -f orchestos-norte-` empty after it ends.
