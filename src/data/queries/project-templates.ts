import "server-only";

import { getActiveStudioMembership } from "@/data/queries/active-studio-membership";
import { createClient } from "@/lib/supabase/server";
import { isProjectPriority, isProjectTypeKey, type ProjectTypeKey } from "@/lib/validation/project";
import { templateStageNamesSchema, templateStageProgressMethodsSchema, isProjectTemplateDependencyMode, isProjectTemplateStage, reduceTemplateDirectDependencies, type ProjectTemplate, type ProjectTemplateTask } from "@/lib/project-templates";

export async function getStudioProjectTemplates(): Promise<ProjectTemplate[]> {
  return (await loadStudioProjectTemplates()).items;
}

export async function getStudioProjectTemplatePage(page: { offset: number; limit: number }) {
  return loadStudioProjectTemplates(page);
}

async function loadStudioProjectTemplates(page?: { offset: number; limit: number }): Promise<{ items: ProjectTemplate[]; total: number }> {
  const membership = await getActiveStudioMembership();
  if (!membership) return { items: [], total: 0 };
  const supabase = await createClient();
  let templateQuery = supabase.from("project_templates")
    .select("id, name, folder_id, project_type, is_active, is_default, stage_progress_methods, stage_names", page ? { count: "exact" } : undefined)
    .eq("studio_id", membership.studio_id).eq("is_active", true).order("name");
  if (page) templateQuery = templateQuery.order("id").range(page.offset, page.offset + page.limit - 1);
  const { data: templates, count, error: templateError } = await templateQuery;
  if (page && templateError?.code === "PGRST103") {
    const current = await supabase.from("project_templates").select("id", { count: "exact", head: true })
      .eq("studio_id", membership.studio_id).eq("is_active", true);
    if (!current.error && current.count !== null && page.offset >= current.count) return { items: [], total: current.count };
  }
  if (templateError) throw new Error("Unable to load project templates.", { cause: templateError });
  const validTemplates = (templates ?? []).filter((template): template is typeof template & { project_type: ProjectTypeKey } => isProjectTypeKey(template.project_type));
  const total = count ?? validTemplates.length;
  if (!validTemplates.length) return { items: [], total };
  const { data: tasks, error: taskError } = await supabase.from("project_template_tasks").select("id, template_id, stage, title, priority, position, checklist_template_id, include_in_productivity, expected_workdays, dependency_mode, depends_on_positions").in("template_id", validTemplates.map((template) => template.id)).order("stage").order("position").order("id");
  if (taskError) throw new Error("Unable to load project template tasks.", { cause: taskError });
  const validTasks = (tasks ?? []).flatMap((task): Array<Omit<ProjectTemplateTask, "dependsOnIds"> & { templateId: string; dependsOnPositions: number[] }> => {
    if (!isProjectTemplateStage(task.stage) || !isProjectPriority(task.priority) || !isProjectTemplateDependencyMode(task.dependency_mode)) return [];
    return [{ id: task.id, templateId: task.template_id, stage: task.stage, title: task.title, priority: task.priority, position: task.position, checklistTemplateId: task.checklist_template_id, includeInProductivity: task.include_in_productivity, expectedWorkdays: task.expected_workdays, dependencyMode: task.dependency_mode, dependsOnPositions: task.depends_on_positions }];
  });
  const items = validTemplates.map((template) => {
    const templateTasks = validTasks.filter((task) => task.templateId === template.id);
    const tasksByPosition = new Map(templateTasks.map((task) => [`${task.stage}:${task.position}`, task.id]));
    const mappedTasks = templateTasks.map((task) => ({
      id: task.id,
      stage: task.stage,
      title: task.title,
      priority: task.priority,
      position: task.position,
      checklistTemplateId: task.checklistTemplateId,
      includeInProductivity: task.includeInProductivity,
      expectedWorkdays: task.expectedWorkdays,
      dependencyMode: task.dependencyMode,
      dependsOnIds: task.dependencyMode === "custom" ? task.dependsOnPositions.flatMap((position) => {
        const dependencyId = tasksByPosition.get(`${task.stage}:${position}`);
        return dependencyId && dependencyId !== task.id ? [dependencyId] : [];
      }) : [],
    }));
    return {
      id: template.id, name: template.name, folderId: template.folder_id, projectType: template.project_type, isActive: template.is_active, isDefault: template.is_default,
      stageProgressMethods: templateStageProgressMethodsSchema.parse(template.stage_progress_methods),
      stageNames: templateStageNamesSchema.parse(template.stage_names),
      tasks: mappedTasks.map((task) => task.dependencyMode === "custom"
        ? { ...task, dependsOnIds: reduceTemplateDirectDependencies(mappedTasks, task.dependsOnIds) }
        : task),
    };
  });
  return { items, total };
}
