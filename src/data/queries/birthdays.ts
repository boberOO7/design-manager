import "server-only";

import type { ActiveStudioMembership } from "@/data/queries/active-studio-membership";
import { queryActiveCalendarMembers } from "@/data/queries/calendar-members";
import { isBirthdayToday } from "@/lib/birthday-experience";
import { createClient } from "@/lib/supabase/server";

type BirthdayMember = { id: string; name: string; avatarUrl: string | null };

export async function getCoworkerBirthdaysToday(membership: ActiveStudioMembership, today: string): Promise<BirthdayMember[]> {
  const supabase = await createClient();
  const birthdays: BirthdayMember[] = [];
  const pageSize = 1000;
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await queryActiveCalendarMembers(supabase, membership.studio_id)
      .neq("user_id", membership.authenticatedUserId)
      .not("profile.birth_date", "is", null)
      .order("id").range(offset, offset + pageSize - 1);
    if (error) {
      console.error("Unable to load today's team birthdays.", error);
      return [];
    }
    for (const { profile } of data) {
      if (isBirthdayToday(profile.birth_date, today)) {
        birthdays.push({ id: profile.id, name: profile.full_name, avatarUrl: profile.avatar_url });
      }
    }
    if (data.length < pageSize) return birthdays;
  }
}
