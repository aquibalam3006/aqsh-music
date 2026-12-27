"use client";

import Image from "next/image";
import { formatTime } from "@/components/player/MusicPlayer";
import { useLibrary } from "@/components/player/LibraryProvider";
import { usePlayer } from "@/components/player/PlayerProvider";
import type { PlayerTrack } from "@/components/player/queue";
import { Logo } from "@/components/ui/Logo";

/** Every song as a cover; a click plays it, with the rest of the page queued after it. */
export function SongGrid({ tracks }: { tracks: PlayerTrack[] }) {
  const { playQueue, toggle, current, playing } = usePlayer();
  const { prefs } = useLibrary();
  const shown = tracks.filter((t) => prefs.explicit || !t.explicit);
  if (shown.length === 0) return <p className="text-muted">New songs are on their way. Come back soon.</p>;
  return (
    <ul className="song-grid">
      {shown.map((t, i) => {
        const on = current?.id === t.id;
        const live = on && playing;
        return (
          <li key={t.id}>
            <button
              type="button"
              className="song-card"
              data-on={on || undefined}
              aria-label={`${live ? "Pause" : "Play"} ${t.title} by ${t.artist}`}
              onClick={() => (on ? toggle() : playQueue(shown, i, true))}
            >
              <span className="song-card-art">
                {t.artworkUrl ? (
                  <Image src={t.artworkUrl} alt="" fill sizes="(max-width: 560px) 46vw, (max-width: 1100px) 30vw, 260px" />
                ) : (
                  <Logo className="song-card-logo" />
                )}
                <span aria-hidden="true" className="song-card-state">
                  <svg viewBox="0 0 24 24" fill="currentColor">
                    {live ? <path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z" /> : <path d="M8 5v14l11-7z" />}
                  </svg>
                </span>
              </span>
              <span className="song-card-title">{t.title}</span>
              <span className="song-card-sub">
                {t.artist}
                {t.durationMs ? ` · ${formatTime(t.durationMs / 1000)}` : ""}
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
