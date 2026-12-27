"use client";

import type { ReactNode } from "react";
import { Thumb } from "@/components/ui/Thumb";
import { externalUrl } from "@/lib/external-ref";
import { formatTime } from "./MusicPlayer";
import { usePlayer } from "./PlayerProvider";
import type { PlayerTrack } from "./queue";
import { AddToPlaylist, SaveToggle } from "./SongActions";
import "./song-row.css";

/*
 * A song in a list, the same everywhere (search, library, playlists, profile): artwork with a play
 * button on it, title and artist, where it comes from, its length, then the heart and the plus.
 * Pressing the song plays it; pressing it again pauses.
 */

const SOURCE = { spotify: "Spotify", youtube: "YouTube" } as const;

/** Where a song comes from. For Spotify and YouTube it leads to the song there, as both services ask. */
export function SourceTag({ track }: { track: PlayerTrack }) {
  if (!track.external) {
    return (
      <span className="song-tag" data-source="aqsh">
        AQSH
      </span>
    );
  }
  const { source, externalId } = track.external;
  return (
    <a className="song-tag" data-source={source} href={externalUrl(source, externalId)} target="_blank" rel="noopener noreferrer" title={`This song's page on ${SOURCE[source]}`}>
      {SOURCE[source]}
      <span className="sr-only"> (opens in a new tab)</span>
    </a>
  );
}

export function PlayGlyph({ playing }: { playing: boolean }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      {playing ? <path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z" /> : <path d="M8 5v14l11-7z" />}
    </svg>
  );
}

/** What pressing a song does: play it, or pause / resume when it's the current one. */
export function useSongPlay(track: PlayerTrack | null, play: () => void) {
  const { current, playing, toggle } = usePlayer();
  const isCurrent = !!track && current?.id === track.id;
  return { isCurrent, live: isCurrent && playing, press: () => (isCurrent ? toggle() : play()) };
}

export function SongMain({
  track,
  title,
  sub,
  disabled,
  onPlay,
}: {
  track: PlayerTrack | null;
  /** Shown instead of the track's own, e.g. for a song that's gone. */
  title?: string;
  sub?: ReactNode;
  disabled?: boolean;
  onPlay: () => void;
}) {
  const { live, press } = useSongPlay(track, onPlay);
  const name = title ?? track?.title ?? "";
  return (
    <button type="button" className="song-play" disabled={disabled} onClick={press} aria-label={disabled ? `${name}: can't be played` : `${live ? "Pause" : "Play"} ${name}${track?.artist ? ` by ${track.artist}` : ""}`}>
      <span className="song-art" aria-hidden="true">
        {track?.artworkUrl ? <Thumb url={track.artworkUrl} size={56} referrerPolicy="no-referrer" /> : null}
        {!disabled && (
          <span className="song-art-play">
            <PlayGlyph playing={live} />
          </span>
        )}
      </span>
      <span className="song-text">
        <span className="song-title">
          {live && (
            <span aria-hidden="true" className="eq song-eq">
              <i />
              <i />
              <i />
            </span>
          )}
          {name}
          {track?.explicit && (
            <abbr className="song-explicit" title="Explicit">
              E
            </abbr>
          )}
        </span>
        <span className="song-artist">{sub ?? track?.artist}</span>
      </span>
    </button>
  );
}

export function SongRow({
  track,
  sub,
  disabled,
  onPlay,
  number,
  children,
}: {
  track: PlayerTrack;
  sub?: ReactNode;
  disabled?: boolean;
  onPlay: () => void;
  number?: number;
  /** More tools, after the heart and the plus. */
  children?: ReactNode;
}) {
  const { isCurrent } = useSongPlay(track, onPlay);
  return (
    <li className="song-row" data-id={track.external?.externalId ?? track.id} data-result={track.external?.source ?? "aqsh"} data-numbered={number ? "" : undefined} aria-current={isCurrent ? "true" : undefined}>
      {number && <span className="song-number">{number}</span>}
      <SongMain track={track} sub={sub} disabled={disabled} onPlay={onPlay} />
      <SourceTag track={track} />
      <span className="song-time">{track.durationMs ? formatTime(track.durationMs / 1000) : ""}</span>
      <div className="song-tools">
        <SaveToggle track={track} />
        <AddToPlaylist track={track} />
        {children}
      </div>
    </li>
  );
}
