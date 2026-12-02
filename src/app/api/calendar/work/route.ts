import { NextResponse } from "next/server";
import { z } from "zod";
import { resolveActiveStudioMembership } from "@/data/queries/active-studio-membership";
import { getCalendarWorkItems } from "@/data/queries/calendar";

const rangeSchema = z.object({ start: z.iso.date(), end: z.iso.date() }).refine(({ start, end }) => {
  const span = (Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86_400_000;
  // Month is the longest view and contains 42 dates, including both bounds.
  return span >= 0 && span < 42;
});

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const range = rangeSchema.safeParse({ start: params.get("start"), end: params.get("end") });
  if (!range.success) return NextResponse.json({ success: false }, { status: 400 });
  const access = await resolveActiveStudioMembership();
  if (access.status !== "ACTIVE_STUDIO") return NextResponse.json({ success: false }, { status: 403 });
  const items = await getCalendarWorkItems(access.membership.studio_id, range.data);
  return NextResponse.json({ items, range: range.data });
}
