create view public.finance_mcp_payment_availability with (security_invoker=true) as
select p.id,p.studio_id,p.direction,p.nature,p.category,p.description,p.financial_date,
  p.account_id,m.account_name,p.currency,p.original_amount,p.allocated_amount,p.unapplied_amount
from public.finance_payment_availability p
join public.finance_mcp_movements m on m.studio_id=p.studio_id and m.id=p.id;
revoke all on public.finance_mcp_payment_availability from public,anon,authenticated,service_role;
grant select on public.finance_mcp_payment_availability to authenticated;

create function public.allocate_mcp_finance_payment() returns uuid
language plpgsql security definer set search_path='' as $$
declare
  intent public.ai_integration_action_intents;
  approved jsonb;
  prepared jsonb;
  payment public.finance_mcp_payment_availability;
  item public.finance_mcp_expected_balances;
  category public.finance_categories;
begin
  select a.* into intent from public.ai_integration_action_intents a
    where a.id=private.ai_integration_domain_intent_id() and a.user_id=(select auth.uid())
      and a.operation='allocate_finance_payment' and a.status='claimed' and a.guarded_write_at is not null;
  if not found or not coalesce(private.is_finance_admin(intent.studio_id),false) then
    raise insufficient_privilege using message='An approved allocation action is required';
  end if;
  approved:=intent.payload->'request';
  prepared:=intent.payload->'preview'->'snapshot';
  perform 1 from public.finance_settings s where s.studio_id=intent.studio_id and s.finalized_at is not null for update;
  if not found then raise exception 'finance_finalized_setup_required'; end if;
  select p.* into payment from public.finance_mcp_payment_availability p
    where p.studio_id=intent.studio_id and p.id=(approved->>'movementId')::uuid;
  select i.* into item from public.finance_mcp_expected_balances i
    where i.studio_id=intent.studio_id and i.id=(approved->>'itemId')::uuid;
  select c.* into category from public.finance_categories c
    where c.studio_id=intent.studio_id and c.id=item.category_id for share;
  if payment.id is null or item.id is null or category.id is null
    or item.version is distinct from (prepared->>'version')::integer
    or item.remaining_amount is distinct from (prepared->>'remaining')::numeric
    or payment.unapplied_amount is distinct from (prepared->>'unapplied')::numeric
    or payment.account_name is distinct from prepared->>'account'
    or category.name is distinct from prepared->>'category'
    or category.nature is distinct from payment.nature
  then raise exception 'finance_preview_stale'; end if;
  return public.allocate_finance_payment(intent.studio_id,intent.id,item.id,payment.id,(approved->>'amount')::numeric);
end;
$$;
revoke all on function public.allocate_mcp_finance_payment() from public,anon,authenticated,service_role;
grant execute on function public.allocate_mcp_finance_payment() to authenticated;

insert into private.ai_integration_read_endpoints(path,required_scope,admin_only)
values ('/finance_mcp_payment_availability','studioflow:finance:read',true);
insert into private.ai_integration_domain_tools(operation,required_scope,admin_only,mutation_endpoint) values
  ('finance_payment_availability','studioflow:finance:read',true,null),
  ('allocate_finance_payment','studioflow:finance:write',true,'POST /rpc/allocate_mcp_finance_payment');

notify pgrst,'reload schema';
