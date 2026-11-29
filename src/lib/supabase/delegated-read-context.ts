import "server-only";

import { AsyncLocalStorage } from "node:async_hooks";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { ApplicationDatabase } from "@/types/application-database";

type RequestClient = SupabaseClient<ApplicationDatabase>;

export const delegatedReadClient = new AsyncLocalStorage<{ client: RequestClient; userId?: string }>();

export async function getVerifiedRequestUser(client: RequestClient) {
  const userId = delegatedReadClient.getStore()?.userId;
  if (userId) return { user: { id: userId, email: null }, error: null };
  const { data, error } = await client.auth.getUser();
  return { user: data.user, error };
}
