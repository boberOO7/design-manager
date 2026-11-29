"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { resolveActiveStudioMembership } from "@/data/queries/active-studio-membership";
import { createClient } from "@/lib/supabase/server";
import { areLocalAiActionsEnabled } from "@/lib/studioflow-ai/config";

const enabledSchema = z.enum(["true", "false"]);
const grantIdSchema = z.uuid();

type AiIntegrationActionState = { status: "idle" | "saved" | "revoked" | "error" | "forbidden" | "invalid" };

export async function setAiIntegrationsEnabled(_previousState: AiIntegrationActionState, formData: FormData): Promise<AiIntegrationActionState> {
  const enabled = enabledSchema.safeParse(formData.get("enabled"));
  if (!enabled.success) return { status: "invalid" as const };

  const access = await resolveActiveStudioMembership();
  if (access.status !== "ACTIVE_STUDIO" || access.membership.system_role !== "admin") {
    return { status: "forbidden" as const };
  }

  const client = await createClient();
  const { error } = await client.rpc("ai_integration_set_settings", {
    p_enabled: enabled.data === "true",
    p_write_enabled: false,
  });
  if (error) {
    console.error("Unable to update AI integration settings", error);
    return { status: "error" as const };
  }

  revalidatePath("/settings/ai-integrations");
  return { status: "saved" as const };
}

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

export async function setAiIntegrationWriteEnabled(_previousState: AiIntegrationActionState, formData: FormData): Promise<AiIntegrationActionState> {
  const enabled = enabledSchema.safeParse(formData.get("enabled"));
  if (!enabled.success) return { status: "invalid" };
  const access = await resolveActiveStudioMembership();
  if (!areLocalAiActionsEnabled() || access.status !== "ACTIVE_STUDIO"
    || access.membership.system_role !== "admin") return { status: "forbidden" };
  const { error } = await (await createClient()).rpc("ai_integration_set_write_enabled", { p_enabled: enabled.data === "true" });
  if (error) return { status: "error" };
  revalidatePath("/settings/ai-integrations");
  return { status: "saved" };
}
