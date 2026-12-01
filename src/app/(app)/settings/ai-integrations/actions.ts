"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { resolveActiveStudioMembership } from "@/data/queries/active-studio-membership";
import { createClient } from "@/lib/supabase/server";

const grantIdSchema = z.uuid();

type AiIntegrationActionState = { status: "idle" | "revoked" | "error" | "forbidden" | "invalid" };

export async function revokeAiIntegrationGrant(_previousState: AiIntegrationActionState, formData: FormData): Promise<AiIntegrationActionState> {
  const grantId = grantIdSchema.safeParse(formData.get("grantId"));
  if (!grantId.success) return { status: "invalid" as const };

  const access = await resolveActiveStudioMembership();
  if (access.status !== "ACTIVE_STUDIO") return { status: "forbidden" as const };

  const client = await createClient();
  const { error } = await client.rpc("ai_integration_revoke_grant", {
    p_grant_id: grantId.data,
  });
  if (error) {
    console.error("Unable to revoke AI integration access", error);
    return { status: "error" as const };
  }

  revalidatePath("/settings/ai-integrations");
  return { status: "revoked" as const };
}
