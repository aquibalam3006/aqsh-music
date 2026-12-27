-- Phase 3.1: media storage (Supabase Storage).
--
-- Files live in buckets; catalogue rows store only their object paths.
--
--   artwork  public   images (covers, artist photos). Served by public CDN URL,
--                     so the landing page can use them directly. Paths start
--                     with a UUID ("songs/<song id>/cover.jpg"), so an
--                     unpublished cover can't be found by guessing.
--   audio    private  song files. Never public: playable only through a
--                     short-lived signed URL, and a signed URL can only be
--                     created for a file referenced by a *published* song
--                     (or by an admin).
--
-- Uploads, replacements and deletions: admins only (or server code using the
-- secret key, which bypasses these policies).

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('artwork', 'artwork', true, 10 * 1024 * 1024,
    array['image/jpeg', 'image/png', 'image/webp', 'image/avif']),
  ('audio', 'audio', false, 100 * 1024 * 1024,
    array['audio/mpeg', 'audio/mp4', 'audio/aac', 'audio/ogg', 'audio/webm', 'audio/flac', 'audio/wav'])
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

-- Audio: readable (and so signable) only when a visible song references it.
-- songs' own RLS runs inside the subquery: anon sees published songs only, admins see all.
create policy "audio of published songs is readable" on storage.objects
  for select to anon, authenticated
  using (
    bucket_id = 'audio'
    and exists (select 1 from public.songs s where s.audio_path = objects.name)
  );

-- Artwork: public URLs need no policy. Listing the bucket through the API is admin-only.
create policy "admins read media" on storage.objects
  for select to authenticated
  using (bucket_id in ('artwork', 'audio') and (select public.is_admin()));

create policy "admins upload media" on storage.objects
  for insert to authenticated
  with check (bucket_id in ('artwork', 'audio') and (select public.is_admin()));

create policy "admins replace media" on storage.objects
  for update to authenticated
  using (bucket_id in ('artwork', 'audio') and (select public.is_admin()))
  with check (bucket_id in ('artwork', 'audio') and (select public.is_admin()));

create policy "admins delete media" on storage.objects
  for delete to authenticated
  using (bucket_id in ('artwork', 'audio') and (select public.is_admin()));
