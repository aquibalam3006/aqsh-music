-- Profile page: what a listener played in the last 30 days, public profiles and followers.
--
--   listens            what was played, for "top this month"; only its owner sees it; kept 30 days
--   profiles.is_public off unless the listener turns it on; needs a username
--   playlists.is_public off unless the listener turns it on, one playlist at a time
--   follows            who follows whom
--
-- The owner-only policies on profiles, playlists and playlist_songs are not loosened: other
-- policies and queries rely on them. What others may see comes only from the functions below,
-- which return the public fields and nothing else (never preferences, emails or listens).

-- ---------------------------------------------------------------------------
-- Listens
-- ---------------------------------------------------------------------------

create table public.listens (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  source text not null default 'aqsh',
  song_id uuid references public.songs (id) on delete cascade,
  external_id text,
  ext_title text check (char_length(ext_title) between 1 and 300),
  ext_artist text check (char_length(ext_artist) <= 300),
  ext_album text check (char_length(ext_album) <= 300),
  ext_artwork text check (ext_artwork ~ '^https://(i\.scdn\.co|mosaic\.scdn\.co|image-cdn-[a-z0-9-]+\.spotifycdn\.com|i\.ytimg\.com|i[0-9]\.ytimg\.com)/[^\s"''<>]{1,400}$'),
  ext_duration_ms integer check (ext_duration_ms between 0 and 86400000),
  ext_explicit boolean,
  listened_at timestamptz not null default now(),
  constraint listens_kind check (
    (source = 'aqsh' and song_id is not null and external_id is null and ext_title is null)
    or (source = 'spotify' and song_id is null and external_id ~ '^[0-9A-Za-z]{22}$')
    or (source = 'youtube' and song_id is null and external_id ~ '^[0-9A-Za-z_-]{11}$')
  )
);
create index listens_user_idx on public.listens (user_id, listened_at desc);
create index listens_age_idx on public.listens (listened_at);
create index listens_song_idx on public.listens (song_id);

-- Every new listen clears everyone's expired ones, and one account keeps at most 5,000.
create or replace function public.tidy_listens()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.listens where listened_at < now() - interval '30 days';
  if (select count(*) from public.listens where user_id = new.user_id) >= 5000 then
    delete from public.listens where id = (select id from public.listens where user_id = new.user_id order by listened_at limit 1);
  end if;
  -- The same song again within 10 seconds is a duplicate request, not a listen.
  if exists (
    select 1 from public.listens l
    where l.user_id = new.user_id and l.listened_at > now() - interval '10 seconds'
      and l.source = new.source and l.song_id is not distinct from new.song_id and l.external_id is not distinct from new.external_id
  ) then
    return null;
  end if;
  return new;
end;
$$;
revoke execute on function public.tidy_listens() from public, anon, authenticated;
create trigger listens_tidy before insert on public.listens
  for each row execute function public.tidy_listens();

alter table public.listens enable row level security;
create policy "own listens" on public.listens
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "record own listens" on public.listens
  for insert to authenticated
  with check ((select auth.uid()) = user_id and (song_id is null or exists (select 1 from public.songs s where s.id = song_id)));
create policy "clear own listens" on public.listens
  for delete to authenticated using ((select auth.uid()) = user_id);
revoke all on public.listens from anon, authenticated;
grant select, delete on public.listens to authenticated;
grant insert (source, song_id, external_id, ext_title, ext_artist, ext_album, ext_artwork, ext_duration_ms, ext_explicit) on public.listens to authenticated;

-- ---------------------------------------------------------------------------
-- Public profiles and playlists (both off by default)
-- ---------------------------------------------------------------------------

alter table public.profiles
  add column is_public boolean not null default false,
  add constraint profiles_public_username check (not is_public or username is not null);
alter table public.playlists
  add column is_public boolean not null default false;
grant update (is_public) on public.profiles, public.playlists to authenticated;

create or replace function public.is_public_profile(p_user uuid)
returns boolean
language sql stable security definer
set search_path = ''
as $$ select coalesce((select is_public from public.profiles where id = p_user), false) $$;

-- ---------------------------------------------------------------------------
-- Follows
-- ---------------------------------------------------------------------------

create table public.follows (
  follower_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  followed_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (follower_id, followed_id),
  check (follower_id <> followed_id)
);
create index follows_followed_idx on public.follows (followed_id, created_at desc);

create or replace function public.limit_follows()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  if (select count(*) from public.follows where follower_id = new.follower_id) >= 2000 then
    raise exception 'follow limit reached' using errcode = 'P0001', hint = 'limit:follows';
  end if;
  return new;
