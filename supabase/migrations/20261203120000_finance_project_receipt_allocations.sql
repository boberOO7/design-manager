-- Project-level view of received cash keeps explicit cash attribution separate
-- from settlement allocations while presenting the unallocated native balance.
create or replace view public.finance_project_receipt_balances with (security_invoker=true) as
with allocation_by_project as (
  select a.studio_id,link.project_id,a.movement_id,sum(a.payment_amount) as allocated_amount
  from public.finance_allocations a
  join public.finance_project_items link on link.studio_id=a.studio_id and link.expected_item_id=a.expected_item_id
  group by a.studio_id,link.project_id,a.movement_id
), allocation_by_movement as (
  select studio_id,movement_id,sum(payment_amount) as allocated_amount
  from public.finance_allocations group by studio_id,movement_id
), project_evidence as (
  select studio_id,project_id,movement_id from public.finance_project_payment_context
  union
  select studio_id,project_id,movement_id from allocation_by_project
  union
  select studio_id,project_id,movement_id from public.finance_project_cash_net where net_amount>0
), evidence_count as (
  select studio_id,movement_id,count(distinct project_id) as project_count
  from project_evidence group by studio_id,movement_id
), latest_cash_revision as (
  select distinct on(studio_id,movement_id) studio_id,movement_id
  from public.finance_project_cash_revisions
  order by studio_id,movement_id,revision desc
), project_amounts as (
  select e.studio_id,e.project_id,e.movement_id,
    coalesce(c.net_amount,0) as explicit_received,
    coalesce(a.allocated_amount,0) as project_allocated,
    p.net_amount,p.unapplied_amount,coalesce(m.allocated_amount,0) as all_allocated,
    (r.movement_id is not null) as explicit_attribution,
    coalesce(n.project_count,0) as project_count
  from project_evidence e
  join public.finance_payment_availability p on p.studio_id=e.studio_id and p.id=e.movement_id
  join public.finance_current_movements current on current.studio_id=p.studio_id and current.id=p.id
  left join allocation_by_project a on a.studio_id=e.studio_id and a.project_id=e.project_id and a.movement_id=e.movement_id
  left join allocation_by_movement m on m.studio_id=e.studio_id and m.movement_id=e.movement_id
  left join public.finance_project_cash_net c on c.studio_id=e.studio_id and c.project_id=e.project_id and c.movement_id=e.movement_id
  left join latest_cash_revision r on r.studio_id=e.studio_id and r.movement_id=e.movement_id
  left join evidence_count n on n.studio_id=e.studio_id and n.movement_id=e.movement_id
  where p.direction='incoming' and p.nature='operating' and p.net_amount>0 and current.kind='incoming'
    and not exists(select 1 from public.finance_allocations trip
      join public.finance_trip_balances b on b.studio_id=trip.studio_id and b.expected_item_id=trip.expected_item_id
      where trip.studio_id=p.studio_id and trip.movement_id=p.id)
)
select x.studio_id,x.project_id,x.movement_id as id,m.description,m.financial_date,e.currency,
  case when x.explicit_attribution then x.explicit_received
    when x.project_count=1 and x.all_allocated=x.project_allocated then x.net_amount
    else x.project_allocated end as received_amount,
  x.project_allocated as allocated_amount,
  case when x.explicit_attribution then greatest(0,least(x.explicit_received-x.project_allocated,x.unapplied_amount))
    when x.project_count=1 and x.all_allocated=x.project_allocated then x.unapplied_amount
    else 0 end as available_amount
from project_amounts x
join public.finance_movements m on m.studio_id=x.studio_id and m.id=x.movement_id
join public.finance_movement_entries e on e.studio_id=m.studio_id and e.movement_id=m.id and e.entry_role='primary';

revoke all on public.finance_project_receipt_balances from public,anon,authenticated,service_role;
grant select on public.finance_project_receipt_balances to authenticated;

-- Allocate cash already received without creating another movement. The
-- parent planning request lock serializes this batch with all other finance
-- writes and the child allocation requests retain the existing ledger rules.
create or replace function public.allocate_finance_project_receipts(
  p_studio_id uuid,p_request_id uuid,p_project_id uuid,p_rows jsonb
) returns uuid language plpgsql security definer set search_path='' as $$
declare
  payload jsonb:=jsonb_build_object('operation','project_receipt_allocations','project',p_project_id,'rows',p_rows);
  prior uuid;
  row_input record;
  source public.finance_payment_availability;
  receipt public.finance_project_receipt_balances;
  item public.finance_project_expected_balances;
  source_digits integer;
  item_digits integer;
  rate numeric;
  converted numeric;
  expected_cash numeric;
  child_request uuid;
  row_number integer:=0;
