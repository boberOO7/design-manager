import "server-only";

import { AsyncLocalStorage } from "node:async_hooks";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { ApplicationDatabase } from "@/types/application-database";

export const delegatedReadClient = new AsyncLocalStorage<SupabaseClient<ApplicationDatabase>>();
