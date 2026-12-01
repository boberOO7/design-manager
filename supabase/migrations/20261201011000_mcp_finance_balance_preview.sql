-- Make the recorded account balance and settlement project part of the
-- prepared financial input, checked under the canonical ledger lock.
create or replace function studioflow_mcp_private.apply_domain_ticket()
returns void language plpgsql security definer set search_path = '' as $$
declare
  proof text := nullif(current_setting('request.headers',true),'')::jsonb->>'x-studioflow-approved-action';
  intent public.ai_integration_action_intents;
  endpoint text;
  current_balance numeric;
  expected_project_id uuid;
begin
  if proof is null then return; end if;
  if proof !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.][0-9a-f]{64}$'
    then raise insufficient_privilege using message='Invalid StudioFlow action execution credential'; end if;
  select a.* into intent from public.ai_integration_action_intents a
    where a.id=split_part(proof,'.',1)::uuid and a.user_id=(select auth.uid());
  if not found then raise insufficient_privilege using message='Invalid StudioFlow action execution credential'; end if;

  select t.mutation_endpoint into endpoint from private.ai_integration_domain_tools t where t.operation=intent.operation;
  if endpoint is null then
    if private.ai_integration_execution_intent_id() is null
      then raise insufficient_privilege using message='Invalid StudioFlow action execution credential'; end if;
    return;
  end if;
  if intent.payload->>'kind' is distinct from 'domain'
    or current_setting('transaction_read_only') is distinct from 'off'
    or current_setting('request.method',true)||' '||current_setting('request.path',true) is distinct from endpoint
    or not private.ai_integration_lock_write_context(intent.grant_id,intent.user_id,intent.studio_id,intent.operation)
    or not exists (select 1 from studioflow_mcp_private.active_grant(intent.grant_id))
  then raise insufficient_privilege using message='Invalid StudioFlow action execution credential'; end if;

  update public.ai_integration_action_intents a set guarded_write_at=clock_timestamp()
    where a.id=intent.id and a.status='claimed' and a.guarded_write_at is null
      and a.expires_at>clock_timestamp() and a.decided_at>clock_timestamp()-interval '90 seconds'
      and a.execution_ticket_hash=extensions.digest(convert_to(split_part(proof,'.',2),'UTF8'),'sha256');
  if not found then raise insufficient_privilege using message='Invalid StudioFlow action execution credential'; end if;
  if intent.operation in ('record_finance_movement','record_finance_expected_payment') then
    -- Share the canonical ledger writer's parent-first lock. Any change to
    -- the shown account balance invalidates the intent before posting.
    perform 1 from public.finance_settings setup where setup.studio_id=intent.studio_id for update;
    if not found then raise exception 'finance_preview_stale'; end if;
    select b.recorded_balance into current_balance from public.finance_account_balances b
      where b.studio_id=intent.studio_id and b.id=(intent.payload#>>'{request,accountId}')::uuid;
    if not found or current_balance is null
      or current_balance is distinct from (intent.payload#>>'{preview,snapshot,currentAccountBalance}')::numeric
    then raise exception 'finance_preview_stale'; end if;
    if intent.operation='record_finance_expected_payment' then
      select p.project_id into expected_project_id from public.finance_project_items p
        where p.studio_id=intent.studio_id and p.expected_item_id=(intent.payload#>>'{request,expectedItemId}')::uuid;
      if expected_project_id is distinct from (intent.payload#>>'{preview,snapshot,expectedProjectId}')::uuid
        then raise exception 'finance_preview_stale'; end if;
    end if;
  end if;
  perform set_config('studioflow_ai.domain_intent_id',intent.id::text,true);
end;
$$;

create or replace view public.finance_mcp_expected_balances with (security_invoker = true) as
select e.id, e.studio_id, e.direction, e.amount, e.currency, e.category_id,
  e.description, e.due_date, e.expected_payment_date, e.commitment, e.certainty,
  e.is_established, e.remaining_amount, e.settled_amount, e.payment_state,
  e.due_state, e.version, p.project_id
from public.finance_expected_balances e
left join public.finance_categories c on c.studio_id = e.studio_id and c.id = e.category_id
left join public.finance_project_items p on p.studio_id=e.studio_id and p.expected_item_id=e.id
where not exists (select 1 from public.finance_obligation_items o
    where o.studio_id = e.studio_id and o.expected_item_id = e.id)
  and coalesce(c.default_key, '') not in ('salary', 'employee_bonus', 'employer_costs');

notify pgrst, 'reload schema';
