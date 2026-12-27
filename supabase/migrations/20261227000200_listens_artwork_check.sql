-- Fix: the artwork check in 20261227000100 used a repetition count ({1,400})
-- above Postgres's limit of 255, so every listen with artwork failed with
-- "invalid regular expression". Same rule, written within the limit.

alter table public.listens drop constraint listens_ext_artwork_check;
alter table public.listens add constraint listens_ext_artwork_check check (
  char_length(ext_artwork) <= 500
  and ext_artwork ~ '^https://(i\.scdn\.co|mosaic\.scdn\.co|image-cdn-[a-z0-9-]+\.spotifycdn\.com|i\.ytimg\.com|i[0-9]\.ytimg\.com)/[^\s"''<>]+$'
);
