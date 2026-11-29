# Scheduled workflow recipes

Run these through the scheduling feature of the chosen AI client. Every run calls StudioFlow's authenticated read-only MCP tools as the user who connected the server. Keep notification delivery inside that client's normal schedule and privacy controls. StudioFlow does not receive the AI client's generated report and does not retry a failed client-side schedule.

Keep client schedules paused during the production read-only pilot.

## Daily personal briefing

Schedule once daily after the studio workday begins, using the connected user's local business date. Call `daily_briefing`. Summarize due today, overdue items and unread notifications, with StudioFlow links. State the returned date and each gap. Do not infer effort or a cause of delay.

## Weekly personal review

Schedule once a week after the reporting period closes. Pass any date in the completed Europe/Kyiv week as `weekOf` to `list_work_log`. Report recorded task, review and internal minutes for the returned Monday through Sunday. Include coverage and truncation, and identify weekly completion credit as unavailable.

## Deadline check

Schedule once daily. Call `list_my_tasks` and summarize only returned due dates that are overdue or due today. Link each item. Do not calculate new deadline rules or assume a task with no due date is low risk.

## Project state changes review

Use `list_project_changes` for manual review of a specific visible project and fixed time window. Follow `nextOffset`, deduplicate by activity ID, and report `complete: false` and the returned `dataGaps`, including when the last page is empty. Keep scheduled project change reports paused. Activity timestamps come from the start of the recording transaction. A late commit can miss both the original and replayed windows, and new rows can shift a live offset page. See the [production runbook](production-runbook.md) for the automation release gate.

For each schedule, the client must preserve Europe/Kyiv date semantics, pause it when its account connection is revoked, and prompt the account owner to reconnect after authorization expires. Client workflows cannot guarantee reliable completion, exactly-once delivery or cancellation propagation. StudioFlow's access checks still apply on every tool call.
