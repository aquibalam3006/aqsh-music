"use client";

import { useActionState, useMemo, useState, useTransition } from "react";
import { removeFromPlaylist, savePlaylistOrder } from "@/app/(site)/_account/library-actions";
import { idle } from "@/app/(site)/_account/form-state";
import { SignInAgain } from "@/components/account/AccountForms";
import { useLibrary } from "@/components/player/LibraryProvider";
import { formatTime } from "@/components/player/MusicPlayer";
import { usePlayer } from "@/components/player/PlayerProvider";
import type { PlayerTrack } from "@/components/player/queue";
import { AddToPlaylist, SaveToggle } from "@/components/player/SongActions";
import { SongMain, SongRow, SourceTag } from "@/components/player/SongRow";
import { externalTrack } from "@/lib/external-ref";
import type { PlaylistEntry } from "@/server/library";

/*
 * One playlist (Phase 4.4): play it in order or shuffled, play any song in
 * it, reorder it (moves are kept on the page until "Save order"), and remove
 * songs. The whole list goes to the site's player as one queue; Spotify and
 * YouTube songs in it play in their own players inside the player box.
 */

type Entry = PlaylistEntry;

const SOURCE = { spotify: "Spotify", youtube: "YouTube" } as const;

const titleOf = (e: Entry) => (e.kind === "aqsh" ? (e.track?.title ?? "No longer available") : (e.title ?? (e.kind === "spotify" ? "Spotify track" : "YouTube video")));

/** The entry as the player takes it; null when it's gone. */
function trackOf(e: Entry): PlayerTrack | null {
  if (e.kind === "aqsh") return e.track;
  if (e.unavailable) return null;
  return externalTrack({ source: e.kind, externalId: e.externalId, title: titleOf(e), artist: e.artist, album: e.album, artwork: e.artworkUrl, durationMs: e.durationMs, explicit: e.explicit });
}

/** Plays the entries as one queue, leaving out songs the listener can't play. */
function usePlaylistQueue(rows: Entry[]) {
  const { playQueue, shuffle, repeat } = usePlayer();
  const { prefs } = useLibrary();
  const tracks = rows.map(trackOf);
  const playable = tracks.filter((t): t is PlayerTrack => !!t && (prefs.explicit || !t.explicit));
  return {
    tracks,
    count: playable.length,
    canPlay: (t: PlayerTrack | null) => !!t && playable.includes(t),
    playAll: (shuffled: boolean) => playQueue(playable, shuffled ? Math.floor(Math.random() * playable.length) : 0, true, { shuffle: shuffled, repeat }),
    playFrom: (t: PlayerTrack | null) => t && playQueue(playable, Math.max(0, playable.indexOf(t)), true, { shuffle, repeat }),
  };
}

function PlayButtons({ queue, count }: { queue: ReturnType<typeof usePlaylistQueue>; count: number }) {
  return (
    <div className="account-actions playlist-play">
      <button type="button" className="account-btn account-btn-main" onClick={() => queue.playAll(false)} disabled={queue.count === 0}>
        Play
      </button>
      <button type="button" className="account-btn" onClick={() => queue.playAll(true)} disabled={queue.count === 0} aria-label="Shuffle play">
        Shuffle
      </button>
      <span className="account-muted">
        {count} {count === 1 ? "song" : "songs"}
      </span>
    </div>
  );
}

/** Someone else's public playlist: play it and save from it, but not change it. */
export function PlaylistView({ entries }: { entries: Entry[] }) {
  const shown = entries.filter((e) => trackOf(e));
  const queue = usePlaylistQueue(shown);
  if (shown.length === 0) return <p className="account-intro">No songs yet.</p>;
  return (
    <div className="playlist-editor">
      <PlayButtons queue={queue} count={shown.length} />
      <ol className="song-list" data-list="playlist">
        {shown.map((e, i) => {
          const track = queue.tracks[i]!;
          return <SongRow key={e.id} track={track} disabled={!queue.canPlay(track)} sub={queue.canPlay(track) ? undefined : "Explicit: hidden by your preferences."} onPlay={() => queue.playFrom(track)} />;
        })}
      </ol>
    </div>
  );
}