begin
  prior:=private.begin_finance_planning(p_studio_id,p_request_id,payload);
  if prior is not null then return prior; end if;
  if p_project_id is null or jsonb_typeof(p_rows) is distinct from 'array'
    or not exists(select 1 from public.projects where studio_id=p_studio_id and id=p_project_id)
    or not exists(select 1 from public.finance_settings where studio_id=p_studio_id and finalized_at is not null)
  then raise exception 'finance_input_invalid'; end if;
  if jsonb_array_length(p_rows)=0 then raise exception 'finance_input_invalid'; end if;

  for row_input in
    select * from jsonb_to_recordset(p_rows) as row_value(
      "movementId" uuid,"itemId" uuid,"sourceRemaining" numeric,"itemRemaining" numeric,
      "itemVersion" integer,amount numeric,"paymentAmount" numeric,fx jsonb
    )
  loop
    row_number:=row_number+1;
    select * into source from public.finance_payment_availability
      where studio_id=p_studio_id and id=row_input."movementId";
    select * into item from public.finance_project_expected_balances
      where studio_id=p_studio_id and project_id=p_project_id and id=row_input."itemId";
    select * into receipt from public.finance_project_receipt_balances
      where studio_id=p_studio_id and project_id=p_project_id and id=row_input."movementId";
    if source.id is null or source.direction<>'incoming' or source.nature<>'operating'
      or item.id is null or item.direction<>'incoming' or item.commitment='cancelled'
      or item.remaining_amount<=0 or item.remaining_amount is distinct from row_input."itemRemaining"
      or item.version is distinct from row_input."itemVersion"
      or source.unapplied_amount<=0 or receipt.id is null or receipt.available_amount<=0
      or receipt.available_amount is distinct from row_input."sourceRemaining"
      or not exists(select 1 from public.finance_categories c where c.studio_id=p_studio_id
        and c.id=item.category_id and c.nature=source.nature)
      or exists(select 1 from public.finance_allocations trip join public.finance_trip_balances b
        on b.studio_id=trip.studio_id and b.expected_item_id=trip.expected_item_id
        where trip.studio_id=p_studio_id and trip.movement_id=source.id)
    then raise exception 'finance_preview_stale'; end if;

    select minor_units into source_digits from public.finance_currencies where code=source.currency;
    select minor_units into item_digits from public.finance_currencies where code=item.currency;
    rate:=nullif(row_input.fx->>'rate','')::numeric;
    if row_input.amount is null or row_input."paymentAmount" is null
      or row_input.amount<=0 or row_input.amount>item.remaining_amount
      or row_input."paymentAmount"<=0 or row_input."paymentAmount">source.unapplied_amount
      or row_input.amount<>round(row_input.amount,item_digits)
      or row_input."paymentAmount"<>round(row_input."paymentAmount",source_digits)
      or rate is null or rate<=0 or rate>1000000000 or rate<>round(rate,10)
      or row_input.fx->>'source' is null
      or nullif(row_input.fx->>'effectiveDate','')::date is distinct from source.financial_date
    then raise exception 'finance_amount_invalid'; end if;

    if source.currency=item.currency then
      if row_input.fx->>'source' is distinct from 'identity' or rate<>1
        or row_input.amount<>row_input."paymentAmount" or row_input."paymentAmount">row_input."sourceRemaining"
      then raise exception 'finance_fx_required'; end if;
      child_request:=gen_random_uuid();
      perform public.allocate_finance_payment(p_studio_id,child_request,item.id,source.id,row_input.amount);
    else
      if row_input.fx->>'source' not in ('manual','nbu') then raise exception 'finance_fx_required'; end if;
      converted:=round(row_input."sourceRemaining"*rate,item_digits);
      -- Use only the native minor units needed. If the final native amount
      -- rounds up to the requested settlement, consume at most that amount.
      expected_cash:=least(row_input."sourceRemaining",
        ceil(row_input.amount/rate*power(10::numeric,source_digits))/power(10::numeric,source_digits));
      if row_input.amount>converted or expected_cash<>row_input."paymentAmount"
      then raise exception 'finance_amount_invalid'; end if;
      child_request:=gen_random_uuid();
      perform private.allocate_finance_payment_cross(p_studio_id,child_request,item.id,source.id,
        row_input.amount,row_input."paymentAmount",row_input.fx);
    end if;
  end loop;
  insert into public.finance_planning_requests(studio_id,request_id,payload,result_id,created_by)
    values(p_studio_id,p_request_id,payload,p_request_id,auth.uid());
  return p_request_id;
end;
$$;

