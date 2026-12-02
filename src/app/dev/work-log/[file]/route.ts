import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { previews } from "../previews";
import { addPreviewNavigation } from "../preview-navigation";

export async function GET(_request: Request, { params }: { params: Promise<{ file: string }> }) {
  if (process.env.NODE_ENV !== "development") return new Response(null, { status: 404 });
  const { file } = await params;
  const preview = previews.find(item => item.file === file);
  if (!preview) return new Response(null, { status: 404 });

  const html = await readFile(join(process.cwd(), "design-previews/work-log", preview.file), "utf8");
  return new Response(addPreviewNavigation(html, preview), { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
}
