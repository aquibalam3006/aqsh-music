-- Phase 4.1: user accounts.
--
-- Supabase Auth owns identities (auth.users: email, password hash, sessions).
-- public.profiles holds what the site shows about a listener, one row per user,
-- created by a trigger when the account is created and removed with it.
--
-- Access: a signed-in user can read their own profile and change only their
-- display name. Nobody else can read it (no public profiles yet). Rows are
-- never inserted or deleted by clients: the trigger and the foreign key do it.

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text check (display_name is null or char_length(display_name) between 1 and 60),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.profiles is 'One row per account (auth.users). Readable and editable (display_name only) by its owner.';

create trigger profiles_touch before update on public.profiles
  for each row execute function public.touch_updated_at();

-- New account → profile. The display name comes from the signup form
-- (user metadata), trimmed, collapsed and cut to the column's limit; blank → null.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  name text := nullif(left(regexp_replace(trim(coalesce(new.raw_user_meta_data ->> 'display_name', '')), '\s+', ' ', 'g'), 60), '');
begin
  insert into public.profiles (id, display_name) values (new.id, name)
  on conflict (id) do nothing;
  return new;
end;
$$;

create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- Accounts that existed before this migration (admins) get a profile too.
insert into public.profiles (id)
select id from auth.users
on conflict (id) do nothing;

alter table public.profiles enable row level security;

create policy "users read their own profile" on public.profiles
  for select to authenticated
  using ((select auth.uid()) = id);

create policy "users update their own profile" on public.profiles
  for update to authenticated
  using ((select auth.uid()) = id)
  with check ((select auth.uid()) = id);

-- Column-level: the only thing a user may change is the display name.
revoke all on public.profiles from anon, authenticated;
grant select on public.profiles to authenticated;
grant update (display_name) on public.profiles to authenticated;

revoke execute on function public.handle_new_user() from public, anon, authenticated;
