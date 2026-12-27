-- Starter vocabularies for genre and mood. Safe to re-run.
-- Applied by `supabase db reset` (local) or run once in the SQL editor (hosted).

insert into public.genres (slug, name) values
  ('electronic', 'Electronic'),
  ('ambient', 'Ambient'),
  ('downtempo', 'Downtempo'),
  ('indie', 'Indie'),
  ('pop', 'Pop'),
  ('hip-hop', 'Hip-Hop'),
  ('r-and-b', 'R&B'),
  ('jazz', 'Jazz'),
  ('classical', 'Classical'),
  ('soundtrack', 'Soundtrack'),
  ('experimental', 'Experimental'),
  ('folk', 'Folk')
on conflict (slug) do nothing;

insert into public.moods (slug, name) values
  ('calm', 'Calm'),
  ('melancholic', 'Melancholic'),
  ('dreamy', 'Dreamy'),
  ('nocturnal', 'Nocturnal'),
  ('euphoric', 'Euphoric'),
  ('romantic', 'Romantic'),
  ('energetic', 'Energetic'),
  ('dark', 'Dark'),
  ('hopeful', 'Hopeful'),
  ('introspective', 'Introspective')
on conflict (slug) do nothing;
