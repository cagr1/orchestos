const { readFileSync } = require('node:fs')

let input
try {
  input = JSON.parse(readFileSync(0, 'utf8'))
} catch {
  // A malformed hook payload cannot establish that the tool is safe.
}

const mode = input?.permission_mode
const tool = input?.tool_name
if (
  typeof mode !== 'string' ||
  !mode.trim() ||
  typeof tool !== 'string' ||
  !tool.trim() ||
  (!['default', 'manual'].includes(mode) && !['Read', 'Glob', 'Grep'].includes(tool))
) {
  process.stdout.write(
    JSON.stringify({
      hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'ask' },
    }),
  )
}
