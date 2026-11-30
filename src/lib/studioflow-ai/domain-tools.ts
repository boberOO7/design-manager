import { z } from "zod";
import type { DomainScope } from "./scopes";

export type DomainActor = { userId: string; studioId: string; isAdmin: boolean };
export type DomainJson = z.infer<ReturnType<typeof z.json>>;

export const domainPreviewSchema = z.strictObject({
  summary: z.string().trim().min(1).max(500),
  fields: z.array(z.strictObject({
    label: z.string().trim().min(1).max(100),
    value: z.string().max(6000),
  })).min(1).max(40),
  snapshot: z.json().optional(),
});
export type DomainPreview = z.infer<typeof domainPreviewSchema>;

export function previewTextFields(label: string, value: string): DomainPreview["fields"] {
  const chunks: string[] = [];
  let chunk = "";
  for (const character of value) {
    if (chunk.length + character.length > 6000) {
      chunks.push(chunk);
      chunk = "";
    }
    chunk += character;
  }
  if (chunk) chunks.push(chunk);
  return chunks.map((text, index) => ({ label: index ? `${label} (continued)` : label, value: text }));
}

export const storedDomainActionSchema = z.strictObject({
  kind: z.literal("domain"),
  operation: z.string().regex(/^[a-z][a-z0-9_]{0,63}$/),
  request: z.json(),
  preview: domainPreviewSchema,
});
export type StoredDomainAction = z.infer<typeof storedDomainActionSchema>;

export type DomainExecutionStatus = "completed" | "failed" | "uncertain";
export type DomainExecutionOutcome = { status: DomainExecutionStatus; result?: DomainJson };
export type DomainExecutionContext = { intentId: string; origin: string; snapshot?: DomainJson };
type DomainAccess = { name: string; title: string; scope?: DomainScope; adminOnly?: boolean };

export type DomainRead = DomainAccess & {
  description: string;
  inputSchema: z.ZodType<unknown>;
  execute(input: unknown, actor: DomainActor): Promise<object | null>;
};

export function defineDomainRead<Input>(spec: DomainAccess & {
  description: string;
  inputSchema: z.ZodType<Input>;
  execute(input: Input, actor: DomainActor): Promise<object | null>;
}): DomainRead {
  return { ...spec, execute: (input, actor) => spec.execute(spec.inputSchema.parse(input), actor) };
}

export type DomainAction = DomainAccess & {
  description?: string;
  endpoint: `${"POST" | "PATCH" | "DELETE" | "PUT"} /rest/v1/${string}`;
  toolSchema: z.ZodType<{ idempotencyKey: string; request: unknown }>;
  normalize(request: unknown): DomainJson;
  prepare(request: unknown, actor: DomainActor): Promise<DomainPreview>;
  execute(request: unknown, actor: DomainActor, context: DomainExecutionContext): Promise<DomainExecutionOutcome>;
};

export function defineDomainAction<Input>(spec: DomainAccess & {
  description?: string;
  endpoint: DomainAction["endpoint"];
  requestSchema: z.ZodType<Input>;
  prepare(request: Input, actor: DomainActor): Promise<DomainPreview>;
  execute(request: Input, actor: DomainActor, context: DomainExecutionContext): Promise<DomainExecutionOutcome>;
}): DomainAction {
  return {
    ...spec,
    toolSchema: z.strictObject({ idempotencyKey: z.uuid(), request: spec.requestSchema }),
    normalize: (request) => z.json().parse(spec.requestSchema.parse(request)),
    prepare: (request, actor) => spec.prepare(spec.requestSchema.parse(request), actor).then((preview) => domainPreviewSchema.parse(preview)),
    execute: (request, actor, context) => spec.execute(spec.requestSchema.parse(request), actor, context),
  };
}
