"use server";

import { cookies } from "next/headers";
import { getActiveStudioMembership, resolveActiveStudioMembership } from "@/data/queries/active-studio-membership";
import { BIRTHDAY_PREVIEW_COOKIE, birthdayPreviewCookieValue } from "@/lib/birthday-preview";
import { createClient } from "@/lib/supabase/server";

export async function claimBirthdayGreeting(userId: string, studioId: string) {
  const access = await resolveActiveStudioMembership();
  if (access.status !== "ACTIVE_STUDIO" || access.membership.authenticatedUserId !== userId
    || access.membership.studio_id !== studioId) return null;

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("claim_birthday_greeting", { p_studio_id: studioId });
  if (error) {
    console.error("Unable to claim the birthday greeting.", error);
    return null;
  }

  const occasion = data[0]?.occasion;
  return occasion === "today" || occasion === "belated" ? occasion : null;
}

export async function setBirthdayPreview(enabled: boolean) {
  if (process.env.NODE_ENV !== "development") return;
  const membership = await getActiveStudioMembership();
  if (!membership) return;

  const cookieStore = await cookies();
  if (enabled === true) {
    cookieStore.set(BIRTHDAY_PREVIEW_COOKIE, birthdayPreviewCookieValue(membership), { httpOnly: true, sameSite: "lax", path: "/" });
  } else if (enabled === false) {
    cookieStore.delete(BIRTHDAY_PREVIEW_COOKIE);
  }
}
