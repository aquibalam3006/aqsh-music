-- Phase 4.4 fix: the artwork check in 20261224000300 used a repetition count
-- ({1,400}) above Postgres's limit of 255, so any entry with artwork failed
-- with "invalid regular expression". Same rule, written within the limit.

alter table public.playlist_songs drop constraint playlist_songs_ext_fields;
alter table public.playlist_songs add constraint playlist_songs_ext_fields check (
  (ext_title is null or char_length(ext_title) between 1 and 300)
  and (ext_artist is null or char_length(ext_artist) <= 300)
  and (ext_album is null or char_length(ext_album) <= 300)
  and (ext_duration_ms is null or ext_duration_ms between 0 and 86400000)
  -- Artwork only from the sources' own image servers.
  and (ext_artwork is null or (
    char_length(ext_artwork) <= 500
    and ext_artwork ~ '^https://(i\.scdn\.co|mosaic\.scdn\.co|image-cdn-[a-z0-9-]+\.spotifycdn\.com|i\.ytimg\.com|i[0-9]\.ytimg\.com)/[^\s"''<>]+$'
  ))
);
