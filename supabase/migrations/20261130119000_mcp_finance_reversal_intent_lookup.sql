-- Distinguish the ledger request payload from the immutable approval payload.
create or replace function public.record_ai_finance_movement_reversal(
  p_studio_id uuid,p_request_id uuid,p_movement_id uuid,p_date date,p_reason text,p_snapshot jsonb
) returns uuid language plpgsql security definer set search_path='' as $$
declare
  setup public.finance_settings;
  intent public.ai_integration_action_intents;
  existing public.finance_movements;
  original public.finance_movements;
  current_projection jsonb;
  reversal_payload jsonb;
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
  reversal_payload:=jsonb_build_object('kind','reversal','relatedMovementId',p_movement_id,'date',p_date,'reason',reason);
  select * into existing from public.finance_movements where studio_id=p_studio_id and request_id=p_request_id;
  if found then
    if existing.request_payload is distinct from reversal_payload or existing.kind<>'reversal'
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
