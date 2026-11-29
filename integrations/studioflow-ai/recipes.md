# Scheduled workflow recipes

Run these through the scheduling feature of the chosen AI client. Every run calls StudioFlow's authenticated read-only MCP tools as the user who connected the server. Keep notification delivery inside that client's normal schedule and privacy controls. StudioFlow does not receive the AI client's generated report and does not retry a failed client-side schedule.

## Daily personal briefing

Schedule once daily after the studio workday begins, using the connected user's local business date. Call `daily_briefing`. Summarize due today, overdue items and unread notifications, with StudioFlow links. State the returned date and each gap. Do not infer effort or a cause of delay.

## Weekly personal review

Schedule once a week after the reporting period closes. Pass any date in the completed Europe/Kyiv week as `weekOf` to `list_work_log`. Report recorded task, review and internal minutes for the returned Monday through Sunday. Include coverage and truncation, and identify weekly completion credit as unavailable.

## Deadline check

Schedule once daily. Call `list_my_tasks` and summarize only returned due dates that are overdue or due today. Link each item. Do not calculate new deadline rules or assume a task with no due date is low risk.

## Project state changes

Keep a per-project timestamp cursor in the client workflow. At the start of a run, capture an upper-bound timestamp. Call `list_project_changes` for each visible project with the saved cursor as `since` and the timestamp as `until`. Keep both values fixed while following `nextOffset`. Replay the previous successful window as well to pick up late commits, and deduplicate both windows against previously reported activity IDs. Summarize newly seen records with timestamps and StudioFlow links.

Advance the cursor to `until` only after fetching both windows successfully. If `hasMore` is true and `nextOffset` is null, split the affected window into smaller intervals and retry. If a run fails, report the gap and keep the cursor. Activity timestamps come from the recording transaction. A transaction that commits after its window has been replayed can still require a manual backfill.

For each schedule, the client must preserve Europe/Kyiv date semantics, pause it when its account connection is revoked, and prompt the account owner to reconnect after authorization expires. Client workflows cannot guarantee reliable completion, exactly-once delivery or cancellation propagation. StudioFlow's access checks still apply on every tool call.
