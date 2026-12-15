## description
Propose a task for OrchestOS: {{fileChanges}}. {{approval}}

## user approval
The user approves the task before it runs.

## automatic approval
Created tasks start automatically.

## response
Task proposal received. OrchestOS will attempt to create it and either request a run or hold it for the user's approval; you will not see the result in this turn. Do not tell the user it is done.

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
`acceptance_criteria` must be an array of non-empty strings
