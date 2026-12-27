-- Phase 3.2: featured songs.
--
-- is_featured marks songs the site should highlight; featured_order sorts
-- them (lower first, then most recently published). A featured draft is
-- harmless: RLS still hides it until it's published.

alter table public.songs
  add column is_featured boolean not null default false,
  add column featured_order smallint check (featured_order between 1 and 999);

create index songs_featured_idx on public.songs (featured_order nulls last, published_at desc)
  where is_featured and status = 'published';
