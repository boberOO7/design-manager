import type { AbstractIntlMessages } from "next-intl";
import type en from "../../messages/en.json";

type Namespace = keyof typeof en;

// Whole namespaces belong to domains, including their optional editors/drawers.
const taskMessages = ["Tasks", "ReviewTimer", "Checklists", "Templates", "Status", "Priority", "Validation", "Roles"] as const;

export const messageScopes = {
  root: ["Common", "Account"],
  shell: ["Navigation", "Notifications", "CitySearch", "WorkLog", "TaskStages", "ReviewTimer", "Birthday"],
  dashboard: ["Dashboard", "OfficeAssignments", ...taskMessages],
  projects: ["Projects", "ProjectForm", "ProjectTypes", "ProjectWorkspace", "Workspace", "StageConfiguration", "StageTaskEditor", "BoardTaskCard", "ProjectTemplates", "Team", "Calendar", ...taskMessages],
  tasks: ["OfficeAssignments", ...taskMessages],
  calendar: ["Calendar", "TimeOff", "Status", "Priority"],
  crm: ["Crm", "Finance", "ProjectWorkspace", "ProjectForm", "ProjectTypes", "Priority", "Roles"],
  finance: ["Finance"],
  feedback: ["Feedback"],
  statistics: ["Statistics", "TimeOff"],
  office: ["Office"],
  equipment: ["Equipment"],
  assignments: ["OfficeAssignments"],
  submissions: ["Submissions"],
  team: ["Team", "Roles"],
  profile: ["EmployeeProfile"],
  aiIntegrations: ["AiIntegrations"],
  administration: ["Administration", "Availability", "Calendar", "TimeOff", "Templates"],
  leaderboard: ["Leaderboard", "Administration"],
  contractors: ["Contractors"],
} as const satisfies Record<string, readonly Namespace[]>;

export function selectMessages(messages: AbstractIntlMessages, scope: keyof typeof messageScopes): AbstractIntlMessages {
  return Object.fromEntries(messageScopes[scope].map((namespace) => {
    const value = messages[namespace];
    if (!value) throw new Error(`Missing translation namespace: ${namespace}`);
    return [namespace, value];
  }));
}