revoke all on function public.allocate_finance_project_receipts(uuid,uuid,uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.allocate_finance_project_receipts(uuid,uuid,uuid,jsonb) to authenticated;

-- Retained project payments keep the original account-currency principal and
-- settlement snapshot when an expected item is cancelled and replaced.
create or replace function public.cancel_finance_project_expectation(
  p_studio_id uuid,p_request_id uuid,p_input jsonb
) returns uuid language plpgsql security definer set search_path='' as $$
declare
  payload jsonb:=jsonb_build_object('operation','project_cancellation','input',p_input);
  result uuid;
  original public.finance_expected_items;
  link public.finance_project_items;
  paid numeric;
  retained_net numeric;
  allocations jsonb;
  allocation jsonb;
  reason text:=btrim(p_input->>'reason');
  fx jsonb;
begin
  result:=private.begin_finance_planning(p_studio_id,p_request_id,payload);
  if result is not null then return result; end if;
  if reason is null or char_length(reason) not between 1 and 2000 then raise exception 'finance_project_reason_required'; end if;
  select * into original from public.finance_expected_items where studio_id=p_studio_id and id=(p_input->>'itemId')::uuid;
  select * into link from public.finance_project_items where studio_id=p_studio_id and expected_item_id=original.id;
  if nullif(p_input->>'orderId','') is not null and link.order_id is distinct from (p_input->>'orderId')::uuid then
    raise exception 'finance_project_context_locked';
  end if;
  if link.expected_item_id is null or original.commitment='cancelled' then raise exception 'finance_project_invalid'; end if;
  select coalesce(sum(amount),0),coalesce(sum(net_amount),0) into paid,retained_net
    from public.finance_allocations where studio_id=p_studio_id and expected_item_id=original.id;
  if original.version is distinct from (p_input->>'version')::integer
    or paid is distinct from (p_input->>'settledAmount')::numeric then raise exception 'finance_version_conflict'; end if;
  if paid>0 and not coalesce((p_input->>'retainSettlement')::boolean,false) then raise exception 'finance_project_retention_required'; end if;
  result:=case when paid>0 then gen_random_uuid() else original.id end;
  select coalesce(jsonb_agg(jsonb_build_object('id',a.id,'movement',a.movement_id,
      'amount',a.amount+coalesce(r.amount,0),
      'paymentAmount',a.payment_amount+coalesce(r.payment_amount,0),
      'paymentCurrency',a.payment_currency,'obligationCurrency',a.obligation_currency,
      'rate',a.settlement_rate,'source',a.settlement_source,'effectiveDate',a.settlement_effective_date::text)), '[]')
    into allocations
    from public.finance_allocations a
    left join lateral(select sum(amount) amount,sum(payment_amount) payment_amount
      from public.finance_allocations where studio_id=p_studio_id and released_allocation_id=a.id) r on true
    where a.studio_id=p_studio_id and a.expected_item_id=original.id and a.amount>0
      and a.amount+coalesce(r.amount,0)>0;
  for allocation in select value from jsonb_array_elements(allocations) loop
    perform public.release_finance_allocation(p_studio_id,gen_random_uuid(),(allocation->>'id')::uuid,reason);
  end loop;
  insert into public.finance_planning_requests values(p_studio_id,p_request_id,payload,result,auth.uid(),now());
  update public.finance_expected_items set commitment='cancelled',is_established=false,version=version+1,updated_at=now()
    where id=original.id and studio_id=p_studio_id;
  if paid>0 then
    insert into public.finance_expected_items(id,studio_id,direction,amount,currency,category_id,description,due_date,
      expected_payment_date,commitment,certainty,is_established,created_by)
      values(result,p_studio_id,original.direction,paid,original.currency,original.category_id,original.description,
        original.due_date,original.expected_payment_date,'agreed','fixed',original.is_established,auth.uid());
    update public.finance_expected_items set vat_rate=original.vat_rate,price_basis=original.price_basis,
      net_amount=retained_net,vat_amount=paid-retained_net where studio_id=p_studio_id and id=result;
    insert into public.finance_project_items(studio_id,expected_item_id,project_id,stream,terms_id,source,contractor_id,context_label,order_id)
      values(p_studio_id,result,link.project_id,link.stream,link.terms_id,'manual',link.contractor_id,link.context_label,link.order_id);
    for allocation in select value from jsonb_array_elements(allocations) loop
      if allocation->>'paymentCurrency'=allocation->>'obligationCurrency' then
        perform public.allocate_finance_payment(p_studio_id,gen_random_uuid(),result,
          (allocation->>'movement')::uuid,(allocation->>'amount')::numeric);
      else
        fx:=jsonb_build_object('rate',allocation->>'rate','source',allocation->>'source','effectiveDate',allocation->>'effectiveDate');
        perform private.allocate_finance_payment_cross(p_studio_id,gen_random_uuid(),result,
          (allocation->>'movement')::uuid,(allocation->>'amount')::numeric,
          (allocation->>'paymentAmount')::numeric,fx);
      end if;
    end loop;
  end if;
  return result;
end;
$$;
revoke all on function public.cancel_finance_project_expectation(uuid,uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.cancel_finance_project_expectation(uuid,uuid,jsonb) to authenticated;

notify pgrst,'reload schema';
