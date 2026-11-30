import { z } from "zod";

export const readPage = z.object({
  limit: z.number().int().min(1).max(40).default(20),
  offset: z.number().int().min(0).max(2_147_483_647).default(0),
});

export function readPageResult<Item>(rows: Item[], { limit, offset }: z.output<typeof readPage>) {
  return {
    items: rows.slice(0, limit),
    nextOffset: rows.length > limit ? offset + limit : null,
  };
}

export function literalSearchPattern(query: string) {
  return `%${query.replace(/[\\%_]/g, "\\$&")}%`;
}

export function readText(value: string, limit: number): string;
export function readText(value: string | null, limit: number): string | null;
export function readText(value: string | null, limit: number) {
  if (value === null || value.length <= limit) return value;
  return `${value.slice(0, limit - 1).replace(/[\uD800-\uDBFF]$/u, "")}…`;
}
