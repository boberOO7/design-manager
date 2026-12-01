import "server-only";

import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import { storedActionSchema } from "./action-inputs";
import { describeStoredAction } from "./action-preview";
import { isMcpCoverageV3Enabled } from "./config";
import { storedDomainActionSchema } from "./domain-tools";
import type { McpActor } from "./oauth/store";

const baselineOperations = new Set<string>(storedActionSchema.options.map((schema) => schema.shape.operation.value));
const maxPreviewBytes = 48 * 1024;

async function loadActionResult(actor: McpActor, id: string) {
  const { data, error } = await createAdminClient().rpc("ai_integration_get_action_result", {
    p_id: id, p_grant_id: actor.grantId,
  });
  const action = data?.[0];
  if (error || !action || (!baselineOperations.has(action.operation) && !isMcpCoverageV3Enabled())) return null;
  return action;
}

export async function readActionPreview(actor: McpActor, operation: string, intent: { id: string; status: string }) {
  if (intent.status !== "pending") return undefined;

  try {
    // Concurrent preparation can return an earlier persisted intent for the same key.
    const { data, error } = await createAdminClient().from("ai_integration_action_intents").select("payload")
      .eq("id", intent.id).eq("grant_id", actor.grantId).eq("user_id", actor.userId)
      .eq("studio_id", actor.studioId).eq("operation", operation)
      .eq("status", "pending").gt("expires_at", new Date().toISOString()).maybeSingle();
    if (error || !data) return undefined;
    const stored = storedActionSchema.safeParse(data.payload).data ?? storedDomainActionSchema.safeParse(data.payload).data;
    if (!stored || stored.operation !== operation) return undefined;
    const preview = await describeStoredAction(stored);
    if (Buffer.byteLength(JSON.stringify(preview)) > maxPreviewBytes) return undefined;
    // Authorize disclosure after loading and formatting via the live, grant-bound database gate.
    const current = await loadActionResult(actor, intent.id);
    if (current?.operation !== operation || current.status !== "pending") return undefined;
    return preview;
  } catch {
    return undefined;
  }
}

export async function readActionStatus(actor: McpActor, id: string) {
  const action = await loadActionResult(actor, id);
  if (!action) return null;
  const result = action.status === "completed" && action.result !== null ? z.json().safeParse(action.result).data : undefined;
  return { id, operation: action.operation, status: action.status,
    ...(result === undefined ? {} : { result }) };
}
