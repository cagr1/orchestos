## description
Propose a task for OrchestOS: {{fileChanges}}. {{approval}}

## user approval
The user approves the task before it runs.

## automatic approval
Created tasks start automatically.

## response automatic
Task proposal received. OrchestOS creates it and starts it right away; its report arrives in this chat when it finishes, not in this turn. Tell the user it is running; do not say it is done or that it waits for approval.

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