export function PlaylistEditor({ playlistId, entries }: { playlistId: string; entries: Entry[] }) {
  // ---- Order (local until saved) ------------------------------------------
  const serverIds = useMemo(() => entries.map((e) => e.id), [entries]);
  const [local, setLocal] = useState<string[] | null>(null);
  const ids = useMemo(() => {
    if (!local) return serverIds;
    const known = new Set(serverIds);
    const kept = local.filter((id) => known.has(id));
    return [...kept, ...serverIds.filter((id) => !kept.includes(id))];
  }, [local, serverIds]);
  // After "Save order" the page keeps showing that order (`savedOrder`) until the refreshed playlist arrives.
  const [savedOrder, setSavedOrder] = useState<string | null>(null);
  if (savedOrder !== null && serverIds.join() === savedOrder) {
    // The refreshed playlist has arrived in the saved order: follow the server again.
    setSavedOrder(null);
    setLocal(null);
  }
  const dirty = ids.join() !== serverIds.join() && ids.join() !== savedOrder;
  const byId = useMemo(() => new Map(entries.map((e) => [e.id, e])), [entries]);
  const rows = ids.map((id) => byId.get(id)!).filter(Boolean);
  const [saving, startSaving] = useTransition();
  const [orderNote, setOrderNote] = useState<{ tone: "ok" | "error"; text: string; signedOut?: boolean } | null>(null);

  const move = (from: number, to: number) => {
    if (to < 0 || to >= ids.length || from === to) return;
    const next = [...ids];
    const [id] = next.splice(from, 1);
    next.splice(to, 0, id);
    setLocal(next);
    setOrderNote(null);
    setSavedOrder(null);
  };
  const saveOrder = () =>
    startSaving(async () => {
      const result = await savePlaylistOrder(playlistId, ids);
      if (result.status === "ok") {
        setSavedOrder(ids.join());
        setOrderNote({ tone: "ok", text: "Order saved." });
      } else {
        if (result.stale) setLocal(null);
        setOrderNote({ tone: "error", text: result.message, signedOut: result.signedOut });
      }
    });

  const queue = usePlaylistQueue(rows);

  return (
    <div className="playlist-editor">
      <PlayButtons queue={queue} count={rows.length} />

      {dirty && (
        <div className="playlist-order-bar" role="status">
          <span>The new order isn&apos;t saved yet.</span>
          <button type="button" className="account-btn" onClick={saveOrder} disabled={saving}>
            {saving ? "Saving…" : "Save order"}
          </button>
          <button type="button" className="account-btn account-btn-quiet" onClick={() => setLocal(null)} disabled={saving}>
            Undo changes
          </button>
        </div>
      )}
      {orderNote && (!dirty || orderNote.tone === "error") && (
        <p className="account-msg" data-tone={orderNote.tone} role={orderNote.tone === "error" ? "alert" : "status"}>
          {orderNote.text}
          {orderNote.signedOut && (
            <>
              {" "}
              <SignInAgain />
            </>
          )}
        </p>
      )}

      <ol className="song-list" data-list="playlist">
        {rows.map((entry, i) => (
          <EntryRow
            key={entry.id}
            entry={entry}
            track={queue.tracks[i]}
            index={i}
            count={rows.length}
            playlistId={playlistId}
            playable={queue.canPlay(queue.tracks[i])}
            onPlay={() => queue.playFrom(queue.tracks[i])}
            onMove={(to) => move(i, to)}
            onDropFrom={(from) => move(from, i)}
          />
        ))}
      </ol>
    </div>
  );
}

function EntryRow({
  entry,
  track,
  index,
  count,
  playlistId,
  playable,
  onPlay,
  onMove,
  onDropFrom,
}: {
  entry: Entry;
  track: PlayerTrack | null;
  index: number;
  count: number;
  playlistId: string;
  playable: boolean;
  onPlay: () => void;
  onMove: (to: number) => void;
  /** A row dragged from position `from` was dropped on this one. */
  onDropFrom: (from: number) => void;
}) {
  const { current } = usePlayer();
  const [removeState, remove] = useActionState(removeFromPlaylist, idle);
  const [dragOver, setDragOver] = useState(false);
  const title = titleOf(entry);
  const sub = !track
    ? entry.kind === "aqsh"
      ? "This song was removed or unpublished."
      : `No longer available on ${SOURCE[entry.kind]}.`
    : !playable
      ? "Explicit: hidden by your preferences."
      : [track.artist, track.external?.source === "spotify" ? track.album : null].filter(Boolean).join(" · ");

  return (
    <li
      className="song-row"
      data-entry-id={entry.id}
      data-song-id={entry.kind === "aqsh" ? entry.songId : undefined}
      data-kind={entry.kind}
      data-unavailable={track ? undefined : ""}
      data-drag-over={dragOver ? "" : undefined}
      aria-current={track && current?.id === track.id ? "true" : undefined}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes("application/x-aqsh-entry")) return;
        e.preventDefault();
        setDragOver(true);
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => {
        setDragOver(false);
        const raw = e.dataTransfer.getData("application/x-aqsh-entry");
        if (/^[0-9]+$/.test(raw)) {
          e.preventDefault();
          onDropFrom(Number(raw));
        }
      }}
    >
      <span
        className="row-handle"
        draggable
        aria-hidden="true"
        title="Drag to reorder"
        onDragStart={(e) => {
          e.dataTransfer.setData("application/x-aqsh-entry", String(index));
          e.dataTransfer.effectAllowed = "move";
        }}
      >
        ⋮⋮
      </span>
      <SongMain track={track} title={title} sub={sub} disabled={!playable} onPlay={onPlay} />
      {track ? <SourceTag track={track} /> : <span />}
      <span className="song-time">{track?.durationMs ? formatTime(track.durationMs / 1000) : ""}</span>
      <div className="song-tools">
        {track && <SaveToggle track={track} />}
        {track && <AddToPlaylist track={track} />}
        <div className="row-actions">
          <button type="button" className="row-icon" disabled={index === 0} onClick={() => onMove(index - 1)} aria-label={`Move ${title} up`} title="Move up">
            ↑
          </button>
          <button type="button" className="row-icon" disabled={index === count - 1} onClick={() => onMove(index + 1)} aria-label={`Move ${title} down`} title="Move down">
            ↓
          </button>
          <form action={remove}>
            <input type="hidden" name="playlistId" value={playlistId} />
            <input type="hidden" name="entryId" value={entry.id} />
            <button type="submit" className="row-icon" aria-label={`Remove ${title} from this playlist`} title="Remove from this playlist">
              <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round">
                <path d="m4 4 8 8M12 4l-8 8" />
              </svg>
            </button>
          </form>
          {removeState.status === "error" && (
            <span className="row-note" role="alert" data-tone="error">
              {removeState.message}
              {removeState.code === "signed-out" && (
                <>
                  {" "}
                  <SignInAgain />
                </>
              )}
            </span>
          )}
        </div>
      </div>
    </li>
  );
}
