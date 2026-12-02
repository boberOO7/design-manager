import { z } from "zod";
import { taskTimeBlockSchema } from "@/lib/task-work-timeline";

const calendarWorkBase = {
  key: z.string(), id: z.uuid(), title: z.string(), startDate: z.iso.date(), endDate: z.iso.date(),
  projectId: z.uuid().nullable(), personIds: z.array(z.uuid()), taskId: z.uuid(), projectName: z.string(), userId: z.uuid(),
};

const calendarWorkItemsSchema = z.array(z.union([
  z.object({ ...calendarWorkBase, source: z.literal("work_log_entry"), activityKind: z.enum(["task", "review"]), minutes: z.number(), allDay: z.literal(true) }),
  z.object({ ...calendarWorkBase, ...taskTimeBlockSchema.shape, source: z.literal("work_log_entry"), activityKind: z.enum(["task", "review"]), minutes: z.number(), allDay: z.literal(false) }),
  z.object({ ...calendarWorkBase, ...taskTimeBlockSchema.shape, source: z.literal("task_plan_slot"), minutes: z.number(), allDay: z.literal(false) }),
]));

export const calendarWorkResponseSchema = z.object({
  items: calendarWorkItemsSchema,
  range: z.object({ start: z.iso.date(), end: z.iso.date() }),
});
