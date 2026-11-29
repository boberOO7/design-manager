"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/form-field";
import { UserAvatar } from "@/components/ui/user-avatar";
import { formatDate } from "@/lib/utils";

type TaskComment = {
  id: string;
  author_id: string;
  body: string;
  created_at: string;
  author: { full_name: string; avatar_url: string | null } | null;
};

function parseComments(value: unknown): TaskComment[] {
  if (typeof value !== "object" || value === null || !("comments" in value) || !Array.isArray(value.comments)) return [];
  return value.comments as TaskComment[];
}

function parseComment(value: unknown): TaskComment | null {
  if (typeof value !== "object" || value === null || !("comment" in value)) return null;
  return value.comment as TaskComment;
}

export function TaskComments({ taskId, currentUserId, locale, readOnly }: { taskId: string; currentUserId: string; locale: string; readOnly: boolean }) {
  const t = useTranslations("Tasks");
  const [comments, setComments] = useState<TaskComment[]>([]);
  const [body, setBody] = useState("");
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void fetch(`/api/tasks/${taskId}/comments`, { cache: "no-store" })
      .then(async response => {
        if (!response.ok) throw new Error(t("commentsLoadError"));
        const result: unknown = await response.json();
        if (active) setComments(parseComments(result));
      })
      .catch(() => { if (active) setError(t("commentsLoadError")); })
      .finally(() => { if (active) setIsLoading(false); });
    return () => { active = false; };
  }, [taskId, t]);

  async function submitComment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!body.trim() || isSaving) return;
    setIsSaving(true);
    setError(null);
    try {
      const response = await fetch(`/api/tasks/${taskId}/comments`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ body }),
      });
      const result: unknown = await response.json();
      const comment = parseComment(result);
      if (!response.ok || !comment) throw new Error("comment");
      setComments(previous => [...previous, comment]);
      setBody("");
    } catch {
      setError(t("commentSaveError"));
    } finally {
      setIsSaving(false);
    }
  }

  return <section className="border-t border-[var(--ui-border-subtle)] pt-5" aria-labelledby={`task-comments-${taskId}`}>
    <div className="flex items-baseline justify-between gap-3">
      <h3 id={`task-comments-${taskId}`} className="text-sm font-semibold text-[var(--ui-text)]">{t("comments")}</h3>
      <span className="ui-numeric text-xs text-[var(--ui-text-muted)]">{comments.length}</span>
    </div>
    {isLoading ? <p className="mt-3 text-sm text-[var(--ui-text-muted)]">{t("commentsLoading")}</p>
      : comments.length ? <ol className="mt-3 space-y-4">{comments.map(comment => <li key={comment.id} className="flex gap-2.5">
        <UserAvatar decorative imageUrl={comment.author?.avatar_url ?? null} name={comment.author?.full_name ?? t("unknown")} size="boardCard" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5"><span className="text-xs font-semibold text-[var(--ui-text)]">{comment.author_id === currentUserId ? t("you") : comment.author?.full_name ?? t("unknown")}</span><time className="text-[11px] text-[var(--ui-text-muted)]" dateTime={comment.created_at}>{formatDate(comment.created_at, locale)}</time></div>
          <p className="mt-1 whitespace-pre-wrap break-words text-sm leading-6 text-[var(--ui-text-secondary)]">{comment.body}</p>
        </div>
      </li>)}</ol> : <p className="mt-3 text-sm text-[var(--ui-text-muted)]">{t("noTaskComments")}</p>}
    {error ? <p role="alert" className="mt-3 text-sm text-[var(--ui-danger-text)]">{error}</p> : null}
    {!readOnly ? <form className="mt-4 space-y-2" onSubmit={event => void submitComment(event)}>
      <Textarea aria-label={t("addTaskComment")} value={body} maxLength={2000} rows={3} disabled={isSaving} onChange={event => setBody(event.target.value)} placeholder={t("addTaskComment")} />
      <div className="flex justify-end"><Button type="submit" size="sm" disabled={isSaving || !body.trim()}>{isSaving ? t("sendingTaskComment") : t("sendTaskComment")}</Button></div>
    </form> : null}
  </section>;
}
