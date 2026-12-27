-- Phase 3.1: music catalogue (artists, albums, songs, genres, moods).
--
-- Media never lives in these rows: songs and albums store *object paths*
-- inside Supabase Storage buckets (see 20261218000200_media_storage.sql).
--
-- Visibility: a song is public when status = 'published' and published_at
-- has passed (so a future published_at schedules a release). Drafts and
-- archived songs are visible to admins only.
--
-- Writes: admins only (JWT app_metadata.role = 'admin', which only the
-- service role can set), or server code using the secret key, which
-- bypasses RLS. Nobody else can insert, update or delete.

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

create type public.release_status as enum ('draft', 'published', 'archived');
create type public.album_kind as enum ('album', 'ep', 'single', 'compilation', 'live');
create type public.artist_role as enum ('featured', 'remixer', 'producer', 'composer');

-- True for a signed-in user whose app_metadata marks them as an admin.
-- app_metadata is writable only with the service role, so users can't grant it to themselves.
create or replace function public.is_admin()
returns boolean
language sql
stable
security invoker
set search_path = ''
as $$
  select coalesce((auth.jwt() -> 'app_metadata' ->> 'role') = 'admin', false);
$$;

create or replace function public.touch_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- Publishing stamps published_at if the editor didn't schedule one.
create or replace function public.stamp_published_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.status = 'published' and new.published_at is null then
    new.published_at := now();
  end if;
  return new;
end;
$$;

