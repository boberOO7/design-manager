import { NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getDailyWorkLog, getWeeklyWorkLog, getWorkLogChoices, getWorkLogReminders, getWorkLogBusyBlocksForMember } from "@/data/queries/work-log";
import { loadAllRows } from "@/data/queries/all-rows";
import { resolveActiveStudioMembership } from "@/data/queries/active-studio-membership";
import { createClient } from "@/lib/supabase/server";
import { instantToDateOnly } from "@/lib/calendar";
import { isWorkLogDateEditable, workLogInputSchema, workLogRowKey, workLogBusyBlocksSchema } from "@/lib/work-log";
import { canPlaceTaskTimeBlock, taskTimeBlocksSchema, type TaskTimeBlock } from "@/lib/task-work-timeline";
import { scheduleAutomaticLabor } from "@/lib/finance-automatic-labor";
import { TASK_CHOICE_PAGE_SIZE, taskChoiceSearchParams } from "@/lib/task-choice-search";

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const date = params.get("date") ?? instantToDateOnly(new Date().toISOString());
  if (!z.iso.date().safeParse(date).success) return NextResponse.json({ success: false }, { status: 400 });
  const mode = params.get("mode") ?? "day";
  if (!["day", "week", "reminders", "choices"].includes(mode)) return NextResponse.json({ success: false }, { status: 400 });
  if (mode === "choices") {
    const scope = params.get("scope");
    const search = taskChoiceSearchParams(params);
    const cursor = params.get("cursor");
    const cursorGroups = scope === "other" ? /^(other):\d+$/ : /^(assigned|collaborator|review|correction):\d+$/;
    const cursorOffset = cursor ? Number(cursor.split(":")[1]) : 0;
    if (!search.success || (scope !== "personal" && scope !== "other" && scope !== "timeline")
      || cursor !== null && (!cursorGroups.test(cursor) || !Number.isSafeInteger(cursorOffset)
        || cursorOffset < 0 || cursorOffset > Number.MAX_SAFE_INTEGER - TASK_CHOICE_PAGE_SIZE)) return NextResponse.json({ success: false }, { status: 400 });
    const choices = await getWorkLogChoices({ date, scope, q: search.data.q, cursor });
    return choices ? NextResponse.json(choices) : NextResponse.json({ success: false }, { status: 403 });
  }
  const taskId = params.get("taskId");
  if (taskId && !z.uuid().safeParse(taskId).success) return NextResponse.json({ success: false }, { status: 400 });
  const log = mode === "reminders" ? await getWorkLogReminders() : mode === "week" ? await getWeeklyWorkLog(date) : await getDailyWorkLog(date, taskId ?? undefined);
  return log ? NextResponse.json(log) : NextResponse.json({ success: false }, { status: 403 });
}

function changedIntervals(proposed: readonly TaskTimeBlock[], saved: readonly TaskTimeBlock[] = []) {
  return proposed.filter(block => !saved.some(existing => Date.parse(existing.startsAt) === Date.parse(block.startsAt)
    && Date.parse(existing.endsAt) === Date.parse(block.endsAt)));
}

