## description
Start or restart a task of this project that is pending, failed (also permanently) or paused. OrchestOS launches it after your reply; you will not see the result in this turn. A task stopped for a repeated rejection, or out of attempts, is rejected unless you pass `cause` (why the previous method fails) and `new_method` (a different way to do it). Only for a task the reviewer stopped, `accept_work: true` plus `cause` (why the reviewer is wrong) integrates the preserved work if its checks pass, without another review.

## response
Run requested. OrchestOS starts the task after your reply; do not tell the user it already finished.
