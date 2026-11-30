import { z } from "zod";
import { instantToDateOnly, zonedWallTimeToIso } from "@/lib/calendar";
import { isTaskStage } from "@/lib/task-stages";
import { taskStatusUpdateSchema } from "@/lib/validation/task";
import { calendarEventSchema, calendarRecurrenceRuleSchema } from "@/lib/validation/calendar";
import { TASK_PRIORITY_VALUES, TASK_STATUS_VALUES } from "@/types/tasks";
import { TASK_MILESTONE_STATUSES } from "@/lib/task-deadlines";

const requestKey = { idempotencyKey: z.uuid() };
const createTask = z.strictObject({
  projectId: z.uuid(),
  title: z.string().trim().min(1).max(200),
  description: z.string().trim().max(3000).optional(),
  stage: z.string().refine(isTaskStage, "Choose a valid project stage."),
  priority: z.enum(TASK_PRIORITY_VALUES).default("normal"),
  assigneeId: z.uuid().optional(),
  deadlines: z.array(z.strictObject({
    targetStatus: z.enum(TASK_MILESTONE_STATUSES),
    dueDate: z.iso.date(),
  })).max(TASK_MILESTONE_STATUSES.length).default([])
    .refine((deadlines) => new Set(deadlines.map(({ targetStatus }) => targetStatus)).size === deadlines.length,
      "Choose each workflow point only once."),
  checklist: z.array(z.strictObject({
    title: z.string().trim().min(1).max(200),
    weight: z.number().int().positive().max(1000).default(1),
  })).max(50).default([]),
});
const setStatus = z.strictObject({ taskId: z.uuid(), status: taskStatusUpdateSchema.shape.status });
const addComment = z.strictObject({ taskId: z.uuid(), body: z.string().trim().min(1).max(2000) });
const calendarEventBase = z.strictObject({
  title: z.string().trim().min(1).max(200),
  startsAt: z.iso.datetime({ offset: true }),
  endsAt: z.iso.datetime({ offset: true }),
  projectId: z.uuid().optional(),
  eventType: z.enum(["general", "meeting", "presentation"]).default("meeting"),
  allDay: z.boolean().default(false),
  meetingMode: z.enum(["offline", "online"]).nullable().optional(),
  location: z.string().trim().max(300).optional(),
  meetingUrl: z.string().trim().max(1000).optional(),
  recurrenceRule: calendarRecurrenceRuleSchema,
  description: z.string().trim().max(5000).optional(),
  attendeeIds: z.array(z.uuid()).max(12).default([]),
});

function normalizedCalendarEvent<Input extends z.infer<typeof calendarEventBase>>(value: Input) {
  return {
    ...value,
    recurrenceRule: value.recurrenceRule && !value.allDay
      ? { ...value.recurrenceRule, timeZone: value.recurrenceRule.timeZone ?? "Europe/Kyiv" }
      : value.recurrenceRule,
    meetingMode: value.eventType === "meeting" || value.eventType === "presentation"
      ? value.meetingMode ?? "offline"
      : null,
  };
}
function validateCalendarEvent(value: ReturnType<typeof normalizedCalendarEvent>, context: z.RefinementCtx) {
  const result = calendarEventSchema.safeParse(calendarEventPayload(value));
  if (!result.success) {
    for (const issue of result.error.issues) context.addIssue({ ...issue, path: issue.path });
  } else if (value.allDay && [value.startsAt, value.endsAt].some((timestamp) =>
    Date.parse(timestamp) !== Date.parse(zonedWallTimeToIso(`${instantToDateOnly(timestamp)}T00:00`)))) {
    context.addIssue({ code: "custom", message: "All-day events start and end at midnight in Europe/Kyiv." });
  }
}

const calendarEvent = calendarEventBase.transform(normalizedCalendarEvent).superRefine(validateCalendarEvent);

export const createTaskActionInput = createTask.extend(requestKey);
export const updateStatusActionInput = setStatus.extend(requestKey);
export const addTaskCommentActionInput = addComment.extend(requestKey);
export const createCalendarEventActionInput = calendarEventBase.extend(requestKey)
  .transform((value) => normalizedCalendarEvent(value)).superRefine(validateCalendarEvent);

const taskTarget = { taskTitle: z.string(), projectId: z.uuid(), projectName: z.string() };
export const storedActionSchema = z.discriminatedUnion("operation", [
  z.object({ operation: z.literal("create_task"), request: createTask, projectName: z.string() }),
  z.object({
    operation: z.literal("update_task_status"),
    request: setStatus,
    ...taskTarget,
    currentStatus: z.enum(TASK_STATUS_VALUES),
    updatedAt: z.iso.datetime({ offset: true }),
  }),
  z.object({ operation: z.literal("add_task_comment"), request: addComment, ...taskTarget }),
  z.object({ operation: z.literal("create_calendar_event"), request: calendarEvent, projectName: z.string().optional() }),
]);

export type StudioFlowAction = z.infer<typeof storedActionSchema>;

export function calendarEventPayload(value: ReturnType<typeof normalizedCalendarEvent>) {
  return {
    title: value.title,
    startsAt: value.startsAt,
    endsAt: value.endsAt,
    projectId: value.projectId ?? null,
    location: value.location ?? "",
    meetingUrl: value.meetingUrl ?? "",
    description: value.description ?? "",
    attendeeIds: value.attendeeIds,
    eventType: value.eventType,
    meetingMode: value.meetingMode,
    allDay: value.allDay,
    recurrenceRule: value.recurrenceRule,
  };
}
