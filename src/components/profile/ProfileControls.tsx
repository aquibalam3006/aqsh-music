"use client";

import { useId, useState, useTransition } from "react";
import { setFollow, setPlaylistPublic, setProfilePublic, type SwitchResult } from "@/app/(site)/_account/people-actions";
import { useLibrary } from "@/components/player/LibraryProvider";
import { usePlayer } from "@/components/player/PlayerProvider";
import type { PlayerTrack } from "@/components/player/queue";
import { SongRow } from "@/components/player/SongRow";

/** The listener's most played songs, as one queue. */
export function TopTracks({ tracks }: { tracks: PlayerTrack[] }) {
  const { playQueue } = usePlayer();
  const { prefs } = useLibrary();
  const shown = tracks.filter((t) => prefs.explicit || !t.explicit);
  return (
    <ol className="song-list">
      {shown.map((t, i) => (
        <SongRow key={t.id} track={t} number={i + 1} onPlay={() => playQueue(shown, i)} />
      ))}
    </ol>
  );
}

/** Shows the new state at once, and goes back if the server refuses. */
function useSwitch(initial: boolean, save: (on: boolean) => Promise<SwitchResult>) {
  const [on, setOn] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const set = (next: boolean) => {
    setOn(next);
    setError(null);
    start(async () => {
      const result = await save(next).catch((): SwitchResult => ({ status: "error", message: "Couldn't reach the site. Try again." }));
      if (result.status === "ok") return;
      setOn(!next);
      setError(result.message);
    });
  };
  return { on, set, busy, error };
}

function Switch({ label, hint, disabled, initial, save }: { label: string; hint: string; disabled?: boolean; initial: boolean; save: (on: boolean) => Promise<SwitchResult> }) {
  const id = useId();
  const { on, set, busy, error } = useSwitch(initial, save);
  return (
    <div className="toggle">
      <input id={id} type="checkbox" role="switch" checked={on} disabled={disabled || busy} aria-describedby={`${id}-hint`} onChange={(e) => set(e.target.checked)} />
      <label htmlFor={id}>{label}</label>
      <p id={`${id}-hint`} className="field-hint">
        {hint}
      </p>
      {error && (
        <p className="field-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

export function ProfileVisibility({ isPublic, username }: { isPublic: boolean; username: string | null }) {
  return (
    <Switch
      key={String(isPublic)}
      label="Public profile"
      hint={
        username
          ? "On: signed-in listeners can find you, follow you, and see your name, picture, follows and public playlists. What you listen to always stays private."
          : "Choose a username above first."
      }
      disabled={!username}
      initial={isPublic}
      save={setProfilePublic}
    />
  );
}

export function PlaylistVisibility({ id, isPublic, profilePublic }: { id: string; isPublic: boolean; profilePublic: boolean }) {
  return (
    <Switch
      key={String(isPublic)}
      label="Show on my public profile"
      hint={profilePublic ? "On: people who open your profile can see and play this playlist." : "Your profile is private, so nobody sees this playlist until you make the profile public (Account)."}
      initial={isPublic}
      save={(on) => setPlaylistPublic(id, on)}
    />
  );
}

export function FollowButton({ userId, name, following }: { userId: string; name: string; following: boolean }) {
  const { on, set, busy, error } = useSwitch(following, (next) => setFollow(userId, next));
  return (
    <>
      <button type="button" className={`account-btn${on ? "" : " account-btn-main"}`} aria-pressed={on} disabled={busy} onClick={() => set(!on)} aria-label={`${on ? "Unfollow" : "Follow"} ${name}`}>
        {on ? "Following" : "Follow"}
      </button>
      {error && (
        <span className="field-error" role="alert">
          {error}
        </span>
      )}
    </>
  );
}
