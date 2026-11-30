-- Finance MCP reports expose aggregate projections only. In particular, saved
-- forecast item and issue arrays can contain compensation-level descriptions.
create view public.finance_mcp_current_budget with (security_invoker = true) as
select b.id, b.studio_id, b.year, b.category_id, c.name as category_name,
  c.direction, c.nature, b.revision, b.currency, b.months
from public.finance_current_budget b
join public.finance_categories c on c.studio_id = b.studio_id and c.id = b.category_id
where coalesce(c.default_key, '') not in ('salary', 'employee_bonus', 'employer_costs');
revoke all on public.finance_mcp_current_budget from public, anon, authenticated, service_role;
grant select on public.finance_mcp_current_budget to authenticated;

create view public.finance_mcp_saved_forecasts with (security_invoker = true) as
select s.id, s.studio_id, s.name, s.created_at, s.capture_order,
  jsonb_build_object(
    'version', s.forecast->'version', 'asOf', s.forecast->'asOf',
    'from', s.forecast->'from', 'through', s.forecast->'through',
    'cutover', s.forecast->'cutover', 'currency', s.forecast->'currency',
    'scenario', s.forecast->'scenario', 'horizon', s.forecast->'horizon',
    'cashBase', s.forecast->'cashBase', 'cashIncomplete', s.forecast->'cashIncomplete',
    'months', coalesce(s.forecast->'months', '[]'::jsonb)
  ) as forecast
from public.finance_forecast_snapshots s;
revoke all on public.finance_mcp_saved_forecasts from public, anon, authenticated, service_role;
grant select on public.finance_mcp_saved_forecasts to authenticated;

create view public.finance_mcp_project_totals with (security_invoker = true) as
select t.studio_id, t.project_id, p.name as project_name, p.status as project_status,
  t.currency, t.contract_amount, t.scheduled_amount, t.collected_amount,
  t.closed_amount, t.outstanding_amount, t.planned_amount, t.unscheduled_amount,
  t.contract_net_amount, t.contract_vat_amount, t.contract_gross_amount,
  t.scheduled_net_amount, t.scheduled_vat_amount, t.collected_net_amount, t.collected_vat_amount
from public.finance_project_totals t
join public.projects p on p.studio_id = t.studio_id and p.id = t.project_id
where t.stream = 'design';
revoke all on public.finance_mcp_project_totals from public, anon, authenticated, service_role;
grant select on public.finance_mcp_project_totals to authenticated;

create view public.finance_mcp_project_order_totals with (security_invoker = true) as
select t.studio_id, t.project_id, t.order_id, t.currency, t.payment_count,
  t.has_payment_history, t.contract_amount, t.scheduled_amount, t.collected_amount,
  t.closed_amount, t.outstanding_amount, t.planned_amount, t.unscheduled_amount
from public.finance_project_order_totals t where t.stream = 'design';
revoke all on public.finance_mcp_project_order_totals from public, anon, authenticated, service_role;
grant select on public.finance_mcp_project_order_totals to authenticated;

create view public.finance_mcp_project_payments with (security_invoker = true) as
select b.id, b.studio_id, b.project_id, b.order_id, b.currency, b.amount,
  b.settled_amount, b.remaining_amount, b.outstanding_amount, b.due_date,
  b.expected_payment_date, b.payment_state
from public.finance_project_expected_balances b
where b.stream = 'design' and b.direction = 'incoming' and b.commitment <> 'cancelled';
revoke all on public.finance_mcp_project_payments from public, anon, authenticated, service_role;
grant select on public.finance_mcp_project_payments to authenticated;

insert into private.ai_integration_read_endpoints(path, required_scope, admin_only) values
  ('/finance_mcp_current_budget', 'studioflow:finance:read', true),
  ('/finance_mcp_saved_forecasts', 'studioflow:finance:read', true),
  ('/finance_mcp_project_totals', 'studioflow:finance:read', true),
  ('/finance_mcp_project_order_totals', 'studioflow:finance:read', true),
  ('/finance_mcp_project_payments', 'studioflow:finance:read', true)
on conflict (path) do update set required_scope = excluded.required_scope, admin_only = excluded.admin_only;

notify pgrst, 'reload schema';
