import "server-only";

import { createClient } from "@/lib/supabase/server";
import type { TemplateFolder, TemplateFolderKind } from "@/lib/template-folders";

export async function getTemplateFolders(studioId: string, kind: TemplateFolderKind): Promise<TemplateFolder[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.from("template_folders").select("id, name").eq("studio_id", studioId).eq("kind", kind).order("name");
  if (error) throw new Error("Unable to load template folders.", { cause: error });
  return data ?? [];
}
