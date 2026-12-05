# USO.87 — Auto-edit runs commands inside the project; publishing still asks

Carlos's GO (2026-12-05, "1. yes"). NORTE.1 run 2: the agent waited 21 min for approval on
`find imagenes …; node -v; npm -v` and the inactivity cutoff killed it. Esencia (`AGENTS.md:11`): the agent runs
build/tests and iterates without asking.

## Changes

1. `src/run/approvals.ts`:
   - New export `isIrreversibleCommand(command: string | undefined): boolean` — `true` if it matches any of:
     `/\bgit\s+push\b/`, `/\b(npm|pnpm|yarn|bun)\s+publish\b/`, `/\bgh\s+(release\s+create|pr\s+merge|repo\s+delete)\b/`,
     `/\b(vercel|netlify)\b[^\n]*--prod\b/`. `undefined` → `false`.
   - `decideApproval` (~line 39): right after `if (request.kind === 'command' && request.withinProject !== true) return 'ask'`,
     add `if (request.kind === 'command' && mode === 'auto-edit' && !isIrreversibleCommand(request.detail.command)) return 'auto-approve'`.
     `supervised` doesn't change; `full` doesn't change.
2. `src/dashboard/app/src/components/common/AgentComposer.tsx:121`: Auto-edit's `description` becomes
   `'Edits and runs commands; asks before publishing'`.
3. Tests:
   - `src/__tests__/action-approvals.test.ts:57-61`: in the matrix, `command` is allowed when
     `withinProject && (always || mode === 'auto-edit')` (the `command` fixture isn't irreversible; check it).
   - New test: `auto-edit` + `withinProject: true` → `'ask'` for `git push origin main`, `npm publish`,
     `gh pr merge 3`, `vercel deploy --prod`; `'auto-approve'` for `npm install`, `bun run build`, `npx vitest run`.
   - `src/__tests__/claude-task-approvals.test.ts`, `codex-task-approvals.test.ts`, `opencode-task-approvals.test.ts`:
     whatever assumed Auto-edit asks before an in-project command now expects auto-approve; if a test needs a
     pending approval, it uses `supervised` or an irreversible command. Don't weaken tests for `supervised` or
     for commands outside the project.
   - `rg "asks before commands"` in `src/` and `scripts/ui-gate/`: update whatever asserts the old text.

## Don't touch

`full`, `supervised`, the per-CLI classification (`claude-approval.ts`, `codex-approval.ts`), protected paths.

## Verification

`bunx tsc --noEmit`; `bun test src/__tests__/action-approvals.test.ts src/__tests__/claude-task-approvals.test.ts
src/__tests__/codex-task-approvals.test.ts src/__tests__/opencode-task-approvals.test.ts` 0 fail; Biome on the touched
files. The brain: `test:coverage`, `qa`, `bun run build:app` and NORTE.1 run 3 (`bun run norte`, in the background).
