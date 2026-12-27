"use client";

import { Thumb } from "@/components/ui/Thumb";
import { useLibrary } from "@/components/player/LibraryProvider";
import { usePlayer } from "@/components/player/PlayerProvider";
import type { PlayerTrack } from "@/components/player/queue";
import { remember } from "./recent";
import { AddToPlaylist, SaveToggle } from "@/components/player/SongActions";
import { PlayGlyph, SongRow, SourceTag, useSongPlay } from "@/components/player/SongRow";

/*
 * Search results (Phase 4.3): the best match large, then the rest. Pressing a
 * song plays it in the player box at the side, followed by songs related to it
 * (not by the other results), and keeps it under "Played from search". Uploads play in the site's own player; Spotify and YouTube songs
 * only in those services' official embedded players, which the box shows.
 */

/** `blocked`: why it can't be played here, if it can't. */
export type Result = { track: PlayerTrack; sub?: string; blocked?: string };

export function Results({ results, top, owner }: { results: Result[]; top?: boolean; owner: string }) {
  const { playRelated } = usePlayer();
  const { prefs } = useLibrary();
  const why = (r: Result) => r.blocked ?? (!prefs.explicit && r.track.explicit ? "Explicit: hidden by your preferences." : null);
  const play = (t: PlayerTrack) => {
    playRelated(t);
    remember(owner, t);
  };
  const best = top && results[0] && !why(results[0]) ? results[0] : null;
  const rest = best ? results.slice(1) : results;
  return (
    <>
      {best && <TopResult track={best.track} onPlay={() => play(best.track)} />}
      {rest.length > 0 && (
        <ol className="song-list">
          {rest.map((r) => (
            <SongRow key={r.track.id} track={r.track} sub={why(r) ?? r.sub} disabled={!!why(r)} onPlay={() => play(r.track)} />
          ))}
        </ol>
      )}
    </>
  );
}

function TopResult({ track, onPlay }: { track: PlayerTrack; onPlay: () => void }) {
  const { live, press } = useSongPlay(track, onPlay);
  return (
    <div className="top-result" data-id={track.external?.externalId ?? track.id} data-result={track.external?.source ?? "aqsh"}>
      <span className="top-result-art" aria-hidden="true">
        {track.artworkUrl && <Thumb url={track.artworkUrl} size={112} referrerPolicy="no-referrer" eager />}
      </span>
      <div className="top-result-text">
        <h3>{track.title}</h3>
        <p>Song • {track.artist}</p>
        <SourceTag track={track} />
      </div>
      <div className="song-tools">
        <SaveToggle track={track} />
        <AddToPlaylist track={track} />
        <button type="button" className="top-result-play" onClick={press} aria-label={`${live ? "Pause" : "Play"} ${track.title} by ${track.artist}`}>
          <PlayGlyph playing={live} />
        </button>
      </div>
    </div>
  );
}
