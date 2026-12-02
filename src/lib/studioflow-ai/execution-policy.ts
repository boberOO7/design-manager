/**
 * Execution class for the existing MCP write catalog.
 *
 * This is an allowlist. New operations stay unavailable until they receive an
 * explicit classification here. Client-side consent never changes this class.
 */
export const MCP_EXECUTION_POLICY = Object.freeze({
  create_task: "direct",
  update_task_status: "direct",
  add_task_comment: "direct",
  create_calendar_event: "direct",
  edit_task: "direct",
  delete_project_task: "prepare",
  update_task_checklist_item: "direct",
  assign_task_checklist_template: "prepare",
  create_task_correction: "prepare",
  manage_task_correction: "prepare",
  resolve_task_review: "prepare",

  create_project_from_template: "prepare",
  edit_project: "prepare",
  update_project_actual_dates: "prepare",
  change_project_lifecycle: "prepare",
  archive_project: "prepare",
  restore_project: "prepare",
  assign_project_member: "prepare",
  remove_project_member: "prepare",
  update_project_stage_configuration: "prepare",
  create_project_work_direction: "prepare",
  update_project_work_direction: "prepare",
  reorder_project_work_direction: "prepare",
  set_project_work_direction_status: "prepare",

  create_operational_calendar_event: "direct",
  replace_calendar_event_participants: "direct",
  reschedule_calendar_event: "direct",
  edit_calendar_event: "prepare",
  cancel_calendar_event: "prepare",
  edit_calendar_occurrence: "prepare",
  cancel_calendar_occurrence: "prepare",
  respond_calendar_invitation: "direct",
  request_time_off: "direct",
  cancel_time_off_request: "prepare",
  approve_time_off_request: "prepare",
  reject_time_off_request: "prepare",

  save_work_log_entry: "direct",
  remove_work_log_entry: "prepare",
  save_internal_work_log_entry: "prepare",
  mark_work_notification_read: "direct",

  create_contractor: "direct",
  update_contractor: "direct",
  set_contractor_project_link: "prepare",
  create_equipment: "direct",
  update_equipment: "direct",
  assign_equipment: "direct",
  record_equipment_history: "direct",
  create_workstations: "direct",
  update_workstation_metadata: "direct",
  assign_workstation_employee: "direct",
  start_equipment_service: "direct",
  complete_equipment_service: "direct",
  create_office_assignment: "direct",
  transition_office_assignment: "direct",
  manage_office_assignment: "prepare",

  save_project_template: "prepare",
  save_checklist_template: "prepare",
  save_direction_preset: "prepare",
  create_template_folder: "prepare",
  rename_template_folder: "prepare",
  delete_template_folder: "prepare",
  move_templates_to_folder: "prepare",

  create_submission: "direct",
  add_submission_comment: "direct",
  manage_submission: "prepare",
  save_feedback_template: "prepare",
  create_project_feedback: "direct",

  create_crm_lead: "direct",
  update_crm_lead: "direct",
  update_crm_lead_status: "direct",
  update_crm_lead_follow_up: "direct",
  delete_crm_lead: "prepare",
  convert_crm_lead_to_project: "prepare",
  create_lead_proposal: "prepare",

  record_finance_movement: "prepare",
  save_finance_expected_item: "prepare",
  cancel_finance_project_expectation: "prepare",
  record_finance_expected_payment: "prepare",
  transfer_finance_funds: "prepare",
  allocate_finance_payment: "prepare",
  reverse_finance_movement: "prepare",
  create_project_proposal: "prepare",
} as const satisfies Record<string, "direct" | "prepare">);

export type McpMutationOperation = keyof typeof MCP_EXECUTION_POLICY;
export type McpExecutionPolicy = (typeof MCP_EXECUTION_POLICY)[McpMutationOperation];

function isMutationOperation(operation: string): operation is McpMutationOperation {
  return Object.hasOwn(MCP_EXECUTION_POLICY, operation);
}

export function getExecutionPolicy(operation: string): McpExecutionPolicy | null {
  return isMutationOperation(operation) ? MCP_EXECUTION_POLICY[operation] : null;
}

type PreparedOperation = {
  [Operation in McpMutationOperation]: (typeof MCP_EXECUTION_POLICY)[Operation] extends "prepare" ? Operation : never;
}[McpMutationOperation];

