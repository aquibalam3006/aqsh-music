"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import { createPlaylist, deletePlaylist, renamePlaylist } from "@/app/(site)/_account/library-actions";
import { idle } from "@/app/(site)/_account/form-state";
import { PLAYLIST_NAME_MAX } from "@/lib/profile-validation";
import { useLibrary } from "@/components/player/LibraryProvider";
import { usePlayer } from "@/components/player/PlayerProvider";
import type { PlayerTrack } from "@/components/player/queue";
import { SongMain, SongRow } from "@/components/player/SongRow";
import { BusyForm, Field, Message, Submit } from "./AccountForms";

/*
 * Saved songs and playlists. Rows are server-rendered data handed in as
 * props; playing goes through the site's player, saving through the
 * listener's library (so the player's heart and these lists agree).
 */

export type Row = { id: string; track: PlayerTrack | null };

/** The listener's saved songs. Playlists have their own editor (PlaylistEditor). */
export function SongList({ rows, empty }: { rows: Row[]; empty: React.ReactNode }) {
  const { playQueue } = usePlayer();
  const { prefs } = useLibrary();
  if (rows.length === 0) return <p className="account-intro">{empty}</p>;
  // Songs the listener can't play stay out of the queue: gone, or explicit when that's off.
  const tracks = rows.flatMap((r) => (r.track && (prefs.explicit || !r.track.explicit) ? [r.track] : []));
  return (
    <div className="song-list-wrap">
      <div className="account-actions">
        <button type="button" className="account-btn" onClick={() => playQueue(tracks, 0)} disabled={tracks.length === 0}>
          Play all
        </button>
        <span className="account-muted">
          {rows.length} {rows.length === 1 ? "song" : "songs"}
        </span>
      </div>
      <ol className="song-list" data-list="saved">
        {rows.map(({ id, track }) =>
          track ? (
            <SongRow
              key={id}
              track={track}
              disabled={!tracks.includes(track)}
              sub={tracks.includes(track) ? undefined : "Explicit: hidden by your preferences."}
              onPlay={() => playQueue(tracks, tracks.indexOf(track))}
            />
          ) : (
            <li key={id} className="song-row" data-unavailable="">
              <SongMain track={null} title="No longer available" sub="This song was removed or unpublished." disabled onPlay={() => {}} />
              <UnsaveGone songId={id} />
            </li>
          ),
        )}
      </ol>
    </div>
  );
}

/** A saved song that's no longer published can still be cleared from the list. */
function UnsaveGone({ songId }: { songId: string }) {
  const library = useLibrary();
  return (
    <button type="button" className="account-btn account-btn-quiet" onClick={() => void library.toggleSaved(songId)}>
      Remove
    </button>
  );
}

export function CreatePlaylistForm() {
  const [state, action] = useActionState(createPlaylist, idle);
  return (
    <BusyForm action={action} label="New playlist">
      <Message state={state} />
      <Field
        key={`n${state.at}`}
        name="name"
        label="New playlist"
        autoComplete="off"
        required
        maxLength={PLAYLIST_NAME_MAX}
        defaultValue={state.values?.name}
        errors={state.fieldErrors}
      />
      <div className="account-actions">
        <Submit pending="Creating">Create playlist</Submit>
      </div>
    </BusyForm>
  );
}

export function PlaylistList({ playlists }: { playlists: { id: string; name: string; count: number }[] }) {
  if (playlists.length === 0) return <p className="account-intro">No playlists yet. Create one below, then add songs from your saved songs or from Search.</p>;
  return (
    <ul className="playlist-list">
      {playlists.map((p) => (
        <li key={p.id} data-playlist-id={p.id}>
          <Link href={`/account/playlists/${p.id}`} className="account-link">
            {p.name}
          </Link>
          <span className="account-muted">
            {p.count} {p.count === 1 ? "song" : "songs"}
          </span>
        </li>
      ))}
    </ul>
  );
}

export function PlaylistSettings({ id, name }: { id: string; name: string }) {
  const [renameState, rename] = useActionState(renamePlaylist, idle);
  const [deleteState, remove] = useActionState(deletePlaylist, idle);
  const [confirming, setConfirming] = useState(false);
  return (
    <>
      <BusyForm action={rename} label="Rename playlist">
        <Message state={renameState} />
        <input type="hidden" name="playlistId" value={id} />
        <Field
          key={`n${renameState.at}`}
          name="name"
          label="Name"
          autoComplete="off"
          required
          maxLength={PLAYLIST_NAME_MAX}
          defaultValue={renameState.values?.name ?? name}
          errors={renameState.fieldErrors}
        />
        <div className="account-actions">
          <Submit pending="Saving">Rename</Submit>
        </div>
      </BusyForm>
      <form action={remove} className="account-form" aria-label="Delete playlist">
        <Message state={deleteState} />
        <input type="hidden" name="playlistId" value={id} />
        <div className="account-actions">
          {confirming ? (
            <>
              <Submit pending="Deleting">Delete “{name}”</Submit>
              <button type="button" className="account-btn account-btn-quiet" onClick={() => setConfirming(false)}>
                Keep it
              </button>
            </>
          ) : (
            <button type="button" className="account-btn account-btn-quiet" onClick={() => setConfirming(true)}>
              Delete playlist…
            </button>
          )}
        </div>
      </form>
    </>
  );
}
