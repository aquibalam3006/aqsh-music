"use client";

import type { ReactNode } from "react";
import { useLibrary } from "@/components/player/LibraryProvider";
import { usePlayer } from "@/components/player/PlayerProvider";
import { SongRow } from "@/components/player/SongRow";
import { forget, forgetAll, remember, useRecent } from "./recent";

/** The search page before a search: the songs last played from it, or `children` when there are none yet. */
export function RecentlyPlayed({ owner, children }: { owner: string; children: ReactNode }) {
  const recent = useRecent(owner);
  const { playRelated } = usePlayer();
  const { prefs } = useLibrary();
  if (recent.length === 0) return children;
  return (
    <section className="discover-section" data-source="recent" aria-labelledby="recent-h">
      <div className="recent-head">
        <h2 id="recent-h">Played from search</h2>
        <button type="button" className="account-link" onClick={() => forgetAll(owner)}>
          Clear
        </button>
      </div>
      <ol className="song-list">
        {recent.map((track) => {
          const hidden = !prefs.explicit && track.explicit;
          return (
            <SongRow
              key={track.id}
              track={track}
              sub={hidden ? "Explicit: hidden by your preferences." : undefined}
              disabled={hidden}
              onPlay={() => {
                playRelated(track);
                remember(owner, track);
              }}
            >
              <button type="button" className="row-icon recent-remove" aria-label={`Remove ${track.title} from this list`} title="Remove" onClick={() => forget(owner, track.id)}>
                <svg viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
                  <path d="m4 4 8 8M12 4l-8 8" />
                </svg>
              </button>
            </SongRow>
          );
        })}
      </ol>
    </section>
  );
}
