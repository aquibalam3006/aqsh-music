-- Phase 4.2: listener profile, music preferences and library.
--
-- Everything here belongs to one account and is private to it: Row Level
-- Security limits every row to its owner (auth.uid()), and deleting the
-- account (auth.users) removes all of it through the foreign keys.
--
--   profiles            + username, profile picture, two playback preferences
--   favourite_artists   artists the listener likes
--   favourite_genres    genres the listener likes
--   favourite_moods     moods the listener likes
--   saved_songs         the listener's saved ("liked") songs
--   playlists           the listener's playlists
--   playlist_songs      songs in a playlist, in order
--   storage: avatars    profile pictures, one folder per account
--
-- Songs can only be saved or added to a playlist while they are visible to
-- the listener (published). If a song is later unpublished, the saved row
-- stays (and reappears if the song is republished) but the song's details
-- are hidden by the songs table's own policy; deleting a song removes it.

-- ---------------------------------------------------------------------------
-- Profile: username, picture, preferences
-- ---------------------------------------------------------------------------

alter table public.profiles
  add column username text
    check (username ~ '^[a-z0-9_]{3,30}$'),
  add column avatar_path text,
  -- Play explicit songs. Off: they are left out of what the player queues.
  add column pref_explicit boolean not null default true,
  -- Go on to the next song when one ends. Off: the player stops after each song.
  add column pref_autoplay boolean not null default true;

-- Usernames are unique (stored lowercase, so the comparison is case-insensitive).
create unique index profiles_username_key on public.profiles (username);

-- A profile picture must be a file in the account's own folder of the avatars
-- bucket, so a profile can't point at somebody else's picture.
alter table public.profiles
  add constraint profiles_avatar_path_own check (
    avatar_path is null or avatar_path ~ ('^' || id::text || '/avatar-[0-9a-z]{8,40}\.(jpg|png|webp)$')
  );

grant update (display_name, username, avatar_path, pref_explicit, pref_autoplay) on public.profiles to authenticated;

-- ---------------------------------------------------------------------------
-- Favourites
-- ---------------------------------------------------------------------------

create table public.favourite_artists (
  user_id uuid not null references auth.users (id) on delete cascade,
  artist_id uuid not null references public.artists (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, artist_id)
);

create table public.favourite_genres (
  user_id uuid not null references auth.users (id) on delete cascade,
  genre_id smallint not null references public.genres (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, genre_id)
);

create table public.favourite_moods (
  user_id uuid not null references auth.users (id) on delete cascade,
  mood_id smallint not null references public.moods (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, mood_id)
);

create index favourite_artists_artist_idx on public.favourite_artists (artist_id);
create index favourite_genres_genre_idx on public.favourite_genres (genre_id);
create index favourite_moods_mood_idx on public.favourite_moods (mood_id);

-- ---------------------------------------------------------------------------
-- Saved songs
-- ---------------------------------------------------------------------------

create table public.saved_songs (
  user_id uuid not null references auth.users (id) on delete cascade,
  song_id uuid not null references public.songs (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, song_id)
);

create index saved_songs_recent_idx on public.saved_songs (user_id, created_at desc);
create index saved_songs_song_idx on public.saved_songs (song_id);

-- ---------------------------------------------------------------------------
-- Playlists
-- ---------------------------------------------------------------------------

create table public.playlists (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 80 and name = btrim(name)),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index playlists_user_idx on public.playlists (user_id, created_at);

create trigger playlists_touch before update on public.playlists
  for each row execute function public.touch_updated_at();

create table public.playlist_songs (
  playlist_id uuid not null references public.playlists (id) on delete cascade,
  song_id uuid not null references public.songs (id) on delete cascade,
  position integer not null check (position >= 0),
  added_at timestamptz not null default now(),
  primary key (playlist_id, song_id)
);

create index playlist_songs_order_idx on public.playlist_songs (playlist_id, position);
create index playlist_songs_song_idx on public.playlist_songs (song_id);

-- Size limits, enforced here because clients can reach these tables directly.
create or replace function public.limit_library_rows()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_table_name = 'playlists' then
    if (select count(*) from public.playlists where user_id = new.user_id) >= 200 then
      raise exception 'playlist limit reached' using errcode = 'P0001', hint = 'limit:playlists';
    end if;
  elsif tg_table_name = 'playlist_songs' then
    if (select count(*) from public.playlist_songs where playlist_id = new.playlist_id) >= 1000 then
      raise exception 'playlist is full' using errcode = 'P0001', hint = 'limit:playlist_songs';
    end if;
  elsif tg_table_name = 'saved_songs' then
    if (select count(*) from public.saved_songs where user_id = new.user_id) >= 5000 then
      raise exception 'saved songs limit reached' using errcode = 'P0001', hint = 'limit:saved_songs';
    end if;
  end if;
  return new;
