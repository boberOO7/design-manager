create function public.save_crm_lead_proposal_approved(
  p_lead_id uuid,
  p_source jsonb,
  p_snapshot jsonb,
  p_pdf text
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  action_id uuid := private.ai_integration_domain_intent_id();
  intent public.ai_integration_action_intents;
  lead public.crm_leads;
  request jsonb;
  approved_source jsonb;
begin
  if action_id is null or (select auth.uid()) is null then
    raise insufficient_privilege using message = 'A confirmed StudioFlow proposal action is required';
  end if;

  select * into intent
  from public.ai_integration_action_intents action
  where action.id = action_id
    and action.user_id = (select auth.uid())
    and action.operation = 'create_lead_proposal'
    and action.status = 'claimed'
    and action.guarded_write_at is not null
    and action.expires_at > clock_timestamp()
    and action.decided_at > clock_timestamp() - interval '90 seconds'
  for update;
  if not found then
    raise insufficient_privilege using message = 'The approved StudioFlow proposal action is unavailable';
  end if;

  request := intent.payload->'request';
  approved_source := intent.payload#>'{preview,snapshot,source}';
  if intent.payload->>'kind' is distinct from 'domain'
    or intent.payload->>'operation' is distinct from 'create_lead_proposal'
    or request->>'leadId' is distinct from p_lead_id::text
    or approved_source is null
    or p_source is distinct from approved_source
    or p_source->>'leadId' is distinct from p_lead_id::text
    or p_source->'commercialTerms' is distinct from request->'terms'
    or p_snapshot->>'leadId' is distinct from p_lead_id::text
    or p_snapshot->'commercialTerms' is distinct from request->'terms'
    or p_snapshot->>'projectTitle' is distinct from request#>>'{presentation,projectTitle}'
    or p_snapshot->>'clientName' is distinct from request#>>'{presentation,clientName}'
    or p_snapshot->>'contact' is distinct from request#>>'{presentation,contact}'
    or p_snapshot->>'address' is distinct from request#>>'{presentation,address}'
    or p_snapshot->>'intro' is distinct from request#>>'{presentation,intro}'
    or p_snapshot->'studioContacts' is distinct from request#>'{presentation,studioContacts}'
    or p_snapshot->'designVariant' is distinct from request#>'{presentation,designVariant}'
    or p_snapshot->'showPercentages' is distinct from request#>'{presentation,showPercentages}'
    or (p_snapshot - array['projectTitle','clientName','contact','address','intro','studioContacts','designVariant','showPercentages'])
      is distinct from (p_source - array['projectTitle','clientName','contact','address','intro','studioContacts','designVariant','showPercentages']) then
    raise exception 'finance_input_invalid';
  end if;

  select * into lead from public.crm_leads row
  where row.id = p_lead_id and row.studio_id = intent.studio_id;
  if not found or not private.is_active_crm_admin(intent.studio_id)
    or not private.is_finance_admin(intent.studio_id)
    or (select count(*) from public.studio_members member where member.user_id = (select auth.uid()) and member.is_active) <> 1
    or not exists (
      select 1 from public.ai_integration_settings settings
      where settings.studio_id = intent.studio_id and settings.enabled and settings.write_enabled
    )
    or not exists (
      select 1 from public.ai_integration_grants grant_row
      where grant_row.id = intent.grant_id and grant_row.user_id = intent.user_id
        and grant_row.studio_id = intent.studio_id and grant_row.revoked_at is null
        and grant_row.expires_at > clock_timestamp()
        and grant_row.scopes @> array['studioflow:read','studioflow:write','studioflow:crm']::text[]
    ) then
    raise insufficient_privilege using message = 'CRM or proposal access is no longer authorized';
  end if;

  return public.save_crm_lead_proposal(
    intent.studio_id, p_lead_id, intent.id, p_source, p_snapshot, p_pdf, (select auth.uid())
  );
end;
$$;

revoke all on function public.save_crm_lead_proposal_approved(uuid,jsonb,jsonb,text) from public, anon, service_role;
grant execute on function public.save_crm_lead_proposal_approved(uuid,jsonb,jsonb,text) to authenticated;

create function private.ai_integration_guard_crm_lead_write()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  action_id uuid := private.ai_integration_domain_intent_id();
  intent public.ai_integration_action_intents;
  request jsonb;
  snapshot jsonb;
  approved_record jsonb;
begin
  if action_id is null then return new; end if;
  select * into intent from public.ai_integration_action_intents action
  where action.id = action_id and action.user_id = (select auth.uid()) for share;
  if not found or not private.ai_integration_lock_write_context(intent.grant_id,intent.user_id,intent.studio_id,intent.operation)
    or not private.is_active_crm_admin(intent.studio_id) then
    raise insufficient_privilege using message = 'CRM access is no longer authorized';
  end if;
  request := intent.payload->'request';
  snapshot := intent.payload#>'{preview,snapshot}';

  if tg_op = 'INSERT' and intent.operation = 'create_crm_lead' then
    approved_record := snapshot->'record';
    if approved_record is null or new.studio_id is distinct from intent.studio_id or new.internal_notes is not null
      or new.invalid_reason is not null or new.project_id is not null or new.last_contacted_at is not null
      or (to_jsonb(new) - array['id','created_at','updated_at','invalid_reason','last_contacted_at','project_id','internal_notes'])
        is distinct from approved_record then
      raise exception 'CRM lead differs from the approved action';
    end if;
    return new;
  end if;

  if tg_op = 'UPDATE' and intent.operation = 'update_crm_lead' then
    approved_record := snapshot->'record';
    if old.id is distinct from (request->>'leadId')::uuid or old.studio_id is distinct from intent.studio_id
      or old.updated_at is distinct from (snapshot->>'updatedAt')::timestamptz
      or approved_record is null or new.internal_notes is distinct from old.internal_notes
      or new.status is distinct from old.status or new.invalid_reason is distinct from old.invalid_reason
      or new.project_id is distinct from old.project_id or new.last_contacted_at is distinct from old.last_contacted_at
      or (to_jsonb(new) - array['id','studio_id','created_at','updated_at','invalid_reason','last_contacted_at','project_id','internal_notes','status'])
        is distinct from approved_record then
      raise exception 'CRM lead differs from the approved action';
    end if;
    return new;
  end if;

  if tg_op = 'UPDATE' and intent.operation = 'update_crm_lead_status' then
    if old.id is distinct from (request->>'leadId')::uuid or old.studio_id is distinct from intent.studio_id
      or old.updated_at is distinct from (snapshot->>'updatedAt')::timestamptz
      or old.status is distinct from snapshot->>'status'
      or old.invalid_reason::text is distinct from snapshot->>'invalidReason'
      or old.next_contact_at is distinct from nullif(snapshot->>'nextContactAt','')::timestamptz
      or new.status::text is distinct from request->>'status'
      or new.invalid_reason::text is distinct from (case when request->>'status' = 'invalid' then request->>'invalidReason' else null end)
      or new.next_contact_at is distinct from (case when request->>'status' = 'invalid' then null else old.next_contact_at end)
      or (to_jsonb(new) - array['status','invalid_reason','next_contact_at','updated_at'])
        is distinct from (to_jsonb(old) - array['status','invalid_reason','next_contact_at','updated_at']) then
      raise exception 'CRM lead status differs from the approved action';
    end if;
    return new;
  end if;

  if tg_op = 'UPDATE' and intent.operation = 'update_crm_lead_follow_up' then
    if old.id is distinct from (request->>'leadId')::uuid or old.studio_id is distinct from intent.studio_id
      or old.updated_at is distinct from (snapshot->>'updatedAt')::timestamptz
      or old.status is distinct from snapshot->>'status'
      or old.next_contact_at is distinct from nullif(snapshot->>'currentNextContactAt','')::timestamptz
      or old.last_contacted_at is distinct from nullif(snapshot->>'currentLastContactedAt','')::timestamptz
      or (request->>'action' = 'schedule' and (old.status = 'invalid'
        or new.next_contact_at is distinct from (snapshot->>'nextContactAt')::timestamptz))
      or (request->>'action' <> 'schedule' and new.next_contact_at is not null)
      or new.last_contacted_at is distinct from old.last_contacted_at
      or (to_jsonb(new) - array['next_contact_at','last_contacted_at','updated_at'])
        is distinct from (to_jsonb(old) - array['next_contact_at','last_contacted_at','updated_at']) then
      raise exception 'CRM lead follow-up differs from the approved action';
    end if;
    if request->>'action' = 'complete' then
      new.last_contacted_at := intent.decided_at;
    end if;
    return new;
  end if;

  raise exception 'AI approval does not authorize this CRM lead mutation';
end;
$$;
revoke all on function private.ai_integration_guard_crm_lead_write() from public,anon,authenticated,service_role;
create trigger ai_integration_guard_crm_lead_write
before insert or update on public.crm_leads
for each row execute function private.ai_integration_guard_crm_lead_write();