const preparedConsequences: Record<PreparedOperation, string> = {
  delete_project_task: "Deletes the selected task if it has no recorded Work Log entries.",
  assign_task_checklist_template: "Applies the selected template to the task checklist using the replacement options shown.",
  create_task_correction: "Starts a correction linked to the original task and keeps its existing completion record.",
  manage_task_correction: "Updates the correction workflow and records the decision on the task.",
  resolve_task_review: "Records the review decision and applies the resulting task transition when the review rules allow it.",
  create_project_from_template: "Creates a project and instantiates the selected template defaults and tasks if included.",
  edit_project: "Updates the project record and the project information shown across StudioFlow.",
  update_project_actual_dates: "Corrects the actual dates shown in project history and reporting.",
  change_project_lifecycle: "Applies the lifecycle transition shown and changes whether production work is available.",
  archive_project: "Moves the project out of active work and makes it read-only until restored.",
  restore_project: "Returns the project to its saved lifecycle state and makes it visible outside the archive.",
  assign_project_member: "Adds the person to the project team with the role shown.",
  remove_project_member: "Removes the project assignment and applies the task reassignments shown.",
  update_project_stage_configuration: "Changes the available stages and statuses for the project board.",
  create_project_work_direction: "Adds a production direction and its associated configuration to the project.",
  update_project_work_direction: "Changes the settings for this production direction and its tasks as shown.",
  reorder_project_work_direction: "Changes the display order of the production directions within this project.",
  set_project_work_direction_status: "Changes the production direction’s status and the availability of work within it.",
  cancel_calendar_event: "Removes the selected event or series from active calendars.",
  edit_calendar_event: "Updates the event details and invitations shown in the preview.",
  edit_calendar_occurrence: "Changes the selected occurrence while keeping the series schedule.",
  cancel_calendar_occurrence: "Removes the selected occurrence from active calendars while keeping the series schedule.",
  cancel_time_off_request: "Withdraws the request and updates its calendar and availability effects.",
  approve_time_off_request: "Records your approval. Time off becomes effective when all required approvals are recorded.",
  reject_time_off_request: "Records the rejection and the review note shown on the request.",
  save_internal_work_log_entry: "Changes the user’s Work Log and the time totals that use this entry.",
  remove_work_log_entry: "Removes the selected entry from the caller’s submitted Work Log and updates its time totals.",
  set_contractor_project_link: "Adds or removes the association shown on the contractor and project profiles.",
  manage_office_assignment: "Updates the responsible teammate, deadline, priority, and status shown for the assignment.",
  save_project_template: "Saves the shared project template and its settings for future use.",
  save_checklist_template: "Saves the shared checklist template and its items for future use.",
  save_direction_preset: "Saves the studio defaults used when creating directions of this kind.",
  create_template_folder: "Adds a shared folder to the selected template collection.",
  rename_template_folder: "Changes the folder name for users of the selected template collection.",
  delete_template_folder: "Removes the folder and moves its templates to Uncategorized.",
  move_templates_to_folder: "Moves all listed templates to the selected destination.",
  manage_submission: "Records the status change and any response on the submitted record.",
  save_feedback_template: "Saves the selected survey revision and applies the draft or publish choice shown.",
  convert_crm_lead_to_project: "Creates a project from the lead and records the conversion in CRM.",
  delete_crm_lead: "Permanently removes the lead and its CRM history and clears its follow-up.",
  create_lead_proposal: "Saves a commercial proposal revision in CRM and generates its PDF.",
  record_finance_movement: "Posts a ledger entry, updates the account balance, and records any project attribution shown.",
  save_finance_expected_item: "Updates the expected payment and its forecast without posting money to an account.",
  cancel_finance_project_expectation: "Cancels the project expectation and retains any settled amount as shown in the preview.",
  record_finance_expected_payment: "Posts the payment and applies the settlement to the expected item.",
  transfer_finance_funds: "Posts the transfer to both accounts and records the specified fee.",
  allocate_finance_payment: "Applies part of a recorded payment to the expected item and updates its remaining balance.",
  reverse_finance_movement: "Posts a linked reversal and retains the original ledger entry in the audit trail.",
  create_project_proposal: "Saves an immutable commercial proposal revision for the project and generates its PDF.",
};

function isPreparedOperation(operation: string): operation is PreparedOperation {
  return isMutationOperation(operation) && MCP_EXECUTION_POLICY[operation] === "prepare";
}

export function describeExecutionConsequence(operation: string) {
  if (operation === "create_calendar_event") return "Creates the recurring calendar series shown in the preview.";
  return isPreparedOperation(operation) ? preparedConsequences[operation] : null;
}