end;
$$;

create trigger playlists_limit before insert on public.playlists
  for each row execute function public.limit_library_rows();
create trigger playlist_songs_limit before insert on public.playlist_songs
  for each row execute function public.limit_library_rows();
create trigger saved_songs_limit before insert on public.saved_songs
  for each row execute function public.limit_library_rows();

-- Changing a playlist's songs counts as changing the playlist. Security definer:
-- listeners may only change a playlist's name themselves, not its timestamps.
create or replace function public.touch_playlist()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.playlists set updated_at = now()
  where id = coalesce(new.playlist_id, old.playlist_id);
  return null;
end;
$$;

create trigger playlist_songs_touch after insert or update or delete on public.playlist_songs
  for each row execute function public.touch_playlist();

-- ---------------------------------------------------------------------------
-- Row Level Security: owners only
-- ---------------------------------------------------------------------------

alter table public.favourite_artists enable row level security;
alter table public.favourite_genres enable row level security;
alter table public.favourite_moods enable row level security;
alter table public.saved_songs enable row level security;
alter table public.playlists enable row level security;
alter table public.playlist_songs enable row level security;

create policy "own favourite artists" on public.favourite_artists
  for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy "own favourite genres" on public.favourite_genres
  for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy "own favourite moods" on public.favourite_moods
  for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

-- Saving needs the song to be visible (songs' own policy runs inside the subquery).
create policy "own saved songs" on public.saved_songs
  for select to authenticated
  using ((select auth.uid()) = user_id);
create policy "save visible songs" on public.saved_songs
  for insert to authenticated
  with check ((select auth.uid()) = user_id and exists (select 1 from public.songs s where s.id = song_id));
create policy "unsave own songs" on public.saved_songs
  for delete to authenticated
  using ((select auth.uid()) = user_id);

create policy "own playlists" on public.playlists
  for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

-- Playlist songs follow their playlist's owner (playlists' own policy runs inside the subquery).
create policy "songs of own playlists" on public.playlist_songs
  for select to authenticated
  using (exists (select 1 from public.playlists p where p.id = playlist_id));
create policy "add visible songs to own playlists" on public.playlist_songs
  for insert to authenticated
  with check (
    exists (select 1 from public.playlists p where p.id = playlist_id)
    and exists (select 1 from public.songs s where s.id = song_id)
  );
create policy "reorder own playlists" on public.playlist_songs
  for update to authenticated
  using (exists (select 1 from public.playlists p where p.id = playlist_id))
  with check (exists (select 1 from public.playlists p where p.id = playlist_id));
create policy "remove from own playlists" on public.playlist_songs
  for delete to authenticated
  using (exists (select 1 from public.playlists p where p.id = playlist_id));

-- Grants: RLS filters rows, grants decide which operations and columns exist at all.
revoke all on public.favourite_artists, public.favourite_genres, public.favourite_moods,
  public.saved_songs, public.playlists, public.playlist_songs from anon, authenticated;

grant select, delete on public.favourite_artists, public.favourite_genres, public.favourite_moods,
  public.saved_songs, public.playlists, public.playlist_songs to authenticated;
grant insert (user_id, artist_id) on public.favourite_artists to authenticated;
grant insert (user_id, genre_id) on public.favourite_genres to authenticated;
grant insert (user_id, mood_id) on public.favourite_moods to authenticated;
grant insert (user_id, song_id) on public.saved_songs to authenticated;
grant insert (name) on public.playlists to authenticated;
grant update (name) on public.playlists to authenticated;
grant insert (playlist_id, song_id, position) on public.playlist_songs to authenticated;
grant update (position) on public.playlist_songs to authenticated;

revoke execute on function public.limit_library_rows() from public, anon, authenticated;
revoke execute on function public.touch_playlist() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Storage: profile pictures
-- ---------------------------------------------------------------------------
-- Public bucket: pictures are shown by URL (file names are random, so they
-- can't be listed or guessed). Each account writes only inside its own
-- folder, "<user id>/avatar-<random>.<ext>".

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('avatars', 'avatars', true, 1024 * 1024, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

create policy "users read their own avatar files" on storage.objects
  for select to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);

create policy "users upload their own avatar" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);

create policy "users delete their own avatar files" on storage.objects
  for delete to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);
