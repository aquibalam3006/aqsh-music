-- Phase 4.4: personal playlists hold external music references too.
--
-- A playlist entry is now either
--   an AQSH upload      source = 'aqsh', song_id set
--   a Spotify track     source = 'spotify', external_id = the track id
--   a YouTube video     source = 'youtube', external_id = the video id
-- External entries keep a small display snapshot (title, credit, artwork,
-- duration) taken from the official API when the listener added it, so the
-- playlist can be shown without calling the API on every view. Only the
-- reference and that snapshot are stored: never audio or video.
--
-- YouTube's developer policies allow API data to be kept for at most 30 days
-- before it is refreshed or deleted; ext_meta_at records when the snapshot was
-- taken (set here, not by the client) so the app can refresh it.
--
-- Entries now have their own id (a song can't appear twice in one playlist,
-- nor can the same external track), and reorder_playlist() saves a whole new
-- order in one statement. Ownership rules are unchanged: playlists and their
-- entries are visible to, and changeable by, their owner only.

alter table public.playlist_songs drop constraint playlist_songs_pkey;
alter table public.playlist_songs add column id uuid not null default gen_random_uuid();
alter table public.playlist_songs add primary key (id);
alter table public.playlist_songs alter column song_id drop not null;

alter table public.playlist_songs
  add column source text not null default 'aqsh',
  add column external_id text,
  add column ext_title text,
  add column ext_artist text,
  add column ext_album text,
  add column ext_artwork text,
  add column ext_duration_ms integer,
  add column ext_explicit boolean,
  add column ext_unavailable boolean not null default false,
  add column ext_meta_at timestamptz;

alter table public.playlist_songs add constraint playlist_songs_kind check (
  (source = 'aqsh' and song_id is not null and external_id is null and ext_title is null
     and ext_artist is null and ext_album is null and ext_artwork is null and ext_duration_ms is null
     and ext_explicit is null and ext_meta_at is null and not ext_unavailable)
  or (source = 'spotify' and song_id is null and external_id ~ '^[0-9A-Za-z]{22}$')
  or (source = 'youtube' and song_id is null and external_id ~ '^[0-9A-Za-z_-]{11}$')
);
alter table public.playlist_songs add constraint playlist_songs_ext_fields check (
  (ext_title is null or char_length(ext_title) between 1 and 300)
  and (ext_artist is null or char_length(ext_artist) <= 300)
  and (ext_album is null or char_length(ext_album) <= 300)
  and (ext_duration_ms is null or ext_duration_ms between 0 and 86400000)
  -- Artwork only from the sources' own image servers.
  and (ext_artwork is null or ext_artwork ~ '^https://(i\.scdn\.co|mosaic\.scdn\.co|image-cdn-[a-z0-9-]+\.spotifycdn\.com|i\.ytimg\.com|i[0-9]\.ytimg\.com)/[^\s"''<>]{1,400}$')
);

create unique index playlist_songs_song_uniq on public.playlist_songs (playlist_id, song_id) where song_id is not null;
create unique index playlist_songs_ext_uniq on public.playlist_songs (playlist_id, source, external_id) where external_id is not null;

-- The snapshot's timestamp is the server's: set on insert, renewed when the snapshot changes.
create or replace function public.stamp_playlist_meta()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.source = 'aqsh' then
    new.ext_meta_at := null;
  elsif tg_op = 'INSERT' then
    new.ext_meta_at := now();
  elsif (new.ext_title, new.ext_artist, new.ext_album, new.ext_artwork, new.ext_duration_ms, new.ext_explicit, new.ext_unavailable)
        is distinct from
        (old.ext_title, old.ext_artist, old.ext_album, old.ext_artwork, old.ext_duration_ms, old.ext_explicit, old.ext_unavailable)
        or new.ext_meta_at is distinct from old.ext_meta_at then
    -- A refresh (any snapshot change, or touching ext_meta_at) stamps the server time; clients cannot backdate it.
    new.ext_meta_at := now();
  end if;
  return new;
end;
$$;
revoke execute on function public.stamp_playlist_meta() from public, anon, authenticated;

create trigger playlist_songs_stamp before insert or update on public.playlist_songs
  for each row execute function public.stamp_playlist_meta();

-- Insert: own playlist; an AQSH song must be visible (published), external entries need no song.
drop policy "add visible songs to own playlists" on public.playlist_songs;
create policy "add to own playlists" on public.playlist_songs
  for insert to authenticated
  with check (
    exists (select 1 from public.playlists p where p.id = playlist_id)
    and (song_id is null or exists (select 1 from public.songs s where s.id = song_id))
  );

grant insert (source, external_id, ext_title, ext_artist, ext_album, ext_artwork, ext_duration_ms, ext_explicit)
  on public.playlist_songs to authenticated;
grant update (ext_title, ext_artist, ext_album, ext_artwork, ext_duration_ms, ext_explicit, ext_unavailable, ext_meta_at)
  on public.playlist_songs to authenticated;

-- Save a whole order at once. Runs as the caller, so Row Level Security applies:
-- someone else's playlist looks missing. The list must name exactly the
-- playlist's current entries, so a stale page can't drop or duplicate any.
create or replace function public.reorder_playlist(p_playlist uuid, p_items uuid[])
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  n integer;
begin
  if not exists (select 1 from public.playlists where id = p_playlist) then
    raise exception 'playlist not found' using errcode = 'P0002', hint = 'playlist:missing';
  end if;
  select count(*) into n from public.playlist_songs where playlist_id = p_playlist;
  if n <> coalesce(cardinality(p_items), 0)
     or n <> (select count(distinct x) from unnest(p_items) as x)
     or exists (select 1 from public.playlist_songs where playlist_id = p_playlist and id <> all (p_items)) then
    raise exception 'playlist changed' using errcode = 'P0001', hint = 'playlist:changed';
  end if;
  update public.playlist_songs ps
     set position = o.ord - 1
    from unnest(p_items) with ordinality as o (id, ord)
   where ps.playlist_id = p_playlist and ps.id = o.id and ps.position <> o.ord - 1;
end;
$$;
revoke execute on function public.reorder_playlist(uuid, uuid[]) from public, anon;
grant execute on function public.reorder_playlist(uuid, uuid[]) to authenticated;
