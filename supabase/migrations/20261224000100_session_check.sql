-- Phase 4.1: end sessions immediately.
--
-- Signing out elsewhere ("sign out on all devices", or a password change)
-- deletes those sessions in auth.sessions, but the access token a browser
-- already holds is a signed JWT that stays valid until it expires (up to an
-- hour). The site asks this function on every account and admin request, so
-- a revoked session is refused at once instead.
--
-- True when the caller's token belongs to a session that still exists and
-- hasn't passed its end time. Callable only with a user token.

create or replace function public.session_is_active()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from auth.sessions s
    where s.id = nullif(auth.jwt() ->> 'session_id', '')::uuid
      and s.user_id = auth.uid()
      and (s.not_after is null or s.not_after > now())
  );
$$;

comment on function public.session_is_active() is 'Whether the calling token''s auth session still exists (not signed out elsewhere).';

revoke execute on function public.session_is_active() from public, anon;
grant execute on function public.session_is_active() to authenticated;
