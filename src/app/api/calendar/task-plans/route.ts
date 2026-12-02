import { revalidatePath } from "next/cache";
import { NextResponse } from "next/server";
import { z } from "zod";
import { resolveActiveStudioMembership } from "@/data/queries/active-studio-membership";
import { TASK_CHOICE_PAGE_SIZE, taskChoiceSearchParams, taskChoiceSearchPattern } from "@/lib/task-choice-search";
import { taskBlockMinutes, taskTimeBlockSchema } from "@/lib/task-work-timeline";
import { createClient } from "@/lib/supabase/server";

const slotBoundsSchema = taskTimeBlockSchema.refine(block => taskBlockMinutes(block) > 0);
const planRequestSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("create"), id: z.uuid(), taskId: z.uuid(), block: slotBoundsSchema }),
  z.object({ action: z.literal("move"), id: z.uuid(), previous: taskTimeBlockSchema, block: slotBoundsSchema }),
  z.object({ action: z.literal("remove"), id: z.uuid(), previous: taskTimeBlockSchema }),
]);

export async function GET(request: Request) {
  const input = taskChoiceSearchParams(new URL(request.url).searchParams);
  if (!input.success) return NextResponse.json({ success: false }, { status: 400 });
  const access = await resolveActiveStudioMembership();
  if (access.status !== "ACTIVE_STUDIO") return NextResponse.json({ success: false }, { status: 403 });
  const { offset, q } = input.data;
  const client = await createClient();
  const query = client.from("tasks")
    .select("id,title,project_id,project:projects!tasks_project_id_fkey!inner(name),matching_project:projects!tasks_project_id_fkey()")
    .eq("project.studio_id", access.membership.studio_id).is("project.archived_at", null).neq("project.status", "archived")
    .neq("status", "completed").neq("status", "cancelled")
    .order("title").order("id").range(offset, offset + TASK_CHOICE_PAGE_SIZE);
  if (q) {
    const pattern = taskChoiceSearchPattern(q);
    query.ilike("matching_project.name", pattern).or(`title.ilike.${JSON.stringify(pattern)},matching_project.not.is.null`);
  }
  const { data, error } = await query;
  if (error || !data) return NextResponse.json({ success: false }, { status: 500 });
  return NextResponse.json({ hasMore: data.length > TASK_CHOICE_PAGE_SIZE,
    choices: data.slice(0, TASK_CHOICE_PAGE_SIZE).map(task => ({ id: task.id, projectId: task.project_id, title: task.title, projectName: task.project.name })) });
}

export async function POST(request: Request) {
  const parsed = planRequestSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ success: false }, { status: 400 });
  const access = await resolveActiveStudioMembership();
  if (access.status !== "ACTIVE_STUDIO") return NextResponse.json({ success: false }, { status: 403 });
  const client = await createClient();
  const { studio_id: studioId, authenticatedUserId: userId } = access.membership;
  const input = parsed.data;
  if (input.action === "create") {
    const { error } = await client.from("task_plan_slots").insert({
      id: input.id, studio_id: studioId, task_id: input.taskId,
      starts_at: input.block.startsAt, ends_at: input.block.endsAt,
    });
    if (error) {
      if (error.code !== "23505") return NextResponse.json({ success: false }, { status: error.code === "42501" ? 403 : 400 });
      // A retry of the same successful request keeps the original slot.
      const { data } = await client.from("task_plan_slots").select("id").eq("id", input.id)
        .eq("studio_id", studioId).eq("user_id", userId).eq("task_id", input.taskId)
        .eq("starts_at", input.block.startsAt).eq("ends_at", input.block.endsAt).maybeSingle();
      if (!data) return NextResponse.json({ success: false }, { status: 409 });
    }
  } else {
    const slots = client.from("task_plan_slots");
    const mutation = input.action === "remove" ? slots.delete()
      : slots.update({ starts_at: input.block.startsAt, ends_at: input.block.endsAt });
    const { data, error } = await mutation.eq("studio_id", studioId).eq("user_id", userId).eq("id", input.id)
      .eq("starts_at", input.previous.startsAt).eq("ends_at", input.previous.endsAt).select("id").maybeSingle();
    if (error || !data) return NextResponse.json({ success: false }, { status: error ? 400 : 409 });
  }
  revalidatePath("/calendar");
  return NextResponse.json({ success: true });
}
