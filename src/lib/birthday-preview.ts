import "server-only";

import { cache } from "react";
import { cookies } from "next/headers";
import { getActiveStudioMembership, type ActiveStudioMembership } from "@/data/queries/active-studio-membership";

export const BIRTHDAY_PREVIEW_COOKIE = "studioflow-birthday-preview";

export function birthdayPreviewCookieValue(membership: ActiveStudioMembership) {
  return `${membership.studio_id}:${membership.authenticatedUserId}`;
}

export const getBirthdayPreviewUserId = cache(async () => {
  if (process.env.NODE_ENV !== "development") return null;
  const preview = (await cookies()).get(BIRTHDAY_PREVIEW_COOKIE)?.value;
  if (!preview) return null;
  const membership = await getActiveStudioMembership();
  return membership && preview === birthdayPreviewCookieValue(membership) ? membership.authenticatedUserId : null;
});
