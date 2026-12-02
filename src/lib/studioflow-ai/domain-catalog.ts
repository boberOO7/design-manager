import "server-only";

import { isDeepStrictEqual } from "node:util";
import type { ActiveStudioMembership } from "@/data/queries/active-studio-membership";
import { areAiActionsEnabled } from "./config";
import { crmActions } from "./crm/actions";
import { crmReads } from "./crm/reads";
import {
  type DomainAction, type DomainActor, type DomainRead, type StoredDomainAction,
} from "./domain-tools";
import { financeActions } from "./finance/actions";
import { allocateFinancePayment, financePaymentAvailability } from "./finance/allocations";
import { financeProfitabilityReads } from "./finance/profitability-reads";
import { financeReads } from "./finance/reads";
import { financeReportReads } from "./finance/report-reads";
import { financeReversalAction } from "./finance/reversal-action";
import { createProjectProposal, projectProposalReads } from "./finance/project-proposals";
import { markWorkNotificationRead } from "./notification-action";
import { operationsActions } from "./operations/actions";
import { calendarEventEditActions } from "./operations/calendar-event-edit";
import { calendarOperationalActions } from "./operations/calendar-operational-actions";
import { calendarOverrideActions } from "./operations/calendar-overrides";
import { lifecycleActions } from "./operations/lifecycle-actions";
import { projectControlActions } from "./operations/project-controls";
import { projectDirectionActions } from "./operations/project-direction-actions";
import { projectMaintenanceActions } from "./operations/project-maintenance";
import { projectMemberRemovalActions } from "./operations/project-member-removal";
import { taskCorrectionActions } from "./operations/task-correction-actions";
import { taskReviewDecisionActions } from "./operations/task-review-decision";
import { taskWorkflowActions } from "./operations/task-workflow-actions";
import { studioActions, studioReads } from "./studio";
import { equipmentControlActions } from "./studio/equipment-controls";
import { studioOperationalActions } from "./studio/operational-actions";
import { listTemplateFolders, templateFolderActions } from "./studio/template-folders";
import { workstationActions } from "./studio/workstation-actions";
import { removeWorkLogEntry, saveWorkLogEntry } from "./work-log-action";
import { internalWorkLogActions } from "./work-log-internal-action";

export const domainReads: readonly DomainRead[] = [
  ...studioReads, listTemplateFolders, ...crmReads, ...financeReads, ...financeReportReads, ...financeProfitabilityReads,
  ...projectProposalReads, financePaymentAvailability,
];
export const domainActions: readonly DomainAction[] = [
  ...operationsActions, ...calendarOperationalActions, ...calendarEventEditActions, ...calendarOverrideActions, ...lifecycleActions,
  ...projectControlActions, ...projectDirectionActions, ...projectMaintenanceActions,
  ...projectMemberRemovalActions, ...taskCorrectionActions, ...taskReviewDecisionActions, ...taskWorkflowActions,
  saveWorkLogEntry, removeWorkLogEntry, ...internalWorkLogActions, markWorkNotificationRead,
  ...studioActions, ...studioOperationalActions, ...equipmentControlActions, ...workstationActions, ...templateFolderActions,
  ...crmActions, ...financeActions, financeReversalAction, createProjectProposal, allocateFinancePayment,
];
const actionsByName = new Map(domainActions.map((action) => [action.name, action]));
export function domainActor(membership: ActiveStudioMembership): DomainActor {
  return {
    userId: membership.authenticatedUserId,
    studioId: membership.studio_id,
    isAdmin: membership.system_role === "admin",
  };
}

export function getDomainAction(action: StoredDomainAction) {
  return areAiActionsEnabled() ? actionsByName.get(action.operation) : undefined;
}

export async function executeDomainAction(
  definition: DomainAction,
  action: StoredDomainAction,
  actor: DomainActor,
  intentId: string,
  origin: string,
) {
  if (definition.adminOnly && !actor.isAdmin) return { status: "failed" as const };
  const current = await definition.prepare(action.request, actor).catch(() => null);
  if (!current || !isDeepStrictEqual(current, action.preview)) return { status: "failed" as const };
  return definition.execute(action.request, actor, { intentId, origin, snapshot: action.preview.snapshot });
}
