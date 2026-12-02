"use server";

import { z } from "zod";
import { getActiveStudioAdmin } from "@/data/queries/active-studio-admin";
import { createClient } from "@/lib/supabase/server";
import { workdayGuideSchema, type WorkdayGuide } from "@/lib/workday-guide";
import { scheduleAutomaticLabor } from "@/lib/finance-automatic-labor";

export async function saveStandardWorkday(minutes: number): Promise<boolean> {
  const input = z.number().int().positive().max(2147483647).safeParse(minutes);
  if (!input.success) return false;
  const admin = await getActiveStudioAdmin();
  if (!admin) return false;
  const client = await createClient();
  const { error } = await client.rpc("set_standard_workday_minutes", { p_studio_id: admin.studio_id, p_minutes: input.data });
  if (error) return false;
  scheduleAutomaticLabor(admin.studio_id);
  return true;
}

export async function saveWorkdayGuide(guide: WorkdayGuide): Promise<boolean> {
  const input = workdayGuideSchema.safeParse(guide);
  if (!input.success) return false;
  const admin = await getActiveStudioAdmin();
  if (!admin) return false;
  const client = await createClient();
  const lunchSettingsWereProvided = input.data.fixedLunchStartMinute !== undefined ||
    input.data.fixedLunchEndMinute !== undefined;
  const { error } = lunchSettingsWereProvided
    ? await client.rpc("set_studio_workday_guide_with_lunch", {
      p_studio_id: admin.studio_id, p_start_minute: input.data.startMinute, p_end_minute: input.data.endMinute,
      ...(input.data.fixedLunchStartMinute != null && input.data.fixedLunchEndMinute != null
        ? { p_fixed_lunch_start_minute: input.data.fixedLunchStartMinute, p_fixed_lunch_end_minute: input.data.fixedLunchEndMinute }
        : {}),
    })
    : await client.rpc("set_studio_workday_guide", {
      p_studio_id: admin.studio_id, p_start_minute: input.data.startMinute, p_end_minute: input.data.endMinute,
    });
  return !error;
}
