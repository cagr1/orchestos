## description
Propose a task for OrchestOS, only for requests that change project files. {{approval}}

## user approval
The user approves the task before it runs.

## automatic approval
Created tasks start automatically.

## response automatic
Task proposal received. After your reply, OrchestOS creates the first task and starts it right away. Any additional tasks from this turn wait in the queue until their predecessor completes successfully. Reports arrive in this chat as tasks finish, after this turn. Tell the user that only the first task starts right away and that any later tasks are queued; do not say any of them is done.

## response user approval
Task proposal received. OrchestOS shows it to the user, who approves it before it runs; you will not see the result in this turn. Do not tell the user it is done or running.

## blocked
Task not created: {{reason}}

## arguments object
arguments must be an object

## level
`level` must be mechanical or judgment

## title
`title` must be a non-empty string

## task description
`description` must be a non-empty string

## outputs type
`outputs` must be an array of strings

## outputs empty
`outputs` must name at least one file

## outputs path
`outputs` path must be relative to the project: {{path}}

## acceptance criteria
`acceptance_criteria` is invalid: {{reason}}
