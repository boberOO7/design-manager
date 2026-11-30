-- Register the scoped Finance report reads alongside their existing Data API gates.
insert into private.ai_integration_domain_tools(operation,required_scope,admin_only,mutation_endpoint) values
  ('finance_budgets','studioflow:finance:read',true,null),
  ('finance_saved_forecasts','studioflow:finance:read',true,null),
  ('finance_project_reports','studioflow:finance:read',true,null);
