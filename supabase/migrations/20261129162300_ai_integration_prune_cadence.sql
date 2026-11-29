-- An action ingress limit of 300/minute leaves capacity to catch up after a
-- missed run. The same job also cleans short-lived OAuth bookkeeping.
select cron.schedule('studioflow-ai-prune-expired','* * * * *','select private.ai_integration_prune_expired();');

-- A digest preference may outlive its expired grant. Disable and detach it
-- before the grant FK would otherwise null out an enabled preference.
create function private.ai_integration_detach_digest_grant()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  update public.ai_integration_daily_digest_preferences
    set enabled=false,grant_id=null,updated_at=now()
    where studio_id=old.studio_id and user_id=old.user_id and grant_id=old.id;
  return old;
end;
$$;
revoke all on function private.ai_integration_detach_digest_grant() from public,anon,authenticated,service_role;
create trigger ai_integration_detach_digest_grant before delete on public.ai_integration_grants
for each row execute function private.ai_integration_detach_digest_grant();
