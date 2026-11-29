"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { resolveActiveStudioMembership } from "@/data/queries/active-studio-membership";
import { createClient } from "@/lib/supabase/server";

type DigestActionState = { status: "idle" | "saved" | "cancelled" | "error" | "forbidden" | "invalid" };

export async function setDailyDigestPreference(
  _previousState: DigestActionState,
  formData: FormData,
): Promise<DigestActionState> {
  const enabled = z.enum(["true", "false"]).safeParse(formData.get("enabled"));
  if (!enabled.success) return { status: "invalid" };

  const access = await resolveActiveStudioMembership();
  if (access.status !== "ACTIVE_STUDIO") return { status: "forbidden" };

  const grantIdValue = formData.get("grantId");
  const grantId = enabled.data === "true" ? z.uuid().safeParse(grantIdValue) : null;
  if (grantId && !grantId.success) return { status: "invalid" };

  const client = await createClient();
  const { error } = await client.rpc("ai_integration_set_digest_preference", {
    p_enabled: enabled.data === "true",
    ...(grantId?.success ? { p_grant_id: grantId.data } : {}),
  });
  if (error) {
    console.error("Unable to update daily digest preference", error);
    return { status: "error" };
  }

  revalidatePath("/settings/ai-integrations");
  return { status: enabled.data === "true" ? "saved" : "cancelled" };
}
