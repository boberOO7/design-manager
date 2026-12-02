create function private.valid_contractor_email(value text)
returns boolean language sql immutable set search_path = ''
as $$
  select char_length(value) <= 200
    and value ~ '^[A-Za-z0-9_+''.-]+@[A-Za-z0-9][A-Za-z0-9.-]*\.[A-Za-z]{2,}$'
    and value !~ '^\.|\.\.|\.@|@[^@]*\.-'
$$;

create function private.valid_contractor_phone(value text)
returns boolean language sql immutable set search_path = ''
as $$
  select char_length(btrim(value)) <= 32
    and btrim(value) ~ '^(\+|00)?[0-9().[:space:]-]+$'
    and case when left(compact, 1) = '+' then compact ~ '^\+[1-9][0-9]{6,14}$'
      else compact ~ '^[0-9]{7,15}$' end
  from (select regexp_replace(regexp_replace(btrim(value), '[().[:space:]-]', '', 'g'), '^00', '+') as compact) as phone
$$;

create function private.enforce_contractor_contact_channels()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if tg_op = 'INSERT' or new.phone is distinct from old.phone then
    if new.phone is not null and not private.valid_contractor_phone(new.phone) then
      raise exception 'contractor_phone_invalid' using errcode = '23514';
    end if;
  end if;
  if exists (select 1 from unnest(new.emails) as address(value)
    where private.valid_contractor_email(value) is distinct from true) then
    raise exception 'contractor_email_invalid' using errcode = '23514';
  end if;
  if jsonb_typeof(new.contacts) = 'array' and exists (
    select 1 from jsonb_array_elements(new.contacts) as contact(item)
    where (coalesce(item->>'phone', '') <> '' and not private.valid_contractor_phone(item->>'phone'))
       or (coalesce(item->>'email', '') <> '' and not private.valid_contractor_email(item->>'email'))
  ) then
    raise exception 'contractor_contact_channel_invalid' using errcode = '23514';
  end if;
  return new;
end;
$$;
revoke all on function private.valid_contractor_email(text) from public, anon, authenticated;
revoke all on function private.valid_contractor_phone(text) from public, anon, authenticated;
revoke all on function private.enforce_contractor_contact_channels() from public, anon, authenticated;
create trigger enforce_contractor_contact_channels
before insert or update of phone, emails, contacts on public.contractors
for each row execute function private.enforce_contractor_contact_channels();
