export function submissionPublicFields(row: {
  id: string;
  type: string;
  request_category: string | null;
  title: string;
  status: string;
  is_anonymous: boolean;
  priority: string;
  deadline: string | null;
  created_at: string;
  updated_at: string;
  author: { full_name: string } | null;
  responsible: { profile: { full_name: string } } | null;
}) {
  return {
    id: row.is_anonymous ? null : row.id,
    type: row.type,
    requestCategory: row.request_category,
    title: row.title,
    status: row.status,
    anonymous: row.is_anonymous,
    authorName: row.is_anonymous ? null : row.author?.full_name ?? null,
    responsibleName: row.is_anonymous ? null : row.responsible?.profile.full_name ?? null,
    priority: row.priority,
    deadline: row.deadline,
    createdAt: row.is_anonymous ? row.created_at.slice(0, 10) : row.created_at,
    updatedAt: row.is_anonymous ? row.updated_at.slice(0, 10) : row.updated_at,
  };
}
