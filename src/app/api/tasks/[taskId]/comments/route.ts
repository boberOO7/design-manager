import { NextResponse } from "next/server";
import { z } from "zod";
import { resolveActiveStudioMembership } from "@/data/queries/active-studio-membership";
import { createClient } from "@/lib/supabase/server";
import { getVerifiedRequestUser } from "@/lib/supabase/delegated-read-context";

const commentInputSchema = z.object({ body: z.string().trim().min(1).max(2000) }).strict();
const uuidSchema = z.uuid();

async function getActor() {
  const resolution = await resolveActiveStudioMembership();
  if (resolution.status !== "ACTIVE_STUDIO") return null;
  const supabase = await createClient();
  const { user } = await getVerifiedRequestUser(supabase);
  return user && user.id === resolution.membership.authenticatedUserId ? { access: resolution.membership, supabase, user } : null;
}

export async function GET(_request: Request, { params }: { params: Promise<{ taskId: string }> }) {
  const { taskId } = await params;
  if (!uuidSchema.safeParse(taskId).success) return NextResponse.json({ error: "Task not found." }, { status: 404 });
  const actor = await getActor();
  if (!actor) return NextResponse.json({ error: "An active studio membership is required." }, { status: 401 });
  const { data, error } = await actor.supabase.from("task_comments")
    .select("id, task_id, author_id, body, created_at, author:profiles!task_comments_author_id_fkey(full_name, avatar_url)")
    .eq("task_id", taskId).order("created_at", { ascending: true }).order("id", { ascending: true }).limit(100);
  if (error) return NextResponse.json({ error: "Unable to load task comments." }, { status: 500 });
  return NextResponse.json({ comments: data ?? [] });
}

export async function POST(request: Request, { params }: { params: Promise<{ taskId: string }> }) {
  const { taskId } = await params;
  if (!uuidSchema.safeParse(taskId).success) return NextResponse.json({ error: "Task not found." }, { status: 404 });
  const actor = await getActor();
  if (!actor) return NextResponse.json({ error: "An active studio membership is required." }, { status: 401 });
  let body: unknown;
  try { body = await request.json(); } catch { return NextResponse.json({ error: "Enter a comment." }, { status: 400 }); }
  const parsed = commentInputSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: "Comments must contain 1–2000 characters." }, { status: 400 });

  const { data: task, error: taskError } = await actor.supabase.from("tasks")
    .select("id, project_id, project:projects!tasks_project_id_fkey!inner(id, studio_id, status, archived_at)")
    .eq("id", taskId).eq("project.studio_id", actor.access.studio_id).maybeSingle();
  const project = task?.project;
  if (taskError || !task || !project || project.archived_at !== null || project.status === "archived") {
    return NextResponse.json({ error: "The task was not found or is read-only." }, { status: 404 });
  }
  const { data, error } = await actor.supabase.from("task_comments").insert({
    task_id: taskId,
    project_id: task.project_id,
    studio_id: project.studio_id,
    author_id: actor.user.id,
    body: parsed.data.body,
  }).select("id, task_id, author_id, body, created_at, author:profiles!task_comments_author_id_fkey(full_name, avatar_url)").single();
  if (error || !data) return NextResponse.json({ error: "Unable to add the comment." }, { status: 403 });
  return NextResponse.json({ comment: data }, { status: 201 });
}
