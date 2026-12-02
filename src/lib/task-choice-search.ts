import { z } from "zod";

export const TASK_CHOICE_PAGE_SIZE = 30;
export const TASK_CHOICE_MAX_QUERY_LENGTH = 160;

const searchSchema = z.object({
  q: z.string().trim().max(TASK_CHOICE_MAX_QUERY_LENGTH),
  offset: z.coerce.number().int().min(0).max(Number.MAX_SAFE_INTEGER - TASK_CHOICE_PAGE_SIZE),
});

export function taskChoiceSearchParams(params: URLSearchParams) {
  return searchSchema.safeParse({ q: params.get("q") ?? "", offset: params.get("offset") ?? 0 });
}

export function taskChoiceSearchPattern(query: string) {
  return `%${query.replace(/[\\%_]/g, "\\$&")}%`;
}

export const planTaskChoiceSchema = z.object({ id: z.uuid(), projectId: z.uuid(), title: z.string(), projectName: z.string() });
export type PlanTaskChoice = z.infer<typeof planTaskChoiceSchema>;
