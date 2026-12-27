"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { fillSongFromFile, uploadArtwork } from "../actions";
import { idle } from "../_lib/action-state";
import { coverForm, readSong } from "../_lib/audio-file";

/** Fills a saved song's empty fields from its uploaded audio and the lookups. Nothing already entered changes. */
export function AutoFill({ songId, audioUrl, hasArtwork, filled }: { songId: string; audioUrl: string | null; hasArtwork: boolean; filled?: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = audioUrl ? await fetch(audioUrl) : null;
      if (res && !res.ok) throw new Error("The song's audio couldn't be read. Reload the page and try again.");
      const { facts, cover } = await readSong(res ? await res.blob() : new Blob(), "");
      const result = await fillSongFromFile(songId, facts);
      if (!result.ok) throw new Error(result.message);
      const done = [...result.filled];
      if (cover && !hasArtwork) {
        const art = await uploadArtwork("songs", songId, idle, await coverForm(cover));
        if (art.status !== "error") done.push("cover");
      }
      router.replace(`/admin/songs/${songId}?filled=${encodeURIComponent(done.join(", ") || "none")}&at=${Date.now()}`, { scroll: false });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong. Try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="admin-panel grid gap-3">
      <h2>Fill in missing details</h2>
      <p className="text-xs text-muted">Finds lyrics, cover, genre, date and album from the song itself. What you’ve entered stays as it is; save your changes first.</p>
      {error && <div className="admin-msg error" role="alert">{error}</div>}
      {!error && !busy && filled && (
        <div className="admin-msg ok" role="status">{filled === "none" ? "Nothing new was found for this song." : `Filled in: ${filled}.`}</div>
      )}
      <button type="button" className="admin-btn" onClick={run} disabled={busy}>
        {busy ? "Looking…" : "Fill in automatically"}
      </button>
    </div>
  );
}
