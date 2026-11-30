begin;
select plan(22);

select ok(private.ai_integration_valid_scopes(array['studioflow:read']), 'legacy read remains valid');
select ok(private.ai_integration_valid_scopes(array['studioflow:read','studioflow:write']), 'legacy write remains valid');
select ok(not private.ai_integration_valid_scopes(array['studioflow:read','studioflow:read']), 'duplicated capabilities are invalid on disk');
select ok(not private.ai_integration_valid_scopes(array['studioflow:read','studioflow:admin']), 'undefined capabilities are invalid');
select ok(private.ai_integration_valid_scopes(array['studioflow:read','studioflow:finance:read']), 'finance read is independent of write');
select ok(not private.ai_integration_valid_scopes(array['studioflow:read','studioflow:write','studioflow:finance:write']), 'finance write needs consent to finance read');
select ok(not private.ai_integration_valid_scopes(array['studioflow:read','studioflow:finance:read','studioflow:finance:write']), 'finance write needs general action consent');

select ok(not private.ai_integration_can_use_action('record_finance_movement',
  array['studioflow:read','studioflow:write','studioflow:finance:read'],true), 'finance read plus old write cannot request finance write');
select ok(private.ai_integration_can_use_action('record_finance_movement',
  array['studioflow:read','studioflow:write','studioflow:finance:read','studioflow:finance:write'],true), 'finance write is defined for an administrator');
select ok(not private.ai_integration_can_use_action('record_finance_movement',
  array['studioflow:read','studioflow:write','studioflow:finance:read','studioflow:finance:write'],false), 'finance permission checks the live role');
select ok(exists (select 1 from private.ai_integration_domain_tools
  where operation='finance_recognized_profitability' and required_scope='studioflow:finance:read'
    and admin_only and mutation_endpoint is null), 'recognized profitability has a scoped read audit entry');
select is((select count(*)::integer from private.ai_integration_domain_tools
  where operation in ('finance_budgets','finance_saved_forecasts','finance_project_reports')
    and required_scope='studioflow:finance:read' and admin_only and mutation_endpoint is null),
  3, 'budget, saved forecast and project reports have scoped read audit entries');
select ok(not private.ai_integration_can_use_action('create_lead_proposal',
  array['studioflow:read','studioflow:write'],true), 'old grants cannot request a proposal');
select ok(not private.ai_integration_can_use_action('convert_crm_lead_to_project',
  array['studioflow:read','studioflow:write'],true), 'project write alone cannot request CRM conversion');
select ok(private.ai_integration_can_use_action('convert_crm_lead_to_project',
  array['studioflow:read','studioflow:write','studioflow:crm'],true), 'CRM conversion requires current administrator access and CRM consent');
select ok(not private.ai_integration_can_use_action('create_submission',
  array['studioflow:read','studioflow:write'],true), 'old grants cannot request a confidential submission');
select ok(private.ai_integration_can_use_action('create_submission',
  array['studioflow:read','studioflow:write','studioflow:confidential'],false), 'eligible members can request a confidential submission');

select ok(not exists (select 1 from private.ai_integration_read_endpoints where path in
  ('/finance_payroll_cash','/finance_obligation_items','/submission_admin_details','/crm_candidates','/rpc/get_finance_overview')),
  'raw confidential records and side-effecting reports are outside delegated reads');
select ok(not has_function_privilege('authenticated','public.ai_integration_get_action_result(uuid,uuid)','execute'),
  'browser sessions cannot query result receipts for arbitrary MCP grants');
select ok(not has_function_privilege('studioflow_mcp','public.ai_integration_claim_action(uuid,text,boolean)','execute'),
  'native MCP credentials cannot claim a browser action');

set local role authenticated;
select throws_ok($$select public.ai_integration_save_work_log_entry()$$,'42501',
  'Approved Work Log action required','manual Work Log wrapper needs the transaction-bound approval');
select throws_ok($$select public.save_crm_lead_proposal_approved(
  'cd130000-0000-0000-0000-000000000010'::uuid,'{}'::jsonb,'{}'::jsonb,''
)$$,'42501',null,'proposal wrapper needs the transaction-bound approval');
reset role;

select * from finish();
rollback;
