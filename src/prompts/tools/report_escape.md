## description
Report a finished task that does not work. Call it when the user says something from a done task is broken or missing, every time they say it, even if you already reported it: they may have undone that report. Not for new requests or changes of taste.

If the task is part of a website, read the page first and add `scenario`: a visitor's path that fails today and will pass once fixed. OrchestOS replays it after every later task, so this bug cannot come back unnoticed. Start with `goto` (`/` for index.html), use text visible on the page, copy `quote` literally from the user's message, and end with an `expect` of something that was not true before the last click. Omit it only if the problem cannot be seen by clicking and reading.

## response
Report received. OrchestOS records it only if that task is done in this project.

## invalid JSON
report_escape arguments were not valid JSON
