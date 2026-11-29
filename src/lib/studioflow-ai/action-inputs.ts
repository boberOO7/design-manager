import { z } from "zod";
import { isTaskStage } from "@/lib/task-stages";
import { taskStatusUpdateSchema } from "@/lib/validation/task";
import { calendarEventSchema } from "@/lib/validation/calendar";
import { TASK_PRIORITY_VALUES, TASK_STATUS_VALUES } from "@/types/tasks";

const requestKey = { idempotencyKey: z.uuid() };
const createTask = z.strictObject({
  projectId: z.uuid(),
  title: z.string().trim().min(1).max(200),
  description: z.string().trim().max(3000).optional(),
  stage: z.string().refine(isTaskStage, "Choose a valid project stage."),
  priority: z.enum(TASK_PRIORITY_VALUES).default("normal"),
  assigneeId: z.uuid().optional(),
});
const setStatus = z.strictObject({ taskId: z.uuid(), status: taskStatusUpdateSchema.shape.status });
const addComment = z.strictObject({ taskId: z.uuid(), body: z.string().trim().min(1).max(2000) });
const calendarMeeting = z.strictObject({
  title: z.string().trim().min(1).max(200),
  startsAt: z.iso.datetime({ offset: true }),
  endsAt: z.iso.datetime({ offset: true }),
  projectId: z.uuid().optional(),
  location: z.string().trim().min(1).max(300),
  attendeeIds: z.array(z.uuid()).max(12).default([]),
}).refine((value) => calendarEventSchema.safeParse(calendarMeetingPayload(value)).success, {
  message: "Choose valid timed meeting details in one Europe/Kyiv calendar day.",
});

export const createTaskActionInput = createTask.extend(requestKey);
export const updateStatusActionInput = setStatus.extend(requestKey);
export const addTaskCommentActionInput = addComment.extend(requestKey);
export const createCalendarEventActionInput = calendarMeeting.safeExtend(requestKey);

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
  z.object({ operation: z.literal("create_calendar_event"), request: calendarMeeting, projectName: z.string().optional() }),
]);

export type StudioFlowAction = z.infer<typeof storedActionSchema>;

export function calendarMeetingPayload(value: {
  title: string;
  startsAt: string;
  endsAt: string;
  projectId?: string;
  location: string;
  attendeeIds: string[];
}) {
  return {
    title: value.title,
    startsAt: value.startsAt,
    endsAt: value.endsAt,
    projectId: value.projectId ?? null,
    location: value.location,
    attendeeIds: value.attendeeIds,
    eventType: "meeting",
    meetingMode: "offline",
    allDay: false,
  };
}
