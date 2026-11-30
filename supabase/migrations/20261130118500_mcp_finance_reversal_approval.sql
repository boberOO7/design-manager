-- Reversals preview immutable ledger legs plus every linked allocation and
-- project cash attribution, then recheck that projection before the canonical reversal.
create function private.finance_mcp_reversal_projection(p_studio_id uuid,p_movement_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  original public.finance_movements;
  category public.finance_categories;
  projection jsonb;
  legs jsonb;
  allocations jsonb;
  attributions jsonb;
  leg_count integer;
begin
  if not private.is_finance_admin(p_studio_id) then raise exception 'finance_admin_required'; end if;
  select * into original from public.finance_movements
    where studio_id=p_studio_id and id=p_movement_id;
  if not found or original.kind not in ('incoming','outgoing','transfer')
    or original.nature='owner_distribution' or original.financial_date>(now() at time zone 'Europe/Kyiv')::date
    or not exists(select 1 from public.finance_settings where studio_id=p_studio_id and finalized_at is not null)
    then raise exception 'finance_reversal_unavailable'; end if;
  if exists(select 1 from public.finance_movements r where r.studio_id=p_studio_id
      and r.kind='reversal' and r.related_movement_id=original.id) then raise exception 'finance_already_reversed'; end if;
  -- A live refund changes the cash amount and attribution consequences. Reversals
  -- of refunds and already-refunded sources stay on the canonical Finance UI.
  if exists(select 1 from public.finance_movements f where f.studio_id=p_studio_id
      and f.kind='refund' and f.related_movement_id=original.id) then raise exception 'finance_reverse_refunds_first'; end if;
  select * into category from public.finance_categories where studio_id=p_studio_id and id=original.category_id;
  if original.kind<>'transfer' and (category.id is null or category.nature='owner_distribution'
    or category.default_key in ('salary','employee_bonus','employer_costs')) then raise exception 'finance_reversal_unavailable'; end if;
  if exists(select 1 from public.finance_payroll_cash p where p.studio_id=p_studio_id and p.movement_id=original.id)
    or exists(select 1 from public.finance_trip_entries t where t.studio_id=p_studio_id and t.movement_id=original.id)
    or exists(select 1 from public.finance_recognition_entries r where r.studio_id=p_studio_id and r.movement_id=original.id)
    or exists(select 1 from public.finance_movement_corrections c where c.studio_id=p_studio_id
      and (c.original_movement_id=original.id or c.replacement_movement_id=original.id))
    or exists(select 1 from public.finance_allocations a
      join public.finance_obligation_items l on l.studio_id=a.studio_id and l.expected_item_id=a.expected_item_id
      join public.finance_obligations o on o.studio_id=l.studio_id and o.id=l.obligation_id
      where a.studio_id=p_studio_id and a.movement_id=original.id and o.kind in ('payroll','bonus'))
    or exists(select 1 from public.finance_allocations a
      join public.finance_expected_items i on i.studio_id=a.studio_id and i.id=a.expected_item_id
      join public.finance_categories c on c.studio_id=i.studio_id and c.id=i.category_id
      where a.studio_id=p_studio_id and a.movement_id=original.id
        and (c.nature='owner_distribution' or c.default_key in ('salary','employee_bonus','employer_costs')))
    then raise exception 'finance_reversal_unavailable'; end if;
  if original.kind='transfer' and exists(select 1 from public.finance_allocations a
      where a.studio_id=p_studio_id and a.movement_id=original.id) then raise exception 'finance_reversal_unavailable'; end if;

  select count(*) into leg_count from public.finance_movement_entries e
    join public.finance_accounts a on a.studio_id=e.studio_id and a.id=e.account_id
    where e.studio_id=p_studio_id and e.movement_id=original.id;
  if leg_count=0 or (original.kind='transfer' and leg_count not in (2,3)) then raise exception 'finance_reversal_unavailable'; end if;
  select coalesce(jsonb_agg(jsonb_build_object(
      'role',e.entry_role,'accountId',e.account_id,'accountName',a.name,'currency',e.currency,
      'amount',e.amount::text,'reversalAmount',(-e.amount)::text,
      'reportingCurrency',e.reporting_currency,'reportingAmount',e.reporting_amount::text,
      'reversalReportingAmount',(-e.reporting_amount)::text,'fxRate',e.fx_rate::text,
      'fxSource',e.fx_source,'fxEffectiveDate',e.fx_effective_date
    ) order by e.entry_role),'[]'::jsonb) into legs
    from public.finance_movement_entries e
    join public.finance_accounts a on a.studio_id=e.studio_id and a.id=e.account_id
    where e.studio_id=p_studio_id and e.movement_id=original.id;

  select coalesce(jsonb_agg(jsonb_build_object(
      'allocationId',x.id,'expectedItemId',x.expected_item_id,'description',i.description,
      'projectId',pi.project_id,'projectName',p.name,
      'obligationAmount',x.remaining_obligation::text,'paymentAmount',x.remaining_payment::text,
      'releaseObligationAmount',(-x.remaining_obligation)::text,'releasePaymentAmount',(-x.remaining_payment)::text,
      'obligationCurrency',x.obligation_currency,'paymentCurrency',x.payment_currency,
      'settlementRate',x.settlement_rate::text,'settlementSource',x.settlement_source,
      'settlementEffectiveDate',x.settlement_effective_date
    ) order by x.created_at desc,x.id desc),'[]'::jsonb) into allocations
    from (
      select a.*,a.amount+coalesce((select sum(r.amount) from public.finance_allocations r
        where r.studio_id=a.studio_id and r.released_allocation_id=a.id),0) as remaining_obligation,
        a.payment_amount+coalesce((select sum(r.payment_amount) from public.finance_allocations r
        where r.studio_id=a.studio_id and r.released_allocation_id=a.id),0) as remaining_payment
      from public.finance_allocations a where a.studio_id=p_studio_id and a.movement_id=original.id and a.amount>0
    ) x join public.finance_expected_items i on i.studio_id=p_studio_id and i.id=x.expected_item_id
    left join public.finance_project_items pi on pi.studio_id=p_studio_id and pi.expected_item_id=x.expected_item_id
    left join public.projects p on p.studio_id=pi.studio_id and p.id=pi.project_id
    where x.remaining_payment>0 and x.remaining_obligation>0;

  select coalesce(jsonb_agg(jsonb_build_object(
      'projectId',i.project_id,'projectName',p.name,'amount',i.amount::text,
      'reversalAmount',(-i.amount)::text,'currency',e.currency
    ) order by p.name,i.project_id),'[]'::jsonb) into attributions
    from public.finance_project_cash_raw i
    join public.projects p on p.studio_id=i.studio_id and p.id=i.project_id
    join public.finance_movement_entries e on e.studio_id=i.studio_id and e.movement_id=i.movement_id and e.entry_role='primary'
    where i.studio_id=p_studio_id and i.movement_id=original.id;

  projection:=jsonb_build_object(
    'movement',jsonb_build_object('id',original.id,'kind',original.kind,'date',original.financial_date,
      'nature',original.nature,'category',original.category,'description',original.description),
    'legs',legs,'allocations',allocations,'projectAttributions',attributions);
  return projection;
end;
$$;
revoke all on function private.finance_mcp_reversal_projection(uuid,uuid) from public,anon,authenticated,service_role;

create function public.get_finance_mcp_reversal_preview(p_studio_id uuid,p_movement_id uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select private.finance_mcp_reversal_projection(p_studio_id,p_movement_id)
$$;
revoke all on function public.get_finance_mcp_reversal_preview(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.get_finance_mcp_reversal_preview(uuid,uuid) to authenticated;

create function public.record_ai_finance_movement_reversal(
  p_studio_id uuid,p_request_id uuid,p_movement_id uuid,p_date date,p_reason text,p_snapshot jsonb
) returns uuid language plpgsql security definer set search_path='' as $$
declare
  setup public.finance_settings;
  intent public.ai_integration_action_intents;
  existing public.finance_movements;
  original public.finance_movements;
  current_projection jsonb;
  payload jsonb;
  reason text:=btrim(p_reason);
  result uuid;
begin
  if not private.is_finance_admin(p_studio_id) then raise exception 'finance_admin_required'; end if;
  select * into intent from public.ai_integration_action_intents
    where id=private.ai_integration_domain_intent_id() and id=p_request_id
      and user_id=(select auth.uid()) and studio_id=p_studio_id
      and operation='reverse_finance_movement' and status='claimed'
      and guarded_write_at is not null and expires_at>now() and payload->>'kind'='domain';
  if not found or intent.payload->'request'->>'movementId' is distinct from p_movement_id::text
    or intent.payload->'request'->>'reason' is distinct from reason
    or intent.payload->'preview'->'snapshot' is distinct from p_snapshot
    or p_snapshot->>'movementId' is distinct from p_movement_id::text
    or p_snapshot->>'reason' is distinct from reason
    or (p_snapshot->'projection'->'movement'->>'id') is distinct from p_movement_id::text
    or nullif(p_snapshot->>'canonicalDate','')::date is distinct from p_date
    or not private.ai_integration_lock_write_context(intent.grant_id,intent.user_id,intent.studio_id,intent.operation) then
    raise insufficient_privilege using message='Invalid approved finance reversal intent';
  end if;
  if p_request_id is null or p_movement_id is null or p_date is null
    or char_length(reason) not between 1 and 2000 then raise exception 'finance_input_invalid'; end if;
  select * into setup from public.finance_settings where studio_id=p_studio_id for update;
  if not found or setup.finalized_at is null then raise exception 'finance_finalized_setup_required'; end if;
  payload:=jsonb_build_object('kind','reversal','relatedMovementId',p_movement_id,'date',p_date,'reason',reason);
  select * into existing from public.finance_movements where studio_id=p_studio_id and request_id=p_request_id;
  if found then
    if existing.request_payload is distinct from payload or existing.kind<>'reversal'
      or existing.related_movement_id is distinct from p_movement_id or existing.financial_date is distinct from p_date
      or existing.description is distinct from reason then raise exception 'finance_request_conflict'; end if;
    return existing.id;
  end if;
  select * into original from public.finance_movements where studio_id=p_studio_id and id=p_movement_id for update;
  if not found or original.financial_date is distinct from p_date then raise exception 'finance_preview_stale'; end if;
  current_projection:=private.finance_mcp_reversal_projection(p_studio_id,p_movement_id);
  if p_snapshot->'projection' is distinct from current_projection then raise exception 'finance_preview_stale'; end if;
  result:=public.reverse_finance_movement(p_studio_id,p_request_id,p_movement_id,p_date,reason);
  return result;
end;
$$;
revoke all on function public.record_ai_finance_movement_reversal(uuid,uuid,uuid,date,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.record_ai_finance_movement_reversal(uuid,uuid,uuid,date,text,jsonb) to authenticated;

create function public.record_mcp_finance_reversal() returns uuid
language plpgsql security definer set search_path='' as $$
declare intent public.ai_integration_action_intents; approved jsonb; prepared jsonb;
begin
  select a.* into intent from public.ai_integration_action_intents a
    where a.id=private.ai_integration_domain_intent_id() and a.user_id=(select auth.uid())
      and a.operation='reverse_finance_movement' and a.status='claimed' and a.guarded_write_at is not null;
  if not found then raise insufficient_privilege using message='Approved finance reversal required'; end if;
  approved:=intent.payload->'request';
  prepared:=intent.payload->'preview'->'snapshot';
  return public.record_ai_finance_movement_reversal(
    intent.studio_id,intent.id,(approved->>'movementId')::uuid,(prepared->>'canonicalDate')::date,
    approved->>'reason',prepared);
end;
$$;
revoke all on function public.record_mcp_finance_reversal() from public,anon,authenticated,service_role;
grant execute on function public.record_mcp_finance_reversal() to authenticated;

insert into private.ai_integration_read_endpoints(path,required_scope,admin_only)
values('/rpc/get_finance_mcp_reversal_preview','studioflow:finance:write',true);
insert into private.ai_integration_domain_tools(operation,required_scope,admin_only,mutation_endpoint)
values('reverse_finance_movement','studioflow:finance:write',true,'POST /rpc/record_mcp_finance_reversal');
notify pgrst,'reload schema';
