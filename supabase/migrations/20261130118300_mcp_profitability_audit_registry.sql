-- Use the same scoped tool registry for permission checks and audit events.
insert into private.ai_integration_domain_tools(operation,required_scope,admin_only,mutation_endpoint)
values ('finance_recognized_profitability','studioflow:finance:read',true,null);