-- Lowercase, hyphenated URL slug.
create domain public.slug as text
  check (value ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$' and char_length(value) <= 120);

-- An object path inside a bucket: no leading slash, no "..", no URL.
create domain public.storage_path as text
  check (value ~ '^[A-Za-z0-9][A-Za-z0-9._/-]*$' and value !~ '\.\.' and char_length(value) <= 512);

-- ---------------------------------------------------------------------------
-- Artists
-- ---------------------------------------------------------------------------

create table public.artists (
  id uuid primary key default gen_random_uuid(),
  slug public.slug not null unique,
  name text not null check (char_length(name) between 1 and 200),
  bio text check (char_length(bio) <= 5000),
  image_path public.storage_path, -- object in the "artwork" bucket
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Albums (also EPs, singles, compilations, live records)
-- ---------------------------------------------------------------------------

create table public.albums (
  id uuid primary key default gen_random_uuid(),
  slug public.slug not null unique,
  title text not null check (char_length(title) between 1 and 300),
  artist_id uuid not null references public.artists (id) on delete restrict,
  kind public.album_kind not null default 'album',
  release_date date,
  label text check (char_length(label) <= 200),
  description text check (char_length(description) <= 5000),
  artwork_path public.storage_path, -- object in the "artwork" bucket
  artwork_width integer check (artwork_width > 0),
  artwork_height integer check (artwork_height > 0),
  status public.release_status not null default 'draft',
  published_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index albums_artist_id_idx on public.albums (artist_id);

-- ---------------------------------------------------------------------------
-- Genres and moods (curated vocabularies)
-- ---------------------------------------------------------------------------

create table public.genres (
  id smallint generated always as identity primary key,
  slug public.slug not null unique,
  name text not null unique check (char_length(name) between 1 and 60)
);

create table public.moods (
  id smallint generated always as identity primary key,
  slug public.slug not null unique,
  name text not null unique check (char_length(name) between 1 and 60)
);

-- ---------------------------------------------------------------------------
-- Songs
-- ---------------------------------------------------------------------------

create table public.songs (
  id uuid primary key default gen_random_uuid(),
  slug public.slug not null unique,
  title text not null check (char_length(title) between 1 and 300),
  artist_id uuid not null references public.artists (id) on delete restrict,
  album_id uuid references public.albums (id) on delete set null,
  track_number smallint check (track_number > 0),
  disc_number smallint not null default 1 check (disc_number > 0),
  duration_ms integer check (duration_ms > 0),
  release_date date,
  isrc text check (isrc ~ '^[A-Z]{2}[A-Z0-9]{3}[0-9]{7}$'),
  explicit boolean not null default false,
  bpm numeric(5, 1) check (bpm > 0 and bpm < 400),
  musical_key text check (char_length(musical_key) <= 12),
  description text check (char_length(description) <= 5000),
  lyrics text check (char_length(lyrics) <= 20000),

  -- Artwork: object in the public "artwork" bucket (falls back to the album's).
  artwork_path public.storage_path,
  artwork_width integer check (artwork_width > 0),
  artwork_height integer check (artwork_height > 0),

  -- Audio: object in the private "audio" bucket. Only the reference and facts
  -- about the file are stored here; the file itself stays in Storage.
  audio_path public.storage_path unique,
  audio_mime_type text check (audio_mime_type in (
    'audio/mpeg', 'audio/mp4', 'audio/aac', 'audio/ogg', 'audio/webm', 'audio/flac', 'audio/wav'
  )),
  audio_size_bytes bigint check (audio_size_bytes > 0),
  audio_bitrate_kbps integer check (audio_bitrate_kbps > 0),

  status public.release_status not null default 'draft',
  published_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  -- A published song must be playable.
  constraint songs_published_needs_audio check (
    status <> 'published' or (audio_path is not null and audio_mime_type is not null)
  ),
  -- Enforced only when the song has an album and a track number (NULLs never collide).
  constraint songs_track_unique unique (album_id, disc_number, track_number)
);

create index songs_artist_id_idx on public.songs (artist_id);
create index songs_album_id_idx on public.songs (album_id);
-- The public listing: published songs, newest first.
create index songs_public_idx on public.songs (published_at desc) where status = 'published';

-- Additional credited artists (the primary artist is songs.artist_id).
create table public.song_artists (
  song_id uuid not null references public.songs (id) on delete cascade,
  artist_id uuid not null references public.artists (id) on delete cascade,
  role public.artist_role not null default 'featured',
  position smallint not null default 0,
  primary key (song_id, artist_id, role)
);

create table public.song_genres (
  song_id uuid not null references public.songs (id) on delete cascade,
  genre_id smallint not null references public.genres (id) on delete cascade,
  primary key (song_id, genre_id)
);

create table public.song_moods (
  song_id uuid not null references public.songs (id) on delete cascade,
  mood_id smallint not null references public.moods (id) on delete cascade,
  primary key (song_id, mood_id)
);

create index song_artists_artist_id_idx on public.song_artists (artist_id);
create index song_genres_genre_id_idx on public.song_genres (genre_id);
create index song_moods_mood_id_idx on public.song_moods (mood_id);

-- ---------------------------------------------------------------------------
-- Triggers
-- ---------------------------------------------------------------------------

create trigger artists_touch before update on public.artists
  for each row execute function public.touch_updated_at();
create trigger albums_touch before update on public.albums
  for each row execute function public.touch_updated_at();
create trigger songs_touch before update on public.songs
  for each row execute function public.touch_updated_at();

create trigger albums_stamp_published before insert or update of status on public.albums
  for each row execute function public.stamp_published_at();
create trigger songs_stamp_published before insert or update of status on public.songs
  for each row execute function public.stamp_published_at();

-- ---------------------------------------------------------------------------
-- Visibility helpers (used by RLS here and by the storage policies)
-- ---------------------------------------------------------------------------

create or replace function public.song_is_public(s public.songs)
returns boolean
language sql
stable
set search_path = ''
as $$
  select s.status = 'published' and s.published_at <= now();
$$;

create or replace function public.album_is_public(a public.albums)
returns boolean
language sql
stable
set search_path = ''
as $$
  select a.status = 'published' and a.published_at <= now();
$$;

-- ---------------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------------

alter table public.artists enable row level security;
alter table public.albums enable row level security;
alter table public.genres enable row level security;
alter table public.moods enable row level security;
alter table public.songs enable row level security;
alter table public.song_artists enable row level security;
alter table public.song_genres enable row level security;
alter table public.song_moods enable row level security;

-- Reads: everyone sees published catalogue data; admins see everything.
create policy "artists are public" on public.artists
  for select to anon, authenticated using (true);
create policy "genres are public" on public.genres
  for select to anon, authenticated using (true);
create policy "moods are public" on public.moods
  for select to anon, authenticated using (true);

create policy "published albums are public" on public.albums
  for select to anon, authenticated
  using (public.album_is_public(albums) or (select public.is_admin()));

create policy "published songs are public" on public.songs
  for select to anon, authenticated
  using (public.song_is_public(songs) or (select public.is_admin()));

create policy "credits of visible songs" on public.song_artists
  for select to anon, authenticated
  using (exists (select 1 from public.songs s where s.id = song_id));
create policy "genres of visible songs" on public.song_genres
  for select to anon, authenticated
  using (exists (select 1 from public.songs s where s.id = song_id));
create policy "moods of visible songs" on public.song_moods
  for select to anon, authenticated
  using (exists (select 1 from public.songs s where s.id = song_id));

-- Writes: admins only.
create policy "admins write artists" on public.artists
  for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
create policy "admins write albums" on public.albums
  for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
create policy "admins write genres" on public.genres
  for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
create policy "admins write moods" on public.moods
  for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
create policy "admins write songs" on public.songs
  for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
create policy "admins write song credits" on public.song_artists
  for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
create policy "admins write song genres" on public.song_genres
  for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
create policy "admins write song moods" on public.song_moods
  for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));

-- Table privileges: RLS filters rows, grants decide which operations exist at all.
revoke all on public.artists, public.albums, public.genres, public.moods,
  public.songs, public.song_artists, public.song_genres, public.song_moods from anon, authenticated;
grant select on public.artists, public.albums, public.genres, public.moods,
  public.songs, public.song_artists, public.song_genres, public.song_moods to anon, authenticated;
grant insert, update, delete on public.artists, public.albums, public.genres, public.moods,
  public.songs, public.song_artists, public.song_genres, public.song_moods to authenticated;
