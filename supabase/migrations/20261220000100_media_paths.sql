-- Phase 3.3: uploads only into the app's storage layout (see src/server/music/storage-paths.ts).
--
--   audio    songs/<uuid>/audio-<stamp>.<mp3|m4a|aac|ogg|webm|flac|wav>
--   artwork  songs/<uuid>/cover-<stamp>.<jpg|png|webp|avif>
--            albums/<uuid>/cover-<stamp>.<…>
--            artists/<uuid>/photo-<stamp>.<…>
--
-- Even an admin session (or a leaked signed-upload token's creator) can't drop files at
-- arbitrary paths, and every object sits in its record's folder, which is what lets the
-- app sweep a record's leftovers and delete a record's media completely.

create or replace function public.is_media_path(bucket text, path text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select case bucket
    when 'audio' then path ~ '^songs/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/audio-[0-9a-z]+\.(mp3|m4a|aac|ogg|webm|flac|wav)$'
    when 'artwork' then path ~ '^((songs|albums)/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/cover|artists/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/photo)-[0-9a-z]+\.(jpg|png|webp|avif)$'
    else false
  end;
$$;

drop policy if exists "admins upload media" on storage.objects;
create policy "admins upload media" on storage.objects
  for insert to authenticated
  with check (
    bucket_id in ('artwork', 'audio')
    and (select public.is_admin())
    and public.is_media_path(bucket_id, name)
  );

drop policy if exists "admins replace media" on storage.objects;
create policy "admins replace media" on storage.objects
  for update to authenticated
  using (bucket_id in ('artwork', 'audio') and (select public.is_admin()))
  with check (
    bucket_id in ('artwork', 'audio')
    and (select public.is_admin())
    and public.is_media_path(bucket_id, name)
  );