export async function PUT(request: Request) {
  const input = workLogInputSchema.safeParse(await request.json().catch(() => null));
  if (!input.success || !isWorkLogDateEditable(input.data.date, instantToDateOnly(new Date().toISOString()))) return NextResponse.json({ success: false }, { status: 400 });
  const access = await resolveActiveStudioMembership();
  if (access.status !== "ACTIVE_STUDIO") return NextResponse.json({ success: false }, { status: 403 });
  if (input.data.entries.some(entry => entry.activity_kind === "internal") && access.membership.system_role !== "admin") {
    return NextResponse.json({ success: false }, { status: 403 });
  }
  const client = await createClient();
  const incomingEntries = input.data.entries.filter(entry => entry.time_blocks?.length);
  const hasLunchIntervals = Boolean(input.data.lunchBreaks?.length);
  if (incomingEntries.length || hasLunchIntervals) {
    const savedEntries = incomingEntries.length ? await loadAllRows((from, to) => client.from("work_log_entries")
      .select("activity_kind,task_id,review_round_id,correction_id,internal_activity_type,time_blocks")
      .eq("studio_id", access.membership.studio_id).eq("user_id", access.membership.authenticatedUserId).eq("work_date", input.data.date)
      .order("id").range(from, to)) : { data: [], error: null };
    if (savedEntries.error || !savedEntries.data) throw new Error("Unable to check saved Work Log intervals.", { cause: savedEntries.error });
    const savedByKey = new Map(savedEntries.data.map(row => {
      const parsed = taskTimeBlocksSchema.safeParse(row.time_blocks);
      return [workLogRowKey(row), parsed.success ? parsed.data : []] as const;
    }));
    const newTaskIntervals = incomingEntries.flatMap(entry => changedIntervals(entry.time_blocks ?? [], savedByKey.get(workLogRowKey(entry))));
    let savedLunchIntervals: TaskTimeBlock[] = [];
    if (hasLunchIntervals || (input.data.lunchBreaks === undefined && newTaskIntervals.length > 0)) {
      const savedLunch = await client.from("work_log_lunch_breaks").select("intervals,is_fixed")
        .eq("studio_id", access.membership.studio_id).eq("user_id", access.membership.authenticatedUserId)
        .eq("work_date", input.data.date).maybeSingle();
      if (savedLunch.error) throw new Error("Unable to check saved lunch intervals.", { cause: savedLunch.error });
      const prior = taskTimeBlocksSchema.safeParse(savedLunch.data?.intervals);
      if (prior.success) savedLunchIntervals = prior.data;
      if (input.data.lunchBreaks === undefined && savedLunch.data?.is_fixed && newTaskIntervals.some(block => !canPlaceTaskTimeBlock(block, savedLunchIntervals))) {
        return NextResponse.json({ success: false, reason: "lunch_policy_conflict", fixedLunch: savedLunchIntervals[0], lunchBreaks: [] }, { status: 409 });
      }
    }
    const newLunchIntervals = changedIntervals(input.data.lunchBreaks ?? [], savedLunchIntervals);
    const changed = [...newTaskIntervals, ...newLunchIntervals];
    if (changed.length) {
      const dayIntervals = [...incomingEntries.flatMap(entry => entry.time_blocks ?? []), ...(input.data.lunchBreaks ?? savedLunchIntervals)];
      if (changed.some(block => !canPlaceTaskTimeBlock(block, dayIntervals.filter(other => other !== block)))) {
        return NextResponse.json({ success: false, reason: "interval_conflict" }, { status: 409 });
      }
      const busyBlocks = workLogBusyBlocksSchema.parse(await getWorkLogBusyBlocksForMember(client, access.membership.studio_id,
        access.membership.authenticatedUserId, input.data.date));
      const conflict = changed.some(block => !canPlaceTaskTimeBlock(block, busyBlocks));
      if (conflict) return NextResponse.json({ success: false, reason: "calendar_conflict", busyBlocks }, { status: 409 });
    }
  }
  const args = { p_work_date: input.data.date, p_entries: input.data.entries, p_timer_snapshot: input.data.timerSnapshot };
  const { error } = input.data.lunchBreaks === undefined
    ? await client.rpc("save_daily_work_log", args)
    : await client.rpc("save_daily_work_log_with_lunch", { ...args, p_lunch_breaks: input.data.lunchBreaks });
  if (error?.message === "lunch_policy_conflict") {
    const latest = await getDailyWorkLog(input.data.date);
    if (!latest) return NextResponse.json({ success: false }, { status: 403 });
    return NextResponse.json({ success: false, reason: "lunch_policy_conflict", fixedLunch: latest.fixedLunch ?? null, lunchBreaks: latest.lunchBreaks }, { status: 409 });
  }
  if (error) return NextResponse.json({ success: false }, { status: 400 });
  scheduleAutomaticLabor(access.membership.studio_id);
  revalidatePath(`/team/${access.membership.authenticatedUserId}`);
  revalidatePath("/statistics");
  revalidatePath("/calendar");
  return NextResponse.json({ success: true });
}
