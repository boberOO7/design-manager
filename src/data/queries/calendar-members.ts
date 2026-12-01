import "server-only";

import type { createClient } from "@/lib/supabase/server";

export function queryActiveCalendarMembers(supabase: Awaited<ReturnType<typeof createClient>>, studioId: string) {
  return supabase.from("studio_members")
    .select("id, user_id, joined_at, profile:profiles!studio_members_user_id_fkey!inner(id, full_name, avatar_url, birth_date, is_active)")
    .eq("studio_id", studioId)
    .eq("is_active", true)
    .eq("profile.is_active", true);
}
