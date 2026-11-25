import type { MyOfficeAssignment } from "@/data/queries/office-assignments";
import { isOfficeAssignmentOverdue } from "@/lib/office-assignments";
import { isTaskOverdue } from "@/lib/tasks";
import { getActiveCorrection } from "@/lib/task-corrections";
import { TASK_PRIORITY_VALUES, type MyTask, type TaskPriority } from "@/types/tasks";

export type InboxItem = {
  title: string;
  priority: string;
  deadline: string | null;
  overdue: boolean;
  completed: boolean;
} & ({ kind: "project"; task: MyTask } | { kind: "office"; assignment: MyOfficeAssignment });

export type InboxGroup = { id: string; name: string; status: string | null; items: InboxItem[] };
export type InboxFilters = { period: "all" | "overdue" | "today" | "week"; search: string; project: string; type: "all" | "project" | "office"; state: "active" | "completed" | "all"; priority: "all" | TaskPriority };
export const INBOX_SORT_OPTIONS = ["deadline", "priority", "title"] as const;
export type InboxSort = (typeof INBOX_SORT_OPTIONS)[number];

export function getInboxPreviewCount(rowHeights: number[], availableHeight: number, disclosureHeight: number): number {
  let usedHeight = 0;
  let previewCount = 0;
  for (const height of rowHeights) {
    usedHeight += height;
    if (usedHeight > availableHeight) return Math.max(1, previewCount);
    if (usedHeight + disclosureHeight <= availableHeight) previewCount++;
  }
  return rowHeights.length;
}

export function getMyTasksInbox(tasks: MyTask[], assignments: MyOfficeAssignment[], filters: InboxFilters, today: string, { sort = "deadline", locale }: { sort?: InboxSort; locale?: string } = {}): InboxGroup[] {
  const search = filters.search.trim().toLocaleLowerCase();
  const weekEnd = new Date(`${today}T00:00:00Z`);
  weekEnd.setUTCDate(weekEnd.getUTCDate() + 7);
  const weekEndDate = weekEnd.toISOString().slice(0, 10);
  const groups = new Map<string, InboxGroup>();

  function include(item: InboxItem): boolean {
    if (search && !item.title.toLocaleLowerCase().includes(search)) return false;
    if (filters.priority !== "all" && item.priority !== filters.priority) return false;
    if (filters.period === "overdue") return item.overdue;
    if (filters.period === "today") return item.deadline === today;
    if (filters.period === "week") return item.deadline !== null && item.deadline >= today && item.deadline <= weekEndDate;
    return true;
  }

  function compareItems(left: InboxItem, right: InboxItem): number {
    if (left.completed !== right.completed) return left.completed ? 1 : -1;
    if (sort === "title") return left.title.localeCompare(right.title, locale);
    if (sort === "priority") {
      const priorityDiff = TASK_PRIORITY_VALUES.findIndex((priority) => priority === right.priority)
        - TASK_PRIORITY_VALUES.findIndex((priority) => priority === left.priority);
      if (priorityDiff) return priorityDiff;
    }
    if (left.overdue !== right.overdue) return left.overdue ? -1 : 1;
    if (left.deadline !== right.deadline) {
      if (!left.deadline) return 1;
      if (!right.deadline) return -1;
      return left.deadline.localeCompare(right.deadline);
    }
    return left.title.localeCompare(right.title, locale);
  }

  if (filters.type !== "office") for (const task of tasks) {
    const correction = getActiveCorrection(task);
    const completed = task.status === "completed" && !correction;
    const deadline = correction ? correction.due_date : task.due_date;
    if (task.status === "cancelled" || (filters.state === "active" && completed) || (filters.state === "completed" && !completed) || (filters.project !== "all" && filters.project !== task.project_id)) continue;
    const item: InboxItem = { kind: "project", task, title: task.title, priority: task.priority, deadline, overdue: correction ? Boolean(deadline && deadline < today) : isTaskOverdue(task, today), completed };
    if (!include(item)) continue;
    const group = groups.get(task.project_id) ?? { id: task.project_id, name: task.project.name, status: task.project.status, items: [] };
    group.items.push(item);
    groups.set(group.id, group);
  }
  if (filters.type !== "project" && (filters.project === "all" || filters.project === "office")) for (const assignment of assignments) {
    const completed = assignment.status === "done";
    if (assignment.status === "cancelled" || (filters.state === "active" && completed) || (filters.state === "completed" && !completed)) continue;
    const item: InboxItem = { kind: "office", assignment, title: assignment.title, priority: assignment.priority, deadline: assignment.deadline, overdue: isOfficeAssignmentOverdue(assignment.deadline, assignment.status, today), completed };
    if (!include(item)) continue;
    const group = groups.get("office") ?? { id: "office", name: "", status: null, items: [] };
    group.items.push(item);
    groups.set(group.id, group);
  }
  return [...groups.values()].map((group) => ({ ...group, items: group.items.sort(compareItems) }))
    .sort((left, right) => compareItems(left.items[0], right.items[0]) || left.name.localeCompare(right.name, locale));
}
