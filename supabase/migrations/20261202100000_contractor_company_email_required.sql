create function private.enforce_contractor_company_email()
returns trigger language plpgsql set search_path = ''
as $$
begin
  if cardinality(new.emails) = 0 and tg_op = 'INSERT' then
    raise exception 'contractor_company_email_required' using errcode = '23514';
  end if;
  if tg_op = 'UPDATE' and cardinality(old.emails) > 0 and cardinality(new.emails) = 0 then
    raise exception 'contractor_company_email_required' using errcode = '23514';
  end if;
  return new;
end;
$$;
revoke all on function private.enforce_contractor_company_email() from public, anon, authenticated;

create trigger enforce_contractor_company_email
before insert or update of emails on public.contractors
for each row execute function private.enforce_contractor_company_email();

notify pgrst, 'reload schema';
