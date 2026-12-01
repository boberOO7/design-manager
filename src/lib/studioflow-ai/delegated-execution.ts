import "server-only";

import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import { storedActionSchema } from "./action-inputs";
import { readActionStatus } from "./action-view";
import type { AiIntegrationConfig } from "./config";
import { domainActor, executeDomainAction, getDomainAction } from "./domain-catalog";
import { storedDomainActionSchema, type DomainExecutionOutcome } from "./domain-tools";
import { executeBaselineAction } from "./execute-action";
import { getExecutionPolicy } from "./execution-policy";
import type { McpActor } from "./oauth/store";
import { withDelegatedAiAction } from "./read-actor";

export const intentReference = z.strictObject({ id: z.uuid(), fingerprint: z.string().regex(/^[0-9a-f]{64}$/) });

export async function decideExecution(
  config: AiIntegrationConfig,
  actor: McpActor,
  { id, fingerprint }: z.infer<typeof intentReference>,
  execute: boolean,
) {
  if (!actor.writeAllowed) return null;
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("ai_integration_decide_execution", {
    p_id: id, p_fingerprint: fingerprint, p_grant_id: actor.grantId, p_access_hash: actor.accessTokenHash,
    p_native_session_id: actor.delegation.id, p_execute: execute,
  });
  const claim = data?.[0];
  if (error || !claim) return null;
  if (claim.ticket) {
    const outcome = await runClaimedAction(config, actor, id, claim).catch((): DomainExecutionOutcome => ({ status: "uncertain" }));
    const { error: finishError } = await admin.rpc("ai_integration_finish_execution", {
      p_id: id, p_grant_id: actor.grantId, p_status: outcome.status, p_result: outcome.result ?? null,
    });
    if (finishError) console.error("Unable to record the StudioFlow AI action outcome", { id, code: finishError.code });
  }
  return readActionStatus(actor, id);
}

async function runClaimedAction(
  config: AiIntegrationConfig,
  actor: McpActor,
  id: string,
  claim: { operation: string; payload: unknown; ticket: string },
): Promise<DomainExecutionOutcome> {
  const domain = storedDomainActionSchema.safeParse(claim.payload).data;
  const definition = domain && getDomainAction(domain);
  const stored = domain ?? storedActionSchema.safeParse(claim.payload).data;
  if (!stored || stored.operation !== claim.operation || !getExecutionPolicy(claim.operation)
      || (domain && (!definition || (definition.scope && !actor.scopes.includes(definition.scope))))) {
    return { status: "failed" };
  }
  const authorized = await withDelegatedAiAction(actor, {
    id, operation: claim.operation, ticket: claim.ticket, endpoint: definition?.endpoint,
  }, async (membership) => {
    if ("kind" in stored) {
      if (!definition) return { status: "failed" as const };
      return executeDomainAction(definition, stored, domainActor(membership), id, config.origin);
    }
    return executeBaselineAction(stored, config.origin);
  });
  return authorized.authorized ? authorized.value : { status: "failed" };
}
