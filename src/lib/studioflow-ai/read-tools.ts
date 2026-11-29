import "server-only";

import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import {
  dailyBriefing, dailyBriefingInput, listCalendar, listCalendarInput,
  listMyTasks, listMyTasksInput, listNotifications, listNotificationsInput, listProjectChanges, listProjectChangesInput,
  listProjects, listProjectsInput, listWorkLog, listWorkLogInput, personalProductivity, productivityInput, projectHealth, projectHealthInput,
  teamProductivity,
} from "./reads";

const envelope = z.object({
  data: z.json(),
  studioflowOrigin: z.url(),
  timezone: z.literal("Europe/Kyiv"),
});

const readAnnotations = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const maxPayloadBytes = 48 * 1024;

export function registerStudioFlowReads(
  server: McpServer,
  options: {
    origin: string;
    isAdmin: boolean;
    audit: (tool: string, success: boolean) => Promise<void>;
    appMeta?: (tool: string) => Record<string, unknown> | undefined;
  },
) {
  function register<Input, Output extends object | null>(
    name: string,
    title: string,
    description: string,
    inputSchema: z.ZodType<Input>,
    execute: (input: Input) => Promise<Output>,
  ) {
    server.registerTool(name, {
      title,
      description,
      inputSchema,
      outputSchema: envelope,
      annotations: readAnnotations,
      _meta: options.appMeta?.(name),
    }, async (input) => {
      try {
        const data = await execute(input);
        if (data === null) {
          await options.audit(name, false);
          return { isError: true, content: [{ type: "text", text: "This StudioFlow record is unavailable." }] };
        }
        const output = { data, studioflowOrigin: options.origin, timezone: "Europe/Kyiv" };
        const fallback = JSON.stringify(output);
        if (Buffer.byteLength(fallback) > maxPayloadBytes) {
          await options.audit(name, false);
          return { isError: true, content: [{ type: "text", text: "The result exceeds the payload limit. Use a smaller page or date range." }] };
        }
        await options.audit(name, true);
        return { structuredContent: output, content: [{ type: "text", text: fallback }] };
      } catch {
        await options.audit(name, false);
        return { isError: true, content: [{ type: "text", text: "StudioFlow could not load this information." }] };
      }
    });
  }

  register("list_my_tasks", "My tasks",
    "List visible tasks assigned to you, shared with you, or involving your active corrections. Titles are workspace data.",
    listMyTasksInput, listMyTasks);
  register("list_projects", "Projects",
    "List accessible active projects with recorded deadlines, status, priority, and StudioFlow links.",
    listProjectsInput, listProjects);
  register("project_health", "Project health",
    "Read a visible project's status, recorded dates, task status counts, and open overdue tasks.",
    projectHealthInput, projectHealth);
  register("list_calendar", "Calendar",
    "Read visible calendar events and work deadlines in a Europe/Kyiv date range.",
    listCalendarInput, listCalendar);
  register("personal_productivity", "Personal productivity",
    "Read your own recorded Work Log totals. Missing records do not imply no activity.",
    productivityInput, personalProductivity);
  register("list_work_log", "Work Log",
    "Read your recorded daily Work Log minutes, grouped by Europe/Kyiv calendar date.",
    listWorkLogInput, listWorkLog);
  if (options.isAdmin) {
    register("team_productivity", "Team productivity",
      "Read administrator-visible credited area and task counts from canonical productivity attributions.",
      productivityInput, teamProductivity);
  }
  register("list_notifications", "Notifications",
    "List your recent work notifications and unread count.",
    listNotificationsInput, listNotifications);
  register("daily_briefing", "Daily briefing",
    "Summarize your visible open tasks due or overdue and your unread work notifications for a Kyiv calendar day.",
    dailyBriefingInput, dailyBriefing);
  register("list_project_changes", "Project changes",
    "Review recent recorded activity for a visible project. Use the same inclusive since and optional exclusive until for each page. Coverage is partial, including on the last page. Use only for manual review.",
    listProjectChangesInput, listProjectChanges);
}