end;
$$;
revoke execute on function public.limit_follows() from public, anon, authenticated;
create trigger follows_limit before insert on public.follows
  for each row execute function public.limit_follows();

alter table public.follows enable row level security;
create policy "own follows" on public.follows
  for select to authenticated using ((select auth.uid()) = follower_id);
create policy "follow public profiles" on public.follows
  for insert to authenticated
  with check ((select auth.uid()) = follower_id and public.is_public_profile(followed_id));
create policy "unfollow" on public.follows
  for delete to authenticated using ((select auth.uid()) = follower_id);
revoke all on public.follows from anon, authenticated;
grant select, delete on public.follows to authenticated;
grant insert (followed_id) on public.follows to authenticated;

-- ---------------------------------------------------------------------------
-- What signed-in listeners may see of each other
-- ---------------------------------------------------------------------------

-- One public profile (or the caller's own), with its counts.
create or replace function public.public_profile(p_username text)
returns table (id uuid, username text, display_name text, avatar_path text, followers bigint, following bigint, is_following boolean)
language sql stable security definer
set search_path = ''
as $$
  select p.id, p.username, p.display_name, p.avatar_path,
    (select count(*) from public.follows f where f.followed_id = p.id),
    (select count(*) from public.follows f where f.follower_id = p.id),
    exists (select 1 from public.follows f where f.followed_id = p.id and f.follower_id = (select auth.uid()))
  from public.profiles p
  where p.username = lower(p_username) and (p.is_public or p.id = (select auth.uid()))
$$;

-- The caller's own counts (also without a username).
create or replace function public.my_follow_counts()
returns table (followers bigint, following bigint)
language sql stable security definer
set search_path = ''
as $$
  select (select count(*) from public.follows where followed_id = (select auth.uid())),
         (select count(*) from public.follows where follower_id = (select auth.uid()))
$$;

-- Followers of, or people followed by, a public profile (or the caller). Private profiles count but aren't named.
create or replace function public.profile_people(p_user uuid, p_kind text)
returns table (username text, display_name text, avatar_path text)
language sql stable security definer
set search_path = ''
as $$
  select p.username, p.display_name, p.avatar_path
  from public.follows f
  join public.profiles p on p.id = case when p_kind = 'followers' then f.follower_id else f.followed_id end
  where p_kind in ('followers', 'following')
    and (case when p_kind = 'followers' then f.followed_id else f.follower_id end) = p_user
    and p.is_public
    and (p_user = (select auth.uid()) or public.is_public_profile(p_user))
  order by f.created_at desc
  limit 100
$$;

create or replace function public.search_people(p_query text)
returns table (username text, display_name text, avatar_path text)
language sql stable security definer
set search_path = ''
as $$
  select p.username, p.display_name, p.avatar_path
  from public.profiles p
  where p.is_public and char_length(btrim(p_query)) between 2 and 100
    and (strpos(p.username, lower(btrim(p_query))) > 0 or strpos(lower(coalesce(p.display_name, '')), lower(btrim(p_query))) > 0)
  order by p.username = lower(btrim(p_query)) desc, p.username
  limit 20
$$;

-- Public playlists of a public profile.
create or replace function public.public_playlists(p_user uuid)
returns table (id uuid, name text, songs bigint)
language sql stable security definer
set search_path = ''
as $$
  select l.id, l.name, (select count(*) from public.playlist_songs s where s.playlist_id = l.id)
  from public.playlists l
  where l.user_id = p_user and l.is_public and public.is_public_profile(p_user)
  order by l.created_at
$$;

-- The entries of one public playlist, in order.
create or replace function public.public_playlist_entries(p_playlist uuid)
returns setof public.playlist_songs
language sql stable security definer
set search_path = ''
as $$
  select s.* from public.playlist_songs s
  join public.playlists l on l.id = s.playlist_id
  where l.id = p_playlist and l.is_public and public.is_public_profile(l.user_id)
  order by s.position, s.added_at
$$;

revoke execute on function public.is_public_profile(uuid), public.public_profile(text), public.my_follow_counts(),
  public.profile_people(uuid, text), public.search_people(text), public.public_playlists(uuid),
  public.public_playlist_entries(uuid) from public, anon;
grant execute on function public.is_public_profile(uuid), public.public_profile(text), public.my_follow_counts(),
  public.profile_people(uuid, text), public.search_people(text), public.public_playlists(uuid),
  public.public_playlist_entries(uuid) to authenticated;
